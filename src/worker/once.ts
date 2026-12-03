/**
 * Hiring101 Radar — one run, then exit. Used on GitHub Actions, where a timer starts it every 15 minutes.
 * Does in one go what the always-on worker does continuously: read Telegram taps, check every board,
 * alert, fit-score, close vanished postings, remind, discover, tidy up, ping the watchdog.
 */
import "./env";
import { getDb } from "@/lib/db";
import { seedFromFile } from "@/lib/seed";
import { backfillDetails, livenessSweep, onceEvery, refreshLocalAts, type CompanyRow } from "@/lib/radar";
import { ADAPTERS } from "@/lib/adapters";
import { doorCooldownLeft } from "@/lib/adapters/types";
import { sendMessage, telegramConfigured } from "@/lib/telegram";
import { getSetting, setSetting } from "@/lib/settings";
import { getResume } from "@/lib/resume";
import { reevaluateOpenJobs, rulesChanged } from "@/lib/reevaluate";
import { runCheck, hostLoad, hostOf, stats } from "./check";
import { runFitQueue } from "./fit";
import { processPendingUpdates } from "./bot";
import { runDiscoveryTick } from "./discovery";
import { runReminders } from "./reminders";
import { alertSweeper } from "./alerting";
import { announceClosed } from "./closed";
import { pruneOldData } from "./prune";
import { log, summary } from "./log";

const CONCURRENCY = Number(process.env.POLL_CONCURRENCY || 8);
const PER_HOST = Number(process.env.POLL_PER_HOST || 2);
const BUDGET_MS = Number(process.env.RUN_BUDGET_SEC || 480) * 1000; // stop starting new work after 8 min
const HOUR = 3600_000;

async function step(name: string, fn: () => unknown) {
  try { await fn(); } catch (e) { log(`${name} error: ${(e as Error).message}`); summary(`step "${name}" failed`); }
}

/** Checks every due board with a small pool: at most CONCURRENCY at once and PER_HOST per job-board host. */
async function checkAllDue(deadline: number) {
  const db = getDb();
  // Every board is due on each run (the per-company 1–5 min cadence is shorter than the timer); boards with no
  // India roles keep their once-a-day schedule.
  const due = db.prepare(`SELECT * FROM companies WHERE tier != 'disabled' AND ats != 'unsupported' AND next_check_at <= ?
      ORDER BY is_contact DESC, next_check_at ASC`).all(Date.now() + 10 * 60_000) as CompanyRow[];
  const queue = due.filter((c) => ADAPTERS[c.ats]);
  const running = new Set<Promise<void>>();
  while (queue.length && Date.now() < deadline) {
    // Workday answered 429: leave its boards for the next run instead of failing each one against the block.
    if (doorCooldownLeft("workday") > 0) for (let k = queue.length - 1; k >= 0; k--) if (queue[k].ats === "workday") queue.splice(k, 1);
    if (!queue.length) break;
    const i = queue.findIndex((c) => (hostLoad.get(hostOf(c)) || 0) < (hostOf(c) === "workday" ? 1 : PER_HOST));
    if (running.size >= CONCURRENCY || i < 0) { await Promise.race(running); continue; }
    const [c] = queue.splice(i, 1);
    const p: Promise<void> = runCheck(c, { scoreNow: false }).catch(() => {})
      .then(() => (c.ats === "workday" ? new Promise<void>((r) => setTimeout(r, 2500)) : undefined)) // be gentle with Workday
      .finally(() => running.delete(p));
    running.add(p);
  }
  await Promise.all(running);
  return { due: due.length, skipped: queue.length };
}

export async function runOnce() {
  const started = Date.now();
  const deadline = started + BUDGET_MS;
  process.env.HIRING101_MODE = "actions";
  const db = getDb();
  seedFromFile();
  setSetting("radar_mode", "actions");
  // Settings changed on your PC since the last run: re-apply them to the jobs already on the radar.
  await step("rules", () => { if (rulesChanged()) summary(`settings changed: re-checked ${reevaluateOpenJobs()} open jobs`); });

  // Tell her if GitHub paused the timer for a long time (alerts in that gap arrive now, late).
  const lastRun = getSetting<number>("last_run_at", 0);
  if (lastRun && started - lastRun > 3 * HOUR && telegramConfigured()) {
    await sendMessage(`⏱️ <b>Radar was paused for ${Math.round((started - lastRun) / HOUR)} h</b>\nGitHub didn't start the timer during that time. Catching up now — any matches from the gap follow.`, undefined, undefined, { silent: true }).catch(() => {});
  }

  if (telegramConfigured()) await step("telegram", processPendingUpdates);

  // A new resume uploaded from the dashboard: re-score recent matches against it.
  const resume = getResume();
  if (resume && resume.uploaded_at > getSetting<number>("ats_refreshed_for", 0)) {
    await step("ats-refresh", () => {
      const ids = db.prepare("SELECT id FROM jobs WHERE rule_pass = 1 AND closed_at IS NULL AND detected_at >= ?").all(started - 21 * 86400_000) as { id: number }[];
      for (const { id } of ids) refreshLocalAts(id);
      setSetting("ats_refreshed_for", resume.uploaded_at);
    });
  }

  let boards = { due: 0, skipped: 0 };
  await step("boards", async () => { boards = await checkAllDue(deadline); });
  await step("liveness", async () => { const { closed } = await livenessSweep({ maxMs: Math.max(5_000, Math.min(60_000, deadline - Date.now())) }); if (closed.length) { await announceClosed(closed); stats.closed += closed.length; } });
  await step("alert-sweeper", alertSweeper);
  // Fit scores: a few batches per run (each batch is one Gemini call for up to 8 jobs).
  if (Date.now() < deadline) await step("details", async () => { const n = await backfillDetails(80); if (n) summary(`filled in ${n} missing job descriptions`); });
  for (let i = 0; i < 4 && Date.now() < deadline; i++) await step("fit", runFitQueue);
  await step("reminders", runReminders);
  for (let i = 0; i < 3 && Date.now() < deadline; i++) await step("discovery", runDiscoveryTick);
  if (onceEvery("prune", 6 * HOUR)) await step("prune", () => { pruneOldData(); });
  if (telegramConfigured()) await step("telegram", processPendingUpdates); // taps made while this run was working

  setSetting("worker_heartbeat", Date.now());
  setSetting("last_run_at", started);
  if (telegramConfigured() && !getSetting<boolean>("actions_welcome_sent", false) && getSetting<string | null>("telegram_chat_id", null)) {
    await sendMessage(`✅ <b>Hiring101 Radar is running on GitHub</b>\nIt checks every board every 15 minutes. Watching ${stats.checked} board(s) on this run.`, undefined, undefined, { silent: true }).catch(() => {});
    setSetting("actions_welcome_sent", true);
  }
  const url = process.env.HEALTHCHECK_URL;
  if (url && stats.ok > 0) await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => {});

  summary(`radar run: ${stats.checked} boards checked (${stats.ok} ok, ${stats.failed} failed${boards.skipped ? `, ${boards.skipped} left for next run` : ""}), `
    + `${stats.newJobs} new postings, ${stats.alerts} alerts, ${stats.closed} closed · ${Math.round((Date.now() - started) / 1000)} s`);
  return { ...stats };
}
