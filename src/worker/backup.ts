import fs from "node:fs";
import path from "node:path";
import { getDb } from "@/lib/db";
import { log } from "./log";

const KEEP = 7;

/** One consistent snapshot of the whole database per day (jobs, closed history, pipeline, settings); the newest 7 are kept. */
export function runBackup(now = new Date()): string | null {
  const db = getDb();
  const dbFile = (db.prepare("PRAGMA database_list").all() as { name: string; file: string }[]).find((d) => d.name === "main")?.file;
  if (!dbFile) return null;
  const dir = path.join(path.dirname(dbFile), "backups");
  fs.mkdirSync(dir, { recursive: true });
  const day = now.toISOString().slice(0, 10);
  const target = path.join(dir, `hiring101-${day}.db`);
  if (fs.existsSync(target)) return null; // today's is done
  const tmp = `${target}.tmp`;
  fs.rmSync(tmp, { force: true });
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  fs.renameSync(tmp, target);
  const files = fs.readdirSync(dir).filter((f) => /^hiring101-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const old of files.slice(0, Math.max(0, files.length - KEEP))) fs.rmSync(path.join(dir, old), { force: true });
  log(`💾 database backup saved: ${path.basename(target)}`);
  return target;
}
