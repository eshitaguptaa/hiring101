/**
 * npm run radar:once — what GitHub Actions runs every 15 minutes:
 *   1. download + decrypt the latest data from your private data repository
 *   2. one radar run (checks, alerts, fit scores, closings, reminders…)
 *   3. encrypt + upload the data (merging any edits you made from the dashboard meanwhile)
 */
import "../src/worker/env";
import path from "node:path";

async function main() {
  const dbFile = process.env.DATABASE_PATH || path.join(process.cwd(), "storage", "hiring101.db");
  process.env.DATABASE_PATH = dbFile;
  const { syncOptionsFromEnv, pullToFile, pushFromFile } = await import("../src/lib/sync");
  const o = syncOptionsFromEnv();
  const base = pullToFile(o, dbFile);
  console.log(base ? "data downloaded" : "no saved data yet — starting fresh (first run: existing jobs are recorded without alerts)");

  const { runOnce } = await import("../src/worker/once");
  const { closeDb } = await import("../src/lib/db");
  let runError: unknown = null;
  try { await runOnce(); } catch (e) { runError = e; }
  closeDb();
  // Upload even after a failed run, so alerts already sent are remembered and never sent twice.
  pushFromFile(o, dbFile, base);
  console.log("data saved");
  if (runError) throw runError;
}

main().then(() => process.exit(0), (e) => { console.error(`radar run failed: ${(e as Error).message}`); process.exit(1); });
