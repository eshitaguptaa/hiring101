/**
 * Re-applies your rules (Settings) to every open job from the last 30 days, so the feed and labels reflect a change
 * straight away instead of only for new postings. Runs when you save Settings, and on the GitHub radar's next run
 * after a change arrives from your PC (the radar's copy of the jobs is the one that's kept).
 */
import { getDb } from "./db";
import { computePriority, evaluateJob, experienceLabel, maxExperience } from "./rules";
import { getAlertSettings, getProfile, getSetting, setSetting } from "./settings";

/** Bump when the rules themselves change (e.g. how experience is read), so stored jobs are re-checked once. */
export const RULES_VERSION = 2;

export function reevaluateOpenJobs(): number {
  const profile = getProfile();
  const alerts = getAlertSettings();
  const maxYears = maxExperience(profile);
  const db = getDb();
  const rows = db.prepare(`SELECT j.id, j.title, j.locations, j.description, j.posted_at, j.fit_score, j.exp_min, j.dealbreakers AS prev, c.is_contact FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.closed_at IS NULL AND j.detected_at >= ?`).all(Date.now() - 30 * 86400_000) as
    { id: number; title: string; locations: string; description: string | null; posted_at: number | null; fit_score: number | null; exp_min: number | null; prev: string | null; is_contact: number }[];
  const upd = db.prepare(`UPDATE jobs SET rule_pass = ?, rule_reasons = ?, exp_min = ?, batch_years = ?, eligible = ?, dealbreakers = ?,
      is_newgrad = ?, is_ghost = ?, priority = ? WHERE id = ?`);
  db.transaction(() => {
    for (const r of rows) {
      const e = evaluateJob({ title: r.title, locations: JSON.parse(r.locations), description: r.description || "", postedAt: r.posted_at }, profile);
      // Gemini may have found an experience requirement the text rules couldn't; judge it against the current limit too.
      const prevExp = (JSON.parse(r.prev || "[]") as { kind: string; label: string }[]).find((d) => d.kind === "experience");
      const exp = e.expMin ?? r.exp_min ?? (prevExp ? Number(prevExp.label.match(/\d+(\.\d+)?/)?.[0]) : null);
      if (exp != null && Number.isFinite(exp) && exp > maxYears && !e.dealbreakers.some((d) => d.kind === "experience")) {
        e.dealbreakers.push({ kind: "experience", label: experienceLabel(exp), blocking: true });
        e.eligible = "no";
      }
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
