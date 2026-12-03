/**
 * Hiring101 Radar worker — runs 24/7 next to the web app.
 *   • polls career boards on a per-company cadence (1 / 3 / 5 min)
 *   • sends Telegram alerts (always with sound) the moment a match appears
 *   • fit-scores matches with Gemini Flash-Lite and edits the alert in place
 *   • discovers new company boards, sends pipeline reminders, pings the watchdog
 */
import "./env";
import { getDb } from "@/lib/db";
import { seedFromFile } from "@/lib/seed";
import { backfillDetails, livenessSweep, type CompanyRow, onceEvery } from "@/lib/radar";
import { runCheck, inflight, hostLoad, hostOf, lastSuccessfulCheck } from "./check";
import { ADAPTERS } from "@/lib/adapters";
import { doorCooldownLeft } from "@/lib/adapters/types";
import { sendMessage, telegramConfigured } from "@/lib/telegram";
import { geminiConfigured } from "@/lib/gemini";
import { setSetting } from "@/lib/settings";
import { runFitQueue } from "./fit";
import { runTelegramBot } from "./bot";
import { runDiscoveryTick } from "./discovery";
import { runReminders } from "./reminders";
import { alertSweeper } from "./alerting";
import { announceClosed } from "./closed";
import { runBackup } from "./backup";
import { pruneOldData } from "./prune";
import { log } from "./log";

const MAX_CONCURRENCY = Number(process.env.POLL_CONCURRENCY || 8);
const PER_HOST = Number(process.env.POLL_PER_HOST || 2);

function schedulerTick() {
  const db = getDb();
  const free = MAX_CONCURRENCY - inflight.size;
  if (free <= 0) return;
  const due = db.prepare(`SELECT * FROM companies WHERE tier != 'disabled' AND ats != 'unsupported' AND next_check_at <= ?
      ORDER BY is_contact DESC, next_check_at ASC LIMIT ?`).all(Date.now(), free * 4) as CompanyRow[];
  let started = 0;
  for (const c of due) {
    if (started >= free) break;
    if (inflight.has(c.id) || !ADAPTERS[c.ats]) continue;
    if (c.ats === "workday" && doorCooldownLeft("workday") > 0) continue; // Workday rate-limited us: wait out the cooldown
    const host = hostOf(c);
    if ((hostLoad.get(host) || 0) >= PER_HOST) continue;
    started++;
    void runCheck(c);
  }
}

async function heartbeat() {
  setSetting("worker_heartbeat", Date.now());
  const url = process.env.HEALTHCHECK_URL;
  // Only report healthy if the Radar actually reached a job board recently.
  if (url && Date.now() - lastSuccessfulCheck() < 10 * 60_000) {
    try { await fetch(url, { method: "GET", signal: AbortSignal.timeout(10_000) }); } catch { /* watchdog will notice */ }
  }
}

function every(ms: number, fn: () => unknown, name: string) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await fn(); } catch (e) { log(`${name} error: ${(e as Error).message}`); }
    finally { running = false; }
  };
  void run();
  return setInterval(run, ms);
}

async function main() {
  getDb();
  seedFromFile();
  setSetting("radar_mode", "always");
  const n = (getDb().prepare("SELECT COUNT(*) n FROM companies WHERE tier != 'disabled'").get() as { n: number }).n;
  log(`Hiring101 Radar starting — ${n} active sources · Telegram ${telegramConfigured() ? "on" : "OFF"} · Gemini ${geminiConfigured() ? "on" : "OFF"}`);
  if (!telegramConfigured()) log("Set TELEGRAM_BOT_TOKEN in .env to get alerts.");

  every(2_000, schedulerTick, "scheduler");
  every(60_000, heartbeat, "heartbeat");
  every(20_000, runFitQueue, "fit");
  every(300_000, () => backfillDetails(10), "details");
  every(60_000, alertSweeper, "alert-sweeper");
  every(120_000, runDiscoveryTick, "discovery");
  every(15 * 60_000, runReminders, "reminders");
  every(60 * 60_000, () => { runBackup(); }, "backup");
  every(6 * 3600_000, () => { pruneOldData(); }, "prune");
  every(3 * 60_000, async () => { // closes jobs on windowed boards (Workday, Oracle, Amazon, Microsoft) by asking the board directly
    const { closed } = await livenessSweep();
    if (closed.length) await announceClosed(closed);
  }, "liveness");
  if (telegramConfigured()) void runTelegramBot();

  if (telegramConfigured() && onceEvery("startup_msg", 30 * 60_000)) {
    await sendMessage(`✅ <b>Hiring101 Radar is running</b>\nWatching ${n} sources. Alerts will ring for every new match.`).catch((e) => log(`Telegram: ${e.message}`));
  }
}

process.on("uncaughtException", (e) => log(`uncaught: ${e?.message || e}`)); // keep the Radar alive; Docker restarts it if it truly dies
process.on("unhandledRejection", (e) => log(`unhandled: ${(e as Error)?.message || e}`));
void main();
