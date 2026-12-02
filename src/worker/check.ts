/** One board check plus everything that follows from it (alerts, closed/reopened edits, surge notice). Shared by
 *  the always-on worker (index.ts) and the timer runner used on GitHub Actions (once.ts). */
import { checkCompany, type CompanyRow, recordEvent, onceEvery } from "@/lib/radar";
import { ADAPTERS } from "@/lib/adapters";
import { sendMessage, esc } from "@/lib/telegram";
import { runFitQueue } from "./fit";
import { alertJob } from "./alerting";
import { announceClosed, announceReopened } from "./closed";
import { log } from "./log";

export const inflight = new Set<number>();
export const hostLoad = new Map<string, number>();
let lastOk = Date.now();
export const lastSuccessfulCheck = () => lastOk;
export const stats = { checked: 0, ok: 0, failed: 0, newJobs: 0, alerts: 0, closed: 0 };

/** Which "door" a board is behind. All Workday boards share one limit (they throttle by your address, not by company). */
export function hostOf(c: CompanyRow): string {
  if (c.ats === "workday") return "workday";
  try {
    return ADAPTERS[c.ats].host({ id: c.id, name: c.name, ats: c.ats, slug: c.slug, config: JSON.parse(c.config) });
  } catch {
    return c.ats;
  }
}

export async function runCheck(c: CompanyRow, opts: { scoreNow?: boolean } = {}) {
  const host = hostOf(c);
  inflight.add(c.id);
  hostLoad.set(host, (hostLoad.get(host) || 0) + 1);
  stats.checked++;
  try {
    const r = await checkCompany(c);
    if (r.ok) {
      stats.ok++;
      stats.newJobs += r.newJobs;
      lastOk = Date.now();
      if (r.newJobs) log(`${c.name}: ${r.newJobs} new posting(s), ${r.alertable.length} match(es)`);
      for (const id of r.alertable) { await alertJob(id); stats.alerts++; }
      if (r.closed.length) { await announceClosed(r.closed); stats.closed += r.closed.length; }
      if (r.reopened.length) await announceReopened(r.reopened);
      if (r.alertable.length && opts.scoreNow !== false) void runFitQueue(); // score right away so the alert gets its fit score in seconds
      if (r.surge) {
        recordEvent("info", r.surge, c.id);
        await sendMessage(`📈 <b>Hiring surge</b>\n${esc(r.surge)}`).catch(() => {});
      }
    } else {
      stats.failed++;
      if (c.is_contact && c.consecutive_failures + 1 >= 3 && onceEvery(`down_${c.id}`, 6 * 3600_000)) {
        recordEvent("source_down", `${c.name} feed failing: ${r.error}`, c.id);
        await sendMessage(`⚠️ <b>${esc(c.name)}</b> feed has failed 3 times in a row.\n<code>${esc(r.error?.slice(0, 200))}</code>\nThe Radar keeps retrying; check Sources in Hiring101.`).catch(() => {});
      }
    }
  } finally {
    inflight.delete(c.id);
    hostLoad.set(host, (hostLoad.get(host) || 1) - 1);
  }
}
