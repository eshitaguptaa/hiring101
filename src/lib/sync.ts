/**
 * Keeps Hiring101's data in a PRIVATE GitHub repository, encrypted, so the radar can run on GitHub Actions
 * (no server of your own) and the dashboard can run on your PC whenever you want.
 *
 *   • The whole database is gzipped and encrypted with AES-256-GCM using DATA_KEY. Without the key the file is noise.
 *   • The data repository always holds ONE commit (each upload replaces the previous one), so it never grows.
 *   • Uploads use --force-with-lease: if someone else uploaded in between, we merge their changes and try again.
 *   • Merging: the radar owns jobs/companies/alerts; what YOU edit (pipeline, dismissals, settings, contacts,
 *     mutes, resume, added companies) is merged row by row — the newer change wins, deletions are remembered.
 */
import crypto from "node:crypto";
import zlib from "node:zlib";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type Database from "better-sqlite3";
import { openDbFile } from "./db";

const MAGIC = Buffer.from("H101S1");
const STATE_FILE = "state.enc";
const KEEP_BACKUPS = 7;
const MAX_BYTES = 90 * 1024 * 1024; // GitHub refuses files over 100 MB
export const USER_SETTING_KEYS = ["profile", "alerts", "resume_skills"];

// ───────────────────────── encryption ─────────────────────────

function deriveKey(secret: string, salt: Buffer): Buffer {
  if (!secret || secret.length < 16) throw new Error("DATA_KEY is missing or too short (use the long random key from the setup guide).");
  return crypto.scryptSync(secret, salt, 32);
}

