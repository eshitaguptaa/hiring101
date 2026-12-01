import { getDb } from "@/lib/db";
import { QuotaError, geminiConfigured, quotaLeft, scoreFitBatch, type FitInput } from "@/lib/gemini";
import { getJob } from "@/lib/jobs";
import { profileSummary, refreshLocalAts } from "@/lib/radar";
import { computePriority, experienceLabel, maxExperience, type Dealbreaker } from "@/lib/rules";
import { getAlertSettings, getProfile } from "@/lib/settings";
import { editMessage } from "@/lib/telegram";
import { formatJobAlert } from "@/lib/alerts";
import { log } from "./log";

let pausedUntil = 0;
const BATCH = Number(process.env.GEMINI_FIT_BATCH || 8);
const BASELINE_RESERVE = 120; // keep this many calls for brand-new postings

/** Scores up to BATCH unscored matches in one Flash-Lite call, then updates their alerts. */
let running = false;
export async function runFitQueue() {
  if (running) return;
  running = true;
  try { await fitOnce(); } finally { running = false; }
}

async function fitOnce() {
  if (!geminiConfigured() || Date.now() < pausedUntil) return;
  const left = quotaLeft("fit");
  if (left <= 0) return;
  const db = getDb();
  const allowBaseline = left > BASELINE_RESERVE ? 1 : 0;
  const rows = db.prepare(`SELECT j.id FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.rule_pass = 1 AND j.scored_at IS NULL AND j.score_attempts < 3 AND j.duplicate_of IS NULL AND j.closed_at IS NULL
        AND j.status != 'dismissed' AND (j.baseline = 0 OR (? = 1 AND COALESCE(j.posted_at, j.detected_at) >= ?))
      ORDER BY j.baseline ASC, c.is_contact DESC, j.detected_at DESC LIMIT ?`)
    .all(allowBaseline, Date.now() - 14 * 86400_000, BATCH) as { id: number }[];
  if (!rows.length) return;

  const jobs = rows.map((r) => getJob(r.id)!).filter(Boolean);
  const inputs: FitInput[] = jobs.map((j) => ({ id: j.id, company: j.company, title: j.title, locations: j.locations, description: j.description || "" }));
  db.prepare(`UPDATE jobs SET score_attempts = score_attempts + 1 WHERE id IN (${rows.map(() => "?").join(",")})`).run(...rows.map((r) => r.id));

  let results;
  try {
    const pr = getProfile();
    results = await scoreFitBatch(profileSummary(), inputs, { batchYear: pr.batchYear, maxYears: maxExperience(pr) });
  } catch (e) {
    if (e instanceof QuotaError) {
      pausedUntil = Date.now() + 10 * 60_000;
      log(`Gemini paused 10 min: ${e.message}`);
      db.prepare(`UPDATE jobs SET score_attempts = score_attempts - 1 WHERE id IN (${rows.map(() => "?").join(",")})`).run(...rows.map((r) => r.id));
    } else {
      log(`fit scoring failed: ${(e as Error).message}`);
      // After 3 failed tries stop the alert saying "Fit scoring…" forever; it is retried later (see prune.ts).
      for (const j of jobs) {
        const fresh = getJob(j.id);
        const tries = (db.prepare("SELECT score_attempts n FROM jobs WHERE id = ?").get(j.id) as { n: number }).n;
        if (fresh?.alert_msg_id && tries >= 3) {
          const { text, keyboard } = formatJobAlert(fresh);
          await editMessage(fresh.alert_msg_id, text, keyboard).catch(() => {});
        }
      }
    }
    return;
  }

  const alerts = getAlertSettings();
  const maxYears = maxExperience(getProfile());
  for (const r of results) {
    const job = jobs.find((j) => j.id === r.id);
    if (!job) continue;
    const dealbreakers: Dealbreaker[] = [...job.dealbreakers];
    let eligible = job.eligible;
    let expMin = job.exp_min;
    if (expMin == null && r.min_years != null) expMin = r.min_years;
    if (expMin != null && expMin > maxYears && !dealbreakers.some((d) => d.kind === "experience")) {
      dealbreakers.push({ kind: "experience", label: experienceLabel(expMin), blocking: true });
      eligible = "no";
    }
    // Gemini's "not for freshers" only counts when there was a real posting to read; a missing description means "unknown".
    const hasText = (job.description || "").trim().length >= 300;
    if (!r.fresher_ok && eligible !== "yes" && hasText) eligible = "no";
    const batchYears = job.batch_years.length ? job.batch_years : r.batch_years;
    const must = r.must_have_skills.length ? r.must_have_skills : job.must_skills || [];
    const nice = r.nice_to_have_skills.length ? r.nice_to_have_skills : job.nice_skills || [];
    const priority = computePriority({ isContact: !!job.is_contact, isNewGrad: !!job.is_newgrad, fit: r.fit, eligible }, alerts);
    db.prepare(`UPDATE jobs SET fit_score = ?, fit_reason = ?, must_skills = ?, nice_skills = ?, team = COALESCE(team, ?), exp_min = ?,
        batch_years = ?, eligible = ?, dealbreakers = ?, priority = ?, scored_at = ? WHERE id = ?`)
      .run(r.fit, r.reason, JSON.stringify(must), JSON.stringify(nice), r.team, expMin, JSON.stringify(batchYears), eligible,
        JSON.stringify(dealbreakers), priority, Date.now(), job.id);
    refreshLocalAts(job.id);

    const fresh = getJob(job.id);
    if (fresh?.alert_msg_id) {
      const { text, keyboard } = formatJobAlert(fresh);
      await editMessage(fresh.alert_msg_id, text, keyboard).catch((e) => log(`edit failed: ${e.message}`));
    }
  }
  log(`fit-scored ${results.length} job(s) · ${quotaLeft("fit")} Flash-Lite calls left today`);
}
