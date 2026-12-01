import { getDb } from "@/lib/db";
import { QuotaError, geminiConfigured, quotaLeft, scoreFitBatch, type FitInput } from "@/lib/gemini";
import { getJob } from "@/lib/jobs";
import { profileSummary, refreshLocalAts } from "@/lib/radar";
import { computePriority, experienceLabel, maxExperience, type Dealbreaker } from "@/lib/rules";
import { getAlertSettings, getProfile } from "@/lib/settings";
import { editMessage } from "@/lib/telegram";
import { formatJobAlert } from "@/lib/alerts";
import { log } from "./log";
import { DETAIL_ATS_LIST } from "@/lib/adapters";
import { evaluateJob } from "@/lib/rules";

const DETAIL_ATS = DETAIL_ATS_LIST.map((a) => `'${a}'`).join(",");

/** True when Gemini's quote really is in the posting (so a made-up number can't change eligibility). */
export function quoteInPosting(quote: string | null, description: string): boolean {
  if (!quote) return false;
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
  const q = norm(quote), d = norm(description);
  if (q.length < 8) return false;
  if (d.includes(q)) return true;
  // allow small differences: most of the quote's words, in order, within the posting
  const words = q.split(" ").filter((w) => w.length > 1);
  let hit = 0, pos = 0;
  for (const w of words) { const i = d.indexOf(w, pos); if (i >= 0) { hit++; pos = i + w.length; } }
  return words.length > 0 && hit / words.length >= 0.85 && /\d/.test(q);
}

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
        -- don't judge a job before its full posting is loaded (give the details fetch up to 2 days)
        AND (COALESCE(LENGTH(j.description), 0) >= 300 OR j.detail_at IS NOT NULL OR c.ats NOT IN (${DETAIL_ATS}) OR j.detected_at < ?)
        AND j.status != 'dismissed' AND (j.baseline = 0 OR (? = 1 AND COALESCE(j.posted_at, j.detected_at) >= ?))
      ORDER BY j.baseline ASC, c.is_contact DESC, j.detected_at DESC LIMIT ?`)
    .all(Date.now() - 2 * 86400_000, allowBaseline, Date.now() - 14 * 86400_000, BATCH) as { id: number }[];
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
    const pr = getProfile();
    const description = job.description || "";
    const hasText = description.trim().length >= 300;
    // Gemini's reading of the experience requirement wins when it can point to the words in the posting.
    const aiExp = r.min_years != null && quoteInPosting(r.experience_quote, description) ? r.min_years : null;
    const e = evaluateJob({ title: job.title, locations: job.locations, description, postedAt: job.posted_at }, pr, Date.now(), { aiExpMin: aiExp });
    let expMin = e.expMin;
    const dealbreakers: Dealbreaker[] = [...e.dealbreakers];
    let eligible = e.eligible;
    // No quote to check but a number anyway: only use it when the text rules found nothing and there was real text.
    if (expMin == null && r.min_years != null && hasText) {
      expMin = r.min_years;
      if (expMin > maxYears) { dealbreakers.push({ kind: "experience", label: experienceLabel(expMin), blocking: true }); eligible = "no"; }
      else if (eligible === "unknown") eligible = "yes";
    }
    // Gemini's "not for freshers" only counts when there was a real posting to read; a missing description means "unknown".
    if (!r.fresher_ok && eligible !== "yes" && hasText) eligible = "no";
    const batchYears = e.batchYears.length ? e.batchYears : r.batch_years;
    if (!e.batchYears.length && batchYears.length && !batchYears.includes(pr.batchYear) && hasText) {
      dealbreakers.push({ kind: "batch", label: `Only ${batchYears.join("/")} batch`, blocking: true });
      eligible = "no";
    }
    const must = r.must_have_skills.length ? r.must_have_skills : job.must_skills || [];
    const nice = r.nice_to_have_skills.length ? r.nice_to_have_skills : job.nice_skills || [];
    const priority = computePriority({ isContact: !!job.is_contact, isNewGrad: !!job.is_newgrad, fit: r.fit, eligible }, alerts);
    db.prepare(`UPDATE jobs SET fit_score = ?, fit_reason = ?, must_skills = ?, nice_skills = ?, team = COALESCE(team, ?), exp_min = ?,
        batch_years = ?, eligible = ?, dealbreakers = ?, priority = ?, scored_at = ?, ai_exp_min = ?, ai_exp_quote = ? WHERE id = ?`)
      .run(r.fit, r.reason, JSON.stringify(must), JSON.stringify(nice), r.team, expMin, JSON.stringify(batchYears), eligible,
        JSON.stringify(dealbreakers), priority, Date.now(), aiExp, aiExp != null ? r.experience_quote : null, job.id);
    refreshLocalAts(job.id);

    const fresh = getJob(job.id);
    if (fresh?.alert_msg_id) {
      const { text, keyboard } = formatJobAlert(fresh);
      await editMessage(fresh.alert_msg_id, text, keyboard).catch((e) => log(`edit failed: ${e.message}`));
    }
  }
  log(`fit-scored ${results.length} job(s) · ${quotaLeft("fit")} Flash-Lite calls left today`);
}