export function encryptBuffer(plain: Buffer, secret: string): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", deriveKey(secret, salt), iv);
  const body = Buffer.concat([c.update(zlib.gzipSync(plain, { level: 9 })), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

export function decryptBuffer(enc: Buffer, secret: string): Buffer {
  if (!enc.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Not a Hiring101 data file.");
  let o = MAGIC.length;
  const salt = enc.subarray(o, (o += 16));
  const iv = enc.subarray(o, (o += 12));
  const tag = enc.subarray(o, (o += 16));
  const d = crypto.createDecipheriv("aes-256-gcm", deriveKey(secret, salt), iv);
  d.setAuthTag(tag);
  try {
    return zlib.gunzipSync(Buffer.concat([d.update(enc.subarray(o)), d.final()]));
  } catch {
    throw new Error("Could not decrypt the data — DATA_KEY is different from the one used to save it.");
  }
}

/** A compact, consistent copy of a database file (no WAL side files). */
function snapshot(db: Database.Database): Buffer {
  const tmp = path.join(os.tmpdir(), `h101-snap-${process.pid}-${Date.now()}.db`);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const buf = fs.readFileSync(tmp);
  fs.rmSync(tmp, { force: true });
  return buf;
}

// ───────────────────────── merging ─────────────────────────

const cols = (db: Database.Database, schema: string, table: string) =>
  (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const common = (db: Database.Database, table: string) => {
  const s = new Set(cols(db, "src", table));
  return cols(db, "main", table).filter((c) => s.has(c));
};

/**
 * Brings the user-made changes found in database `srcFile` into `db` (the newer change wins, deletions win
 * over older edits). Radar-owned data in `db` (jobs, alerts, company health) is left untouched.
 */
export function mergeUserData(db: Database.Database, srcFile: string) {
  openDbFile(srcFile).close(); // make sure the other file has the current schema
  db.prepare("ATTACH DATABASE ? AS src").run(srcFile);
  try {
    db.transaction(() => {
      // Deletions
      db.exec(`INSERT INTO main.sync_tombstones(tbl, uid, at) SELECT tbl, uid, at FROM src.sync_tombstones WHERE 1
               ON CONFLICT(tbl, uid) DO UPDATE SET at = MAX(at, excluded.at)`);

      // Applications (Pipeline)
      const ac = common(db, "applications").filter((c) => c !== "id");
      const srcApps = db.prepare(`SELECT id, ${ac.join(",")} FROM src.applications`).all() as Record<string, unknown>[];
      const byUid = db.prepare("SELECT id, updated_at FROM main.applications WHERE uid = ?");
      const tomb = db.prepare("SELECT at FROM main.sync_tombstones WHERE tbl = 'applications' AND uid = ?");
      const idFree = db.prepare("SELECT 1 FROM main.applications WHERE id = ?");
      const jobExists = db.prepare("SELECT 1 FROM main.jobs WHERE id = ?");
      const upd = db.prepare(`UPDATE main.applications SET ${ac.map((c) => `${c} = @${c}`).join(", ")} WHERE uid = @uid`);
      const insWithId = db.prepare(`INSERT INTO main.applications(id, ${ac.join(",")}) VALUES (@id, ${ac.map((c) => "@" + c).join(",")})`);
      const insNoId = db.prepare(`INSERT INTO main.applications(${ac.join(",")}) VALUES (${ac.map((c) => "@" + c).join(",")})`);
      for (const r of srcApps) {
        const t = tomb.get(r.uid) as { at: number } | undefined;
        if (t && t.at >= Number(r.updated_at)) continue;
        if (r.job_id != null && !jobExists.get(r.job_id)) r.job_id = null;
        const d = byUid.get(r.uid) as { id: number; updated_at: number } | undefined;
        if (d) { if (Number(r.updated_at) > Number(d.updated_at)) upd.run(r); }
        else if (!idFree.get(r.id)) insWithId.run(r);
        else insNoId.run(r);
      }
      db.exec(`DELETE FROM main.applications WHERE uid IN (SELECT t.uid FROM main.sync_tombstones t WHERE t.tbl = 'applications'
               AND t.at >= COALESCE(main.applications.updated_at, 0))`);

      // Dismiss / restore / "in pipeline" on jobs
      db.exec(`UPDATE main.jobs SET status = s.status, dismiss_reason = s.dismiss_reason, status_at = s.status_at
               FROM src.jobs s WHERE s.id = main.jobs.id AND s.ext_id = main.jobs.ext_id AND COALESCE(s.status_at, 0) > COALESCE(main.jobs.status_at, 0)`);

      // Companies you added, and your contact / mute / on-off choices
      const cc = common(db, "companies").filter((c) => c !== "id");
      db.exec(`INSERT INTO main.companies(${cc.join(",")}) SELECT ${cc.map((c) => "s." + c).join(",")} FROM src.companies s
               WHERE NOT EXISTS (SELECT 1 FROM main.companies m WHERE m.ats = s.ats AND m.slug = s.slug)`);
      db.exec(`UPDATE main.companies SET muted = s.muted, is_contact = s.is_contact, contact_name = s.contact_name, user_at = s.user_at
               FROM src.companies s WHERE s.ats = main.companies.ats AND s.slug = main.companies.slug AND COALESCE(s.user_at, 0) > COALESCE(main.companies.user_at, 0)`);
      db.exec(`UPDATE main.companies SET tier = s.tier, tier_user_at = s.tier_user_at, next_check_at = 0
               FROM src.companies s WHERE s.ats = main.companies.ats AND s.slug = main.companies.slug AND COALESCE(s.tier_user_at, 0) > COALESCE(main.companies.tier_user_at, 0)`);
      db.exec(`INSERT OR IGNORE INTO main.discovery_candidates(name) SELECT name FROM src.discovery_candidates`);

      // Your settings
      const keys = USER_SETTING_KEYS.map((k) => `'${k}'`).join(",");
      db.exec(`INSERT INTO main.settings(key, value, updated_at) SELECT s.key, s.value, s.updated_at FROM src.settings s
               WHERE s.key IN (${keys}) AND COALESCE(s.updated_at, 0) > COALESCE((SELECT m.updated_at FROM main.settings m WHERE m.key = s.key), -1)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);

      // Resume and ATS checks
      db.exec(`DELETE FROM main.resume WHERE (SELECT MAX(uploaded_at) FROM src.resume) > COALESCE((SELECT MAX(uploaded_at) FROM main.resume), 0)`);
      const rc = common(db, "resume").join(",");
      db.exec(`INSERT OR IGNORE INTO main.resume(${rc}) SELECT ${rc} FROM src.resume`);
      const ak = common(db, "ats_checks").filter((c) => c !== "id");
      db.exec(`INSERT INTO main.ats_checks(${ak.join(",")}) SELECT ${ak.map((c) => "s." + c).join(",")} FROM src.ats_checks s
               WHERE NOT EXISTS (SELECT 1 FROM main.ats_checks m WHERE m.created_at = s.created_at AND m.label = s.label)`);
    })();
  } finally {
    db.exec("DETACH DATABASE src");
  }
}

/** Makes `db` an exact copy of `srcFile` in place (used by the dashboard while the web app has the file open). */
export function replaceAll(db: Database.Database, srcFile: string) {
  openDbFile(srcFile).close();
  db.pragma("foreign_keys = OFF");
  db.prepare("ATTACH DATABASE ? AS src").run(srcFile);
  try {
    const tables = (db.prepare("SELECT name FROM src.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
      .map((t) => t.name).filter((t) => t !== "sync_tombstones");
    db.transaction(() => {
      for (const t of tables) {
        const c = common(db, t);
        if (!c.length) continue;
        db.exec(`DELETE FROM main.${t}`);
        db.exec(`INSERT INTO main.${t}(${c.join(",")}) SELECT ${c.join(",")} FROM src.${t}`);
      }
      db.exec("DELETE FROM main.sync_tombstones; INSERT INTO main.sync_tombstones SELECT tbl, uid, at FROM src.sync_tombstones;");
    })();
  } finally {
    db.exec("DETACH DATABASE src");
    db.pragma("foreign_keys = ON");
  }
}

// ───────────────────────── the private data repository ─────────────────────────

export type SyncOptions = { repoUrl: string; dir: string; key: string; quiet?: boolean };

export function syncOptionsFromEnv(): SyncOptions {
  const repoUrl = process.env.DATA_REPO_URL || "";
  if (!repoUrl) throw new Error("DATA_REPO_URL is not set (the address of your private hiring101-data repository).");
  return { repoUrl, key: process.env.DATA_KEY || "", dir: process.env.DATA_REPO_DIR || path.join(process.cwd(), "storage", "data-repo") };
}

function git(o: SyncOptions, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Hiring101", "-c", "user.email=hiring101@users.noreply.github.com", "-c", "init.defaultBranch=main", ...args],
    { cwd: o.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Downloads the latest data. Returns its commit id (null if the repository is still empty) and the decrypted database bytes. */
export function fetchRemote(o: SyncOptions): { sha: string | null; db: Buffer | null } {
  fs.mkdirSync(o.dir, { recursive: true });
  if (!fs.existsSync(path.join(o.dir, ".git"))) { git(o, ["init", "-q"]); git(o, ["remote", "add", "origin", o.repoUrl]); }
  else git(o, ["remote", "set-url", "origin", o.repoUrl]);
  try {
    git(o, ["fetch", "-q", "--depth", "1", "origin", "main"]);
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr || (e as Error).message);
    if (/couldn't find remote ref|does not have any commits|not found.*main/i.test(msg)) return { sha: null, db: null };
    throw new Error(`Could not reach the data repository: ${msg.split("\n").filter(Boolean).slice(-2).join(" ")}`);
  }
  const sha = git(o, ["rev-parse", "FETCH_HEAD"]);
  git(o, ["checkout", "-q", "--detach", "-f", sha]);
  git(o, ["clean", "-q", "-fdx"]);
  const f = path.join(o.dir, STATE_FILE);
  return { sha, db: fs.existsSync(f) ? decryptBuffer(fs.readFileSync(f), o.key) : null };
}

/** Uploads a database snapshot as the single commit of the data repository. Throws "lease" if it changed since `base`. */
function uploadSnapshot(o: SyncOptions, dbBytes: Buffer, base: string | null) {
  const enc = encryptBuffer(dbBytes, o.key);
  if (enc.length > MAX_BYTES) throw new Error(`Encrypted database is ${(enc.length / 1048576).toFixed(0)} MB — over GitHub's limit. Prune old data first.`);
  fs.writeFileSync(path.join(o.dir, STATE_FILE), enc);
  fs.writeFileSync(path.join(o.dir, "README.md"), "Encrypted Hiring101 data. Do not edit by hand — it is replaced on every radar run.\n");
  const bdir = path.join(o.dir, "backups");
  fs.mkdirSync(bdir, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  if (!fs.existsSync(path.join(bdir, `${today}.enc`))) fs.writeFileSync(path.join(bdir, `${today}.enc`), enc);
  const old = fs.readdirSync(bdir).filter((f) => /^\d{4}-\d{2}-\d{2}\.enc$/.test(f)).sort();
  for (const f of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) fs.rmSync(path.join(bdir, f));

  try { git(o, ["branch", "-q", "-D", "snapshot"]); } catch { /* first time */ }
  git(o, ["checkout", "-q", "--orphan", "snapshot"]);
  git(o, ["add", "-A"]);
  git(o, ["commit", "-q", "-m", `Hiring101 data ${new Date().toISOString()}`]);
  try {
    git(o, ["push", "-q", `--force-with-lease=main:${base ?? ""}`, "origin", "HEAD:refs/heads/main"]);
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr || (e as Error).message);
    if (/stale info|rejected|fetch first|non-fast-forward/i.test(msg)) throw new Error("lease");
    throw new Error(`Upload to the data repository failed: ${msg.split("\n").filter(Boolean).slice(-2).join(" ")}`);
  }
}

const tmpFile = (tag: string) => path.join(os.tmpdir(), `h101-${tag}-${process.pid}-${crypto.randomBytes(4).toString("hex")}.db`);

/** Radar start: replace the local database with the latest saved one. Returns the commit id to upload against. */
export function pullToFile(o: SyncOptions, dbFile: string): string | null {
  const { sha, db } = fetchRemote(o);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
  if (db) fs.writeFileSync(dbFile, db);
  return sha;
}

/**
 * Radar end: upload the local database. If the dashboard uploaded in the meantime, its edits are merged in first.
 * The database file must be closed.
 */
export function pushFromFile(o: SyncOptions, dbFile: string, base: string | null) {
  for (let attempt = 1; ; attempt++) {
    const db = openDbFile(dbFile);
    let bytes: Buffer;
    try { bytes = snapshot(db); } finally { db.close(); }
    try { uploadSnapshot(o, bytes, base); return; } catch (e) {
      if ((e as Error).message !== "lease" || attempt >= 4) throw e;
    }
    const remote = fetchRemote(o);
    base = remote.sha;
    if (remote.db) {
      const tmp = tmpFile("remote");
      fs.writeFileSync(tmp, remote.db);
      const local = openDbFile(dbFile);
      try { mergeUserData(local, tmp); } finally { local.close(); fs.rmSync(tmp, { force: true }); }
    }
  }
}

/**
 * Dashboard sync, both directions, on the live database the web app is using:
 * your edits go up (merged into the radar's latest data), and the radar's latest data comes down.
 */
export function syncLive(o: SyncOptions, live: Database.Database): { uploaded: boolean; remoteWasEmpty: boolean } {
  for (let attempt = 1; ; attempt++) {
    const remote = fetchRemote(o);
    const tmp = tmpFile("merge");
    try {
      if (remote.db) {
        fs.writeFileSync(tmp, remote.db);
        const r = openDbFile(tmp);
        try { r.pragma("journal_mode = DELETE"); } finally { r.close(); }
        const merged = openDbFile(tmp);
        const liveFile = tmpFile("live");
        fs.writeFileSync(liveFile, snapshot(live));
        try { mergeUserData(merged, liveFile); } finally { fs.rmSync(liveFile, { force: true }); }
        const bytes = snapshot(merged);
        merged.close();
        try { uploadSnapshot(o, bytes, remote.sha); } catch (e) {
          if ((e as Error).message === "lease" && attempt < 4) continue;
          throw e;
        }
        replaceAll(live, tmp);
        return { uploaded: true, remoteWasEmpty: false };
      }
      // Nothing saved yet (the radar has never run): upload what is on this PC.
      try { uploadSnapshot(o, snapshot(live), null); } catch (e) {
        if ((e as Error).message === "lease" && attempt < 4) continue;
        throw e;
      }
      return { uploaded: true, remoteWasEmpty: true };
    } finally {
      for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true });
    }
  }
}
