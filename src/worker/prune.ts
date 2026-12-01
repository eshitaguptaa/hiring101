import { getDb } from "@/lib/db";
import { log } from "./log";

const DAY = 86400_000;

/**
 * Keeps the database from growing forever without touching anything you'd look at again:
 * closed history rows and pipeline jobs are always kept; only bulky text/log data is trimmed.
 */
export function pruneOldData(now = Date.now()): { events: number; descriptions: number } {
  const db = getDb();
  const events = db.prepare("DELETE FROM events WHERE created_at < ?").run(now - 60 * DAY).changes;
  // Full posting text of jobs closed 90+ days ago (and not in the pipeline) — title, company, dates, reason all stay.
  const descriptions = db.prepare(`UPDATE jobs SET description = NULL
      WHERE description IS NOT NULL AND closed_at IS NOT NULL AND closed_at < ?
        AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = jobs.id)`).run(now - 90 * DAY).changes;
  // Non-India postings closed a month ago are never shown anywhere; forget them.
  db.prepare("DELETE FROM jobs WHERE is_india = 0 AND closed_at IS NOT NULL AND closed_at < ? AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = jobs.id)").run(now - 30 * DAY);
  db.prepare("DELETE FROM llm_usage WHERE day < ?").run(new Date(now - 90 * DAY).toISOString().slice(0, 10));
  db.prepare("DELETE FROM ats_checks WHERE created_at < ? AND job_id IS NULL").run(now - 180 * DAY);
  // Jobs whose scoring failed 3 times in a row (Gemini hiccup) get another chance, for 2 days after detection.
  db.prepare("UPDATE jobs SET score_attempts = 0 WHERE scored_at IS NULL AND score_attempts >= 3 AND closed_at IS NULL AND detected_at > ?").run(now - 2 * DAY);
  if (events || descriptions) log(`🧹 pruned ${events} old event(s), ${descriptions} old posting text(s)`);
  return { events, descriptions };
}
