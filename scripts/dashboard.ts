/**
 * npm run dashboard — open Hiring101 on your PC while the radar runs on GitHub.
 * Syncs first, keeps syncing every 5 minutes while open, and once more when you press Ctrl+C.
 */
import "../src/worker/env";
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { syncOnce } from "./sync";

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const PORT = process.env.PORT || "3000";

async function safeSync(label: string) {
  try { await syncOnce(true); console.log(`✔ ${label} · ${new Date().toLocaleTimeString("en-IN")}`); }
  catch (e) { console.error(`✘ ${label} failed: ${(e as Error).message}`); }
}

async function main() {
  console.log("Downloading the radar's latest data…");
  await safeSync("Synced");
  if (!fs.existsSync(".next/BUILD_ID")) {
    console.log("First start: building the app (about a minute)…");
    const b = spawnSync(npx, ["next", "build"], { stdio: "inherit", shell: process.platform === "win32" });
    if (b.status !== 0) process.exit(1);
  }
  const web = spawn(npx, ["next", "start", "-p", PORT], { stdio: "inherit", shell: process.platform === "win32" });
  console.log(`\nHiring101 is open at http://localhost:${PORT}  (Ctrl+C to close — your edits are synced first)\n`);
  const timer = setInterval(() => void safeSync("Synced"), 5 * 60_000);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    console.log("\nSaving your edits to the radar…");
    await safeSync("Final sync");
    web.kill();
    process.exit(0);
  };
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
  web.on("exit", () => void close());
}

void main();
