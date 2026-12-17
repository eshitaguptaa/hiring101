/**
 * npm run workday:relay — on your PC, every 15 minutes (Windows Task Scheduler; see docs/WORKDAY_RELAY.md).
 *
 * Workday refuses GitHub's servers, so the Workday boards are fetched from your PC instead:
 *   1. download the radar's latest data into a throwaway copy (your real data is never changed from here)
 *   2. check every Workday board, plus the few Workday "still open?" and job-description lookups the radar wants,
 *      recording Workday's answers
 *   3. upload the answers, encrypted, to the "workday-relay" branch of your data repository
 * The next GitHub run uses them: new jobs, Telegram alerts and closures happen there, exactly as for other boards.
 * Nothing here sends Telegram messages or calls Gemini.
 */
import "../src/worker/env";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const k of ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "GEMINI_API_KEY", "HEALTHCHECK_URL"]) delete process.env[k];
const tmp = path.join(os.tmpdir(), `h101-relay-${process.pid}-${Date.now()}.db`);
process.env.DATABASE_PATH = tmp;

async function main() {
  const started = Date.now();
  const { syncOptionsFromEnv, fetchRemote } = await import("../src/lib/sync");
  const o = syncOptionsFromEnv();
  // A separate checkout, so this never disturbs a dashboard sync running at the same moment.
  const { db: bytes } = fetchRemote({ ...o, dir: path.join(path.dirname(o.dir), "relay-src") });
  if (!bytes) throw new Error("the radar hasn't saved any data yet — run it on GitHub once first");
  fs.writeFileSync(tmp, bytes);

  const { startRelayRecording, stopRelay, doorCooldownLeft } = await import("../src/lib/adapters/types");
  const { getDb, closeDb } = await import("../src/lib/db");
  const { checkCompany, livenessSweep, backfillDetails } = await import("../src/lib/radar");
  const { uploadRelay } = await import("../src/lib/relay");
  type Row = Parameters<typeof checkCompany>[0];

  startRelayRecording();
  const db = getDb();
  const companies = db.prepare("SELECT * FROM companies WHERE ats = 'workday' AND tier != 'disabled' ORDER BY is_contact DESC, name").all() as Row[];
  const boards: string[] = [];
  const failed: string[] = [];
  for (const c of companies) {
    if (doorCooldownLeft("workday") > 0) break; // Workday said "slow down" even to your PC: stop, send what we have
    const r = await checkCompany(c);
    if (!r.ok && /cooling down/.test(r.error || "")) break;
    boards.push(c.slug);
    if (!r.ok) failed.push(`${c.name}: ${r.error}`);
  }
  // The same "still open?" and description lookups the GitHub run is about to make (same data, same picks).
  if (doorCooldownLeft("workday") === 0) await livenessSweep({ maxMs: 60_000, onlyAts: "workday" });
  if (doorCooldownLeft("workday") === 0) await backfillDetails(80, { onlyAts: "workday" });
  const entries = stopRelay();
  closeDb();

  uploadRelay(o, { v: 1, at: started, boards, entries });
  const when = new Date().toLocaleTimeString("en-IN");
  console.log(`✔ ${when} Workday: ${boards.length - failed.length}/${companies.length} boards fetched, ${Object.keys(entries).length} answers sent to the radar`);
  for (const f of failed) console.log(`  ✘ ${f}`);
}

main().then(
  () => { for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true }); process.exit(0); },
  (e) => { for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true }); console.error(`✘ ${new Date().toLocaleTimeString("en-IN")} Workday relay failed: ${(e as Error).message}`); process.exit(1); },
);
