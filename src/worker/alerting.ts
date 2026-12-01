import { getDb } from "@/lib/db";
import { getJob } from "@/lib/jobs";
import { formatJobAlert } from "@/lib/alerts";
import { sendMessage } from "@/lib/telegram";
import { geminiConfigured } from "@/lib/gemini";
import { markAlerted } from "@/lib/radar";
import { log } from "./log";

const sending = new Set<number>();
export async function alertJob(jobId: number) {
  if (sending.has(jobId)) return;
  const job = getJob(jobId);
  if (!job || job.alerted_at || job.closed_at) return; // never alert for a posting that is already gone
  sending.add(jobId);
  try {
    const { text, keyboard } = formatJobAlert(job, { scoring: geminiConfigured() });
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const msgId = await sendMessage(text, keyboard);
        if (msgId == null) return; // Telegram not linked yet — the sweeper retries once it is
        markAlerted(jobId, msgId);
        log(`🔔 alert sent: ${job.company} — ${job.title}`);
        return;
      } catch (e) {
        log(`alert attempt ${attempt} failed for job ${jobId}: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, attempt * 3000));
      }
    }
  } finally {
    sending.delete(jobId);
  }
}

/** Safety net: any match from the last 6 h that never got an alert (Telegram down, worker restart) is sent now. */
export async function alertSweeper() {
  const rows = getDb().prepare(`SELECT j.id FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.rule_pass = 1 AND j.baseline = 0 AND j.alerted_at IS NULL AND j.duplicate_of IS NULL AND j.closed_at IS NULL
        AND j.status = 'new' AND c.muted = 0 AND j.detected_at >= ? ORDER BY j.detected_at ASC LIMIT 20`)
    .all(Date.now() - 6 * 3600_000) as { id: number }[];
  for (const r of rows) await alertJob(r.id);
}

