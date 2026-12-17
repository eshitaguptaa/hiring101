/**
 * Where the Workday relay is kept: branch "workday-relay" of your private data repository, one encrypted file.
 * Your PC (npm run workday:relay) replaces it every round; the GitHub radar only reads it. It never touches
 * your main data, so it can't clash with the radar's or the dashboard's uploads.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { decryptBuffer, encryptBuffer, type SyncOptions } from "./sync";
import type { RelayEntry } from "./adapters/types";

export const RELAY_BRANCH = "workday-relay";
const FILE = "relay.enc";
/** Older than this, a relay is not used (the PC was off, asleep, or offline). */
export const RELAY_MAX_AGE_MS = 45 * 60_000;

export type Relay = { v: 1; at: number; boards: string[]; entries: Record<string, RelayEntry> };

function git(dir: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Hiring101", "-c", "user.email=hiring101@users.noreply.github.com", "-c", "init.defaultBranch=main", ...args],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function repoDir(o: SyncOptions): string {
  const dir = path.join(path.dirname(o.dir), "relay-repo");
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, ".git"))) { git(dir, ["init", "-q"]); git(dir, ["remote", "add", "origin", o.repoUrl]); }
  else git(dir, ["remote", "set-url", "origin", o.repoUrl]);
  return dir;
}

/** PC side: replace the relay with this round's answers. */
export function uploadRelay(o: SyncOptions, relay: Relay) {
  const dir = repoDir(o);
  const file = path.join(dir, FILE);
  fs.writeFileSync(file, encryptBuffer(Buffer.from(JSON.stringify(relay)), o.key));
  // One parentless commit holding just this file, built without touching any local branch: the branch never grows.
  const blob = git(dir, ["hash-object", "-w", FILE]);
  const tree = execFileSync("git", ["mktree"], { cwd: dir, input: `100644 blob ${blob}\t${FILE}\n`, encoding: "utf8" }).trim();
  const commit = git(dir, ["commit-tree", tree, "-m", `Workday relay ${new Date(relay.at).toISOString()}`]);
  fs.rmSync(file, { force: true });
  try {
    git(dir, ["push", "-q", "--force", "origin", `${commit}:refs/heads/${RELAY_BRANCH}`]);
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr || (e as Error).message);
    throw new Error(`Upload to the data repository failed: ${msg.split("\n").filter(Boolean).slice(-2).join(" ")}`);
  }
}

/** GitHub side: the latest relay, or null if your PC has never sent one. */
export function fetchRelay(o: SyncOptions): Relay | null {
  const dir = repoDir(o);
  try {
    git(dir, ["fetch", "-q", "--depth", "1", "origin", RELAY_BRANCH]);
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr || (e as Error).message);
    if (/couldn't find remote ref|not found/i.test(msg)) return null;
    throw new Error(`Could not read the Workday relay: ${msg.split("\n").filter(Boolean).slice(-2).join(" ")}`);
  }
  const blob = execFileSync("git", ["show", `FETCH_HEAD:${FILE}`], { cwd: dir, maxBuffer: 200 * 1024 * 1024 });
  const r = JSON.parse(decryptBuffer(blob, o.key).toString("utf8")) as Relay;
  return r?.v === 1 ? r : null;
}
