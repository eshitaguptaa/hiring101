/**
 * npm run sync — on your PC: send your dashboard edits up and bring the radar's latest data down.
 * Needs DATA_REPO_URL and DATA_KEY in .env (see docs/GITHUB_ACTIONS.md).
 */
import "../src/worker/env";

export async function syncOnce(quiet = false): Promise<void> {
  const { syncOptionsFromEnv, syncLive } = await import("../src/lib/sync");
  const { openDbFile, DB_PATH } = await import("../src/lib/db");
  const db = openDbFile(DB_PATH);
  try {
    const r = syncLive(syncOptionsFromEnv(), db);
    if (!quiet) console.log(r.remoteWasEmpty ? "✔ Uploaded this PC's data (the radar hasn't saved anything yet)." : `✔ Synced with the radar · ${new Date().toLocaleTimeString("en-IN")}`);
  } finally {
    db.close();
  }
}

if (process.argv[1] && /sync\.ts$/.test(process.argv[1])) {
  syncOnce().then(() => process.exit(0), (e) => { console.error(`✘ Sync failed: ${(e as Error).message}`); process.exit(1); });
}
