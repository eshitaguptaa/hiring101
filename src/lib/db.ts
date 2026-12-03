import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

/**
 * One SQLite file shared by the web app and the worker (WAL mode allows
 * one writer + many readers across processes).
 */
export const DB_PATH = process.env.DATABASE_PATH || path.join(process.cwd(), "storage", "hiring101.db");

declare global {
  var __hiring101db: Database.Database | undefined;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ats TEXT NOT NULL,                 -- greenhouse | lever | ashby | smartrecruiters | workday | oraclehcm | amazon | microsoft
  slug TEXT NOT NULL,                -- board token / tenant key
  config TEXT NOT NULL DEFAULT '{}', -- adapter-specific JSON
  tier TEXT NOT NULL DEFAULT 'normal', -- normal | nonindia | disabled
  is_contact INTEGER NOT NULL DEFAULT 0,
  contact_name TEXT,
  muted INTEGER NOT NULL DEFAULT 0,
  baseline_done INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER,
  next_check_at INTEGER NOT NULL DEFAULT 0,
  last_ok_at INTEGER,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_fresher_post_at INTEGER,
  open_jobs INTEGER NOT NULL DEFAULT 0,
  india_jobs INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'seed', -- seed | discovered | manual
  created_at INTEGER NOT NULL,
  UNIQUE(ats, slug)
);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  ext_id TEXT NOT NULL,
  title TEXT NOT NULL,
  norm_title TEXT NOT NULL,
  locations TEXT NOT NULL DEFAULT '[]',
  is_india INTEGER NOT NULL DEFAULT 0,
  url TEXT NOT NULL,
  apply_url TEXT,
  team TEXT,
  description TEXT,
  posted_at INTEGER,
  detected_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  closed_at INTEGER,
  baseline INTEGER NOT NULL DEFAULT 0,      -- existed before we started watching (no alert)
  status TEXT NOT NULL DEFAULT 'new',       -- new | dismissed | pipeline
  dismiss_reason TEXT,
  rule_pass INTEGER NOT NULL DEFAULT 0,
  rule_reasons TEXT NOT NULL DEFAULT '[]',
  exp_min REAL,
  batch_years TEXT NOT NULL DEFAULT '[]',
  eligible TEXT NOT NULL DEFAULT 'unknown', -- yes | no | unknown
  dealbreakers TEXT NOT NULL DEFAULT '[]',
  is_newgrad INTEGER NOT NULL DEFAULT 0,
  is_ghost INTEGER NOT NULL DEFAULT 0,
  repost_count INTEGER NOT NULL DEFAULT 0,
  duplicate_of INTEGER,
  fit_score INTEGER,
  fit_reason TEXT,
  must_skills TEXT,
  nice_skills TEXT,
  ats_score INTEGER,
  ats_verdict TEXT,
  ats_missing TEXT,
  priority TEXT,                            -- red | yellow | white
  alert_msg_id INTEGER,
  alerted_at INTEGER,
  scored_at INTEGER,
  score_attempts INTEGER NOT NULL DEFAULT 0,
  UNIQUE(company_id, ext_id)
);
CREATE INDEX IF NOT EXISTS idx_jobs_detected ON jobs(detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_company_title ON jobs(company_id, norm_title);
CREATE INDEX IF NOT EXISTS idx_jobs_open ON jobs(company_id, closed_at);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER REFERENCES jobs(id),
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  url TEXT,
  stage TEXT NOT NULL DEFAULT 'saved',
  channel TEXT NOT NULL DEFAULT 'direct',   -- direct | referral | cold
  posted_at INTEGER,
  applied_at INTEGER,
  stage_updated_at INTEGER NOT NULL,
  next_step TEXT,
  next_date TEXT,                            -- YYYY-MM-DD
  notes TEXT,
  reminded_on TEXT,
  ghost_nudged INTEGER NOT NULL DEFAULT 0,
  oa_nudged INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resume (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  file_name TEXT NOT NULL,
  text TEXT NOT NULL,
  parse_report TEXT NOT NULL,
  uploaded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ats_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER,
  label TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,          -- surge | newgrad | source_down | info
  company_id INTEGER,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at DESC);

CREATE TABLE IF NOT EXISTS llm_usage (
  day TEXT NOT NULL,
  model TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, model)
);

