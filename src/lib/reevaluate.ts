/**
 * Re-applies your rules (Settings) to every open job from the last 30 days, so the feed and labels reflect a change
 * straight away instead of only for new postings. Runs when you save Settings, and on the GitHub radar's next run
 * after a change arrives from your PC (the radar's copy of the jobs is the one that's kept).
 */
import { getDb } from "./db";
import { computePriority, evaluateJob, experienceLabel, maxExperience } from "./rules";
import { getAlertSettings, getProfile, getSetting, setSetting } from "./settings";

/** Bump when the rules themselves change (e.g. how experience is read), so stored jobs are re-checked once. */
export const RULES_VERSION = 4;

export function reevaluateOpenJobs(): number {
  const profile = getProfile();
  const alerts = getAlertSettings();
  const maxYears = maxExperience(profile);
  const db = getDb();
  const rows = db.prepare(`SELECT j.id, j.title, j.locations, j.description, j.posted_at, j.fit_score, j.exp_min, j.ai_exp_min, j.scored_at, j.eligible AS prev_eligible, c.is_contact FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.closed_at IS NULL AND j.detected_at >= ?`).all(Date.now() - 30 * 86400_000) as
    { id: number; title: string; locations: string; description: string | null; posted_at: number | null; fit_score: number | null; exp_min: number | null; ai_exp_min: number | null; scored_at: number | null; prev_eligible: string; is_contact: number }[];
  const upd = db.prepare(`UPDATE jobs SET rule_pass = ?, rule_reasons = ?, exp_min = ?, batch_years = ?, eligible = ?, dealbreakers = ?,
      is_newgrad = ?, is_ghost = ?, priority = ? WHERE id = ?`);
  db.transaction(() => {
    for (const r of rows) {
      // What Gemini read from the posting (checked against its own words) counts over the text rules.
      const e = evaluateJob({ title: r.title, locations: JSON.parse(r.locations), description: r.description || "", postedAt: r.posted_at }, profile, Date.now(), { aiExpMin: r.ai_exp_min });
      // Older scores (before the quote check) kept their experience in exp_min; use it only when nothing else says.
      let exp = e.expMin;
      if (exp == null && r.ai_exp_min == null && r.scored_at != null && r.exp_min != null) exp = r.exp_min;
      if (exp != null && exp > maxYears && !e.dealbreakers.some((d) => d.kind === "experience")) {
        e.dealbreakers.push({ kind: "experience", label: experienceLabel(exp), blocking: true });
        e.eligible = "no";
      }
      // Gemini judged the full posting "not for freshers" (e.g. a senior role): keep that unless the rules now clearly say yes.
      if (r.prev_eligible === "no" && r.scored_at != null && (r.description || "").length >= 300 && e.eligible === "unknown") e.eligible = "no";
      const pri = computePriority({ isContact: !!r.is_contact, isNewGrad: e.isNewGrad, fit: r.fit_score, eligible: e.eligible }, alerts);
      upd.run(e.pass ? 1 : 0, JSON.stringify(e.reasons), exp, JSON.stringify(e.batchYears), e.eligible, JSON.stringify(e.dealbreakers), e.isNewGrad ? 1 : 0, e.isGhost ? 1 : 0, pri, r.id);
    }
  })();
  setSetting("rules_applied_at", Date.now());
  setSetting("rules_version", RULES_VERSION);
  return rows.length;
}

/** True when your settings changed after the rules were last applied to the stored jobs, or the rules were updated. */
export function rulesChanged(): boolean {
  if (getSetting<number>("rules_version", 0) !== RULES_VERSION) return true;
  const row = getDb().prepare("SELECT MAX(updated_at) t FROM settings WHERE key IN ('profile', 'alerts')").get() as { t: number | null };
  return row.t != null && row.t > getSetting<number>("rules_applied_at", 0);
}
