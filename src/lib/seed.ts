import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db";

type SeedSource = { name: string; ats: string; slug: string; config?: Record<string, unknown> };
type SeedFile = { contacts: SeedSource[]; sources: SeedSource[]; probe: string[]; retired?: { ats: string; slug: string; reason: string }[] };

export function loadSeedFile(): SeedFile {
  const p = path.join(process.cwd(), "data", "seed", "companies.json");
  return JSON.parse(fs.readFileSync(p, "utf8")) as SeedFile;
}

export function addCompany(s: SeedSource, opts: { isContact?: boolean; source?: string } = {}): number | null {
  const db = getDb();
  const unsupported = s.ats === "unsupported";
  const info = db.prepare(`INSERT OR IGNORE INTO companies(name, ats, slug, config, tier, is_contact, source, created_at, next_check_at, last_error)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
    .run(s.name, s.ats, s.slug, JSON.stringify(s.config || {}), unsupported ? "disabled" : "normal", opts.isContact ? 1 : 0, opts.source || "seed", Date.now(),
      unsupported ? String(s.config?.note || "No supported public job feed") : null);
  if (info.changes) return Number(info.lastInsertRowid);
  if (opts.isContact) db.prepare("UPDATE companies SET is_contact = 1 WHERE ats = ? AND slug = ?").run(s.ats, s.slug);
  return null;
}

/** Idempotent: safe to run on every start. */
export function seedFromFile() {
  const seed = loadSeedFile();
  const db = getDb();
  const tx = db.transaction(() => {
    for (const s of seed.contacts) addCompany(s, { isContact: true });
    for (const s of seed.sources) addCompany(s);
    const ins = db.prepare("INSERT OR IGNORE INTO discovery_candidates(name) VALUES(?)");
    for (const n of seed.probe) ins.run(n.trim());
    // Boards that earlier versions of the list had wrong are switched off in existing databases too.
    for (const r of seed.retired || []) {
      db.prepare("UPDATE companies SET tier = 'disabled', last_error = ? WHERE ats = ? AND slug = ? AND source = 'seed' AND tier != 'disabled'").run(r.reason, r.ats, r.slug);
    }
  });
  tx();
}

export function slugVariants(nameSpec: string): string[] {
  const [name, hint] = nameSpec.split("|").map((x) => x.trim());
  const base = name.toLowerCase().replace(/&/g, "and").replace(/['’.]/g, "");
  const words = base.split(/[^a-z0-9]+/).filter(Boolean);
  const stripped = words.filter((w) => !["inc", "ltd", "limited", "pvt", "private", "technologies", "technology", "labs", "india", "the", "co"].includes(w));
  const out = [hint, words.join(""), words.join("-"), stripped.join(""), stripped.join("-"), `${stripped.join("")}india`, `${stripped.join("")}hq`]
    .filter((x): x is string => !!x && x.length > 1);
  return [...new Set(out)];
}