CREATE TABLE IF NOT EXISTS discovery_candidates (
  name TEXT PRIMARY KEY,
  probed_at INTEGER,
  result TEXT
);
`;

export function getDb(): Database.Database {
  if (globalThis.__hiring101db) return globalThis.__hiring101db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = openDbFile(DB_PATH);
  globalThis.__hiring101db = db;
  return db;
}

/** Opens any Hiring101 database file and brings it to the current schema. */
export function openDbFile(file: string): Database.Database {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Adds columns introduced after a database was first created (safe to run every start). */
function migrate(db: Database.Database) {
  const want: Record<string, Record<string, string>> = {
    applications: { oa_nudged: "INTEGER NOT NULL DEFAULT 0", ghost_nudged: "INTEGER NOT NULL DEFAULT 0", reminded_on: "TEXT" },
    jobs: { score_attempts: "INTEGER NOT NULL DEFAULT 0", miss_count: "INTEGER NOT NULL DEFAULT 0", closed_notified_at: "INTEGER", closed_reason: "TEXT", status_at: "INTEGER",
      // What Gemini read as the experience requirement (with the exact words it relied on), and when the full posting was loaded.
      ai_exp_min: "REAL", ai_exp_quote: "TEXT", detail_at: "INTEGER",
      // When the liveness sweep last asked the board about this job (any answer), so unanswerable jobs rotate to the back.
      liveness_at: "INTEGER" },
    // Sync bookkeeping (see src/lib/sync.ts): lets the cloud radar and the dashboard on your PC merge their changes.
    companies: { user_at: "INTEGER", tier_user_at: "INTEGER" },
    settings: { updated_at: "INTEGER" },
  };
  Object.assign(want.applications, { uid: "TEXT", updated_at: "INTEGER" });
  for (const [table, cols] of Object.entries(want)) {
    const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
    for (const [col, def] of Object.entries(cols)) if (!have.has(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
  // Earlier versions guessed SmartRecruiters apply links from the job number; those pages only show an error.
  // Clearing them makes "Apply" open the job page instead (its own button works), until the details give the real link.
  const guessed = db.prepare("SELECT id, apply_url FROM jobs WHERE apply_url LIKE 'https://jobs.smartrecruiters.com/oneclick-ui/%'").all() as { id: number; apply_url: string }[];
  const clear = db.prepare("UPDATE jobs SET apply_url = NULL WHERE id = ?");
  for (const g of guessed) if (/\/publication\/\d+$/.test(g.apply_url)) clear.run(g.id);
  // Change stamps kept by the database itself, so every code path (web, worker, Telegram buttons) is covered.
  const NOW = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
  db.exec(`
    UPDATE applications SET uid = lower(hex(randomblob(8))) WHERE uid IS NULL;
    UPDATE applications SET updated_at = COALESCE(stage_updated_at, created_at) WHERE updated_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_app_uid ON applications(uid);
    CREATE TABLE IF NOT EXISTS sync_tombstones (tbl TEXT NOT NULL, uid TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (tbl, uid));
    CREATE TRIGGER IF NOT EXISTS trg_app_ins AFTER INSERT ON applications WHEN NEW.uid IS NULL OR NEW.updated_at IS NULL BEGIN
      UPDATE applications SET uid = COALESCE(NEW.uid, lower(hex(randomblob(8)))), updated_at = COALESCE(NEW.updated_at, ${NOW}) WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_app_upd AFTER UPDATE ON applications WHEN NEW.updated_at IS OLD.updated_at BEGIN
      UPDATE applications SET updated_at = ${NOW} WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_app_del AFTER DELETE ON applications WHEN OLD.uid IS NOT NULL BEGIN
      INSERT OR REPLACE INTO sync_tombstones(tbl, uid, at) VALUES ('applications', OLD.uid, ${NOW});
    END;
    CREATE TRIGGER IF NOT EXISTS trg_job_status AFTER UPDATE OF status, dismiss_reason ON jobs WHEN NEW.status_at IS OLD.status_at BEGIN
      UPDATE jobs SET status_at = ${NOW} WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_co_user AFTER UPDATE OF muted, is_contact, contact_name ON companies WHEN NEW.user_at IS OLD.user_at BEGIN
      UPDATE companies SET user_at = ${NOW} WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_set_ins AFTER INSERT ON settings WHEN NEW.updated_at IS NULL BEGIN
      UPDATE settings SET updated_at = ${NOW} WHERE key = NEW.key;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_set_upd AFTER UPDATE OF value ON settings WHEN NEW.updated_at IS OLD.updated_at BEGIN
      UPDATE settings SET updated_at = ${NOW} WHERE key = NEW.key;
    END;
  `);
}

/** Flushes and closes the database (needed before the file is encrypted and uploaded). */
export function closeDb() {
  const db = globalThis.__hiring101db;
  if (!db) return;
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
  globalThis.__hiring101db = undefined;
}

export const now = () => Date.now();

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
