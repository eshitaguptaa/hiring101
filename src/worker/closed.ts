import { getDb } from "@/lib/db";
import { getJob } from "@/lib/jobs";
import { formatClosedAlert, formatJobAlert } from "@/lib/alerts";
import { editMessage } from "@/lib/telegram";
import { geminiConfigured } from "@/lib/gemini";
import { log } from "./log";

/** Marks the Telegram alert of each closed job as closed and removes its buttons, so a dead posting never tempts a tap. */
export async function announceClosed(ids: number[]) {
  const db = getDb();
  for (const id of ids) {
    const job = getJob(id);
    if (!job) continue;
    log(`🚪 posting closed: ${job.company} — ${job.title}`);
    if (!job.alert_msg_id || job.closed_notified_at) continue;
    try {
      const { text, keyboard } = formatClosedAlert(job);
      await editMessage(job.alert_msg_id, text, keyboard);
      db.prepare("UPDATE jobs SET closed_notified_at = ? WHERE id = ?").run(Date.now(), id);
    } catch (e) {
      log(`closed-alert edit failed for job ${id}: ${(e as Error).message}`);
    }
  }
}

/** A posting that came back (rare): restore its alert so the buttons work again. */
export async function announceReopened(ids: number[]) {
  const db = getDb();
  for (const id of ids) {
    const job = getJob(id);
    if (!job?.alert_msg_id || !job.closed_notified_at) continue;
    try {
      const { text, keyboard } = formatJobAlert(job, { scoring: geminiConfigured() });
      await editMessage(job.alert_msg_id, text, keyboard);
      db.prepare("UPDATE jobs SET closed_notified_at = NULL WHERE id = ?").run(id);
    } catch (e) {
      log(`reopen edit failed for job ${id}: ${(e as Error).message}`);
    }
  }
}
