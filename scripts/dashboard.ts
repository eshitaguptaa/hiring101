/**
 * npm run dashboard — open Hiring101 on your PC while the radar runs on GitHub.
 * Syncs first, keeps syncing every 5 minutes while open, and once more when you press Ctrl+C.
 */
import "../src/worker/env";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { syncOnce } from "./sync";

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const PORT = process.env.PORT || "3000";

async function safeSync(label: string) {
  try { await syncOnce(true); console.log(`✔ ${label} · ${new Date().toLocaleTimeString("en-IN")}`); }
  catch (e) { console.error(`✘ ${label} failed: ${(e as Error).message}`); }
}

/** Rebuild when there is no build yet, or any source file is newer than it (e.g. after an update). */
function needsBuild(): boolean {
  if (!fs.existsSync(".next/BUILD_ID")) return true;
  const built = fs.statSync(".next/BUILD_ID").mtimeMs;
  const newer = (p: string): boolean => {
    const st = fs.statSync(p);
    if (st.isDirectory()) return fs.readdirSync(p).some((f) => newer(path.join(p, f)));
    return st.mtimeMs > built;
  };
  return ["src", "next.config.ts", "package.json"].some((p) => fs.existsSync(p) && newer(p));
}

async function main() {
  console.log("Downloading the radar's latest data…");
  await safeSync("Synced");
  if (needsBuild()) {
    console.log(fs.existsSync(".next/BUILD_ID") ? "The app changed since the last build: rebuilding (about a minute)…" : "First start: building the app (about a minute)…");
    const b = spawnSync(npx, ["next", "build"], { stdio: "inherit", shell: process.platform === "win32" });
    if (b.status !== 0) process.exit(1);
  }
  const web = spawn(npx, ["next", "start", "-p", PORT, "-H", "127.0.0.1"], { stdio: "inherit", shell: process.platform === "win32" });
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
