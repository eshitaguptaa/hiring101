import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { openDbFile } from "../src/lib/db";
import { encryptBuffer, decryptBuffer, fetchRemote, pullToFile, pushFromFile, syncLive, mergeUserData, type SyncOptions } from "../src/lib/sync";

const KEY = "k".repeat(43);
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h101-sync-"));
  const remote = path.join(dir, "data.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  const opt = (who: string): SyncOptions => ({ repoUrl: remote, key: KEY, dir: path.join(dir, who, "repo") });
  return { dir, remote, opt, file: (who: string) => path.join(dir, who, "hiring101.db") };
}
const apps = (f: string) => { const d = openDbFile(f); const r = d.prepare("SELECT company, stage FROM applications ORDER BY company").all(); d.close(); return r; };
const addApp = (f: string, company: string, stage = "saved") => {
  const d = openDbFile(f);
  d.prepare("INSERT INTO applications(company, role, stage, stage_updated_at, created_at) VALUES(?,?,?,?,?)").run(company, "SDE", stage, Date.now(), Date.now());
  d.close();
};

describe("encryption", () => {
  it("round-trips and rejects a wrong key or tampering", () => {
    const enc = encryptBuffer(Buffer.from("hello hiring101"), KEY);
    expect(decryptBuffer(enc, KEY).toString()).toBe("hello hiring101");
    expect(() => decryptBuffer(enc, "w".repeat(43))).toThrow(/DATA_KEY is different/);
    enc[enc.length - 1] ^= 1;
    expect(() => decryptBuffer(enc, KEY)).toThrow();
    expect(() => encryptBuffer(Buffer.from("x"), "short")).toThrow(/DATA_KEY/);
  });
});

describe("sync between the radar and your PC", () => {
  it("a dashboard sync during a radar run is merged, not lost (upload retries after the conflict)", () => {
    const s = setup();
    // radar's first run
    const base0 = pullToFile(s.opt("radar"), s.file("radar"));
    addApp(s.file("radar"), "FromTelegramTap");
    pushFromFile(s.opt("radar"), s.file("radar"), base0);

    // next radar run starts (downloads) …
    const base1 = pullToFile(s.opt("radar"), s.file("radar"));
    addApp(s.file("radar"), "SecondTap");
    // … while you sync from your PC with your own edit
    const pc = openDbFile(s.file("pc"));
    syncLive(s.opt("pc"), pc);
    pc.prepare("INSERT INTO applications(company, role, stage, stage_updated_at, created_at) VALUES('FromPC','SDE','applied',?,?)").run(Date.now(), Date.now());
    pc.prepare("UPDATE applications SET stage = 'oa' WHERE company = 'FromTelegramTap'").run();
    syncLive(s.opt("pc"), pc);
    pc.close();
    // radar run finishes: its upload must notice the conflict, merge and retry
    pushFromFile(s.opt("radar"), s.file("radar"), base1);

    const final = fetchRemote(s.opt("check"));
    const f = path.join(s.dir, "final.db");
    fs.writeFileSync(f, final.db!);
    expect(apps(f)).toEqual([
      { company: "FromPC", stage: "applied" },
      { company: "FromTelegramTap", stage: "oa" },
      { company: "SecondTap", stage: "saved" },
    ]);
    expect(execFileSync("git", ["-C", s.remote, "rev-list", "--count", "main"], { encoding: "utf8" }).trim()).toBe("1");
  });

  it("a deletion on one side wins over the older copy on the other side", () => {
    const s = setup();
    addApp(s.file("a"), "Keep");
    addApp(s.file("a"), "Drop");
    const b = path.join(s.dir, "b.db");
    fs.copyFileSync(s.file("a"), b);
    const a = openDbFile(s.file("a"));
    a.prepare("DELETE FROM applications WHERE company = 'Drop'").run();
    a.close();
    const bdb = openDbFile(b);
    mergeUserData(bdb, s.file("a"));
    bdb.close();
    expect(apps(b)).toEqual([{ company: "Keep", stage: "saved" }]);
    // and merging the stale copy back does not resurrect it
    const adb = openDbFile(s.file("a"));
    mergeUserData(adb, b);
    adb.close();
    expect(apps(s.file("a"))).toEqual([{ company: "Keep", stage: "saved" }]);
  });

  it("settings, contacts and mutes: the newer change wins; radar health data is not overwritten", () => {
    const s = setup();
    const a = openDbFile(s.file("radar"));
    a.prepare("INSERT INTO companies(name, ats, slug, config, tier, is_contact, source, created_at, next_check_at) VALUES('Acme','greenhouse','acme','{}','normal',0,'seed',1,0)").run();
    a.close();
    const pcFile = s.file("pc");
    fs.mkdirSync(path.dirname(pcFile), { recursive: true });
    fs.copyFileSync(s.file("radar"), pcFile);
    const pc = openDbFile(pcFile);
    pc.prepare("UPDATE companies SET is_contact = 1, contact_name = 'Priya', muted = 1 WHERE slug = 'acme'").run();
    pc.prepare("INSERT INTO settings(key, value) VALUES('profile', '{\"cgpa\":8.4}')").run();
    pc.prepare("UPDATE companies SET open_jobs = 999 WHERE slug = 'acme'").run(); // stale radar data on the PC
    pc.close();
    const r = openDbFile(s.file("radar"));
    r.prepare("UPDATE companies SET open_jobs = 5 WHERE slug = 'acme'").run();
    mergeUserData(r, pcFile);
    const c = r.prepare("SELECT is_contact, contact_name, muted, open_jobs FROM companies WHERE slug='acme'").get();
    const p = r.prepare("SELECT value FROM settings WHERE key='profile'").get() as { value: string };
    r.close();
    expect(c).toEqual({ is_contact: 1, contact_name: "Priya", muted: 1, open_jobs: 5 });
    expect(JSON.parse(p.value)).toEqual({ cgpa: 8.4 });
  });
});
