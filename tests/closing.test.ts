import { describe, expect, it, vi, beforeEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { mockFetch, tg, type Call } from "./helpers";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `h101-closing-${Date.now()}.db`);
process.env.TELEGRAM_BOT_TOKEN = "123:test";
process.env.TELEGRAM_CHAT_ID = "999";

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

async function setup() {
  const { getDb } = await import("../src/lib/db");
  const seed = await import("../src/lib/seed");
  return { db: getDb(), ...seed };
}

let ghJobs: Record<string, unknown>[] = [];
const gh = (id: number) => ({ id, title: "Graduate Engineer Trainee", absolute_url: `https://boards.greenhouse.io/zed/jobs/${id}`, first_published: iso(60_000),
  location: { name: "Pune, India" }, content: "&lt;p&gt;Freshers, 2027 batch.&lt;/p&gt;" });
// the title differs per id so jobs are not merged as duplicates
const ghJob = (id: number) => ({ ...gh(id), title: `Graduate Engineer Trainee ${id}` });

describe("closing a job when its posting is taken down", () => {
  beforeEach(() => {
    mockFetch([[/boards-api\.greenhouse\.io/, () => ({ body: { jobs: ghJobs } })]]);
  });

  it("an empty response never closes anything, and a job that returns is reopened", async () => {
    const { db, addCompany } = await setup();
    const { checkCompany } = await import("../src/lib/radar");
    addCompany({ name: "Zed", ats: "greenhouse", slug: "zed" }, { isContact: true });
    const row = () => db.prepare("SELECT * FROM companies WHERE slug = 'zed'").get() as never;

    ghJobs = [ghJob(1), ghJob(2)];
    await checkCompany(row()); // baseline

    ghJobs = []; // API glitch: empty list
    for (let i = 0; i < 3; i++) await checkCompany(row());
    expect((db.prepare("SELECT COUNT(*) n FROM jobs WHERE closed_at IS NOT NULL").get() as { n: number }).n).toBe(0);

    ghJobs = [ghJob(1)]; // job 2 really goes away: closed only on the 2nd consecutive miss
    const a = await checkCompany(row());
    expect(a.closed).toEqual([]);
    const b = await checkCompany(row());
    expect(b.closed).toHaveLength(1);

    ghJobs = [ghJob(1), ghJob(2)]; // it comes back
    const c = await checkCompany(row());
    expect(c.reopened).toHaveLength(1);
    expect((db.prepare("SELECT COUNT(*) n FROM jobs WHERE closed_at IS NOT NULL").get() as { n: number }).n).toBe(0);
  });

  it("closed jobs leave the feed and the Apply-Now lane", async () => {
    const { db } = await setup();
    const { listFeed, applyNowLane } = await import("../src/lib/jobs");
    const { closeJob } = await import("../src/lib/radar");
    const open = listFeed({ view: "all" }).filter((j) => j.company === "Zed");
    expect(open.length).toBeGreaterThan(0);
    expect(applyNowLane(24 * 365, 0).some((j) => j.company === "Zed")).toBe(true); // visible while open
    for (const j of open) closeJob(j.id);
    expect(listFeed({ view: "all" }).filter((j) => j.company === "Zed")).toHaveLength(0);
    expect(applyNowLane(24 * 365, 0).filter((j) => j.company === "Zed")).toHaveLength(0);
    void db;
  });
});

describe("closed job history is kept", () => {
  it("closed jobs stay in the database, with a reason, and are listed in the Closed view with no time limit", async () => {
    const { db } = await setup();
    const { listFeed } = await import("../src/lib/jobs");
    const { closeJob } = await import("../src/lib/radar");
    const c = db.prepare("SELECT id FROM companies WHERE slug = 'zed'").get() as { id: number };
    const old = Date.now() - 400 * 86400_000; // over a year ago
    const info = db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, url, locations, is_india, rule_pass, detected_at, last_seen_at, baseline, status)
        VALUES(?,?,?,?,?,?,1,1,?,?,0,'new')`).run(c.id, "hist1", "Old Closed Role", "old closed role", "https://x", '["Pune, India"]', old, old);
    const id = Number(info.lastInsertRowid);
    closeJob(id, old + 5 * 86400_000);
    const row = db.prepare("SELECT closed_at, closed_reason FROM jobs WHERE id = ?").get(id) as { closed_at: number; closed_reason: string };
    expect(row.closed_reason).toMatch(/Removed/);
    const hist = listFeed({ view: "closed" });
    expect(hist.map((j) => j.id)).toContain(id);
    expect(hist.every((j) => j.closed_at != null)).toBe(true);
    expect(listFeed({ view: "matches" }).map((j) => j.id)).not.toContain(id);
    // newest closure first
    const times = hist.map((j) => j.closed_at!);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    // a job that reopens loses its closed state
    db.prepare("UPDATE jobs SET closed_at = NULL, closed_reason = NULL WHERE id = ?").run(id);
    expect(listFeed({ view: "closed" }).map((j) => j.id)).not.toContain(id);
  });
});

describe("liveness sweep for boards that only list the newest jobs", () => {
  const DAY = 86400_000;
  async function seedJob(company: { name: string; ats: string; slug: string; config?: Record<string, unknown> }, extId: string) {
    const { db, addCompany } = await setup();
    addCompany(company as never, { isContact: true });
    const c = db.prepare("SELECT id FROM companies WHERE slug = ? AND ats = ?").get(company.slug, company.ats) as { id: number };
    const info = db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, url, locations, is_india, rule_pass, detected_at, last_seen_at, baseline)
        VALUES(?,?,?,?,?,?,1,1,?,?,1)`).run(c.id, extId, "Software Engineer", "software engineer", "https://x", '["Bengaluru, India"]', Date.now() - 2 * DAY, Date.now() - 2 * DAY);
    return { db, id: Number(info.lastInsertRowid) };
  }
  const isClosed = (db: ReturnType<typeof import("../src/lib/db").getDb>, id: number) =>
    (db.prepare("SELECT closed_at FROM jobs WHERE id = ?").get(id) as { closed_at: number | null }).closed_at != null;

  it("Workday: 404 closes, 200 keeps open and refreshes last_seen, 500 changes nothing", async () => {
    const wd = { name: "WdCo", ats: "workday", slug: "wdco", config: { host: "wd.example.com", tenant: "t", site: "S" } };
    const gone = await seedJob(wd, "/job/IN/Gone_R1");
    const live = await seedJob(wd, "/job/IN/Live_R2");
    const flaky = await seedJob(wd, "/job/IN/Flaky_R3");
    const unposted = await seedJob(wd, "/job/IN/Unposted_R4");
    mockFetch([
      [/Gone_R1/, () => ({ status: 404, body: { errorCode: "S21", httpStatus: 404 } })],
      [/Live_R2/, () => ({ body: { jobPostingInfo: { title: "x", canApply: true, posted: true } } })],
      [/Unposted_R4/, () => ({ body: { jobPostingInfo: { title: "x", canApply: false, posted: false } } })],
      [/Flaky_R3/, () => ({ status: 500, body: {} })],
    ]);
    const { livenessSweep } = await import("../src/lib/radar");
    const r = await livenessSweep();
    expect(r.closed).toContain(gone.id);
    expect(isClosed(gone.db, gone.id)).toBe(true);
    expect(isClosed(live.db, live.id)).toBe(false);
    expect(isClosed(flaky.db, flaky.id)).toBe(false);
    expect(isClosed(unposted.db, unposted.id)).toBe(true); // Workday sometimes keeps the page but flips canApply/posted off
    const seen = live.db.prepare("SELECT last_seen_at FROM jobs WHERE id = ?").get(live.id) as { last_seen_at: number };
    expect(Date.now() - seen.last_seen_at).toBeLessThan(60_000);
  });

  it("Oracle: empty items closes; non-empty keeps open", async () => {
    const ora = { name: "OraCo", ats: "oraclehcm", slug: "oraco", config: { host: "ora.example.com", siteNumber: "CX_1" } };
    const gone = await seedJob(ora, "111");
    const live = await seedJob(ora, "222");
    mockFetch([[/Id%3D%22111%22|Id="111"|%22111%22/, () => ({ body: { items: [] } })], [/.*/, () => ({ body: { items: [{ Id: "222" }] } })]]);
    const { livenessSweep } = await import("../src/lib/radar");
    await livenessSweep();
    expect(isClosed(gone.db, gone.id)).toBe(true);
    expect(isClosed(live.db, live.id)).toBe(false);
  });

  it("Amazon: zero hits closes; the job returned by id keeps it open; unclear answers change nothing", async () => {
    const amz = { name: "AmzCo", ats: "amazon", slug: "amzco" };
    const gone = await seedJob(amz, "999001");
    const live = await seedJob(amz, "999002");
    const odd = await seedJob(amz, "999003");
    mockFetch([
      [/base_query=999001/, () => ({ body: { hits: 0, jobs: [] } })],
      [/base_query=999002/, () => ({ body: { hits: 1, jobs: [{ id_icims: "999002" }] } })],
      [/base_query=999003/, () => ({ body: { hits: 3, jobs: [{ id_icims: "other" }] } })],
    ]);
    const { livenessSweep } = await import("../src/lib/radar");
    await livenessSweep();
    expect(isClosed(gone.db, gone.id)).toBe(true);
    expect(isClosed(live.db, live.id)).toBe(false);
    expect(isClosed(odd.db, odd.id)).toBe(false);
  });

  it("Microsoft: 'Position not found' closes; a network failure never closes", async () => {
    const ms = { name: "MsCo", ats: "microsoft", slug: "msco" };
    const gone = await seedJob(ms, "700001");
    const net = await seedJob(ms, "700002");
    mockFetch([
      [/position_id=700001/, () => ({ status: 404, body: { status: 404, error: { message: "Position not found" } } })],
      [/position_id=700002/, () => ({ status: 503, body: {} })],
    ]);
    const { livenessSweep } = await import("../src/lib/radar");
    await livenessSweep();
    expect(isClosed(gone.db, gone.id)).toBe(true);
    expect(isClosed(net.db, net.id)).toBe(false);
  });

  it("jobs the list still shows (seen recently) are not even asked", async () => {
    const wd = { name: "WdFresh", ats: "workday", slug: "wdfresh", config: { host: "wd2.example.com", tenant: "t", site: "S" } };
    const { db, id } = await seedJob(wd, "/job/IN/Fresh_R9");
    db.prepare("UPDATE jobs SET last_seen_at = ? WHERE id = ?").run(Date.now(), id);
    const calls = mockFetch([[/.*/, () => ({ status: 404, body: {} })]]);
    const { livenessSweep } = await import("../src/lib/radar");
    await livenessSweep();
    expect(calls.filter((c) => /Fresh_R9/.test(c.url))).toHaveLength(0);
    expect(isClosed(db, id)).toBe(false);
  });
});

describe("Telegram alert of a closed job", () => {
  it("is edited to say closed and loses its buttons; a reopened job gets its alert back", async () => {
    const { db, addCompany } = await setup();
    addCompany({ name: "TgCo", ats: "greenhouse", slug: "tgco" }, { isContact: true });
    const c = db.prepare("SELECT id FROM companies WHERE slug = 'tgco'").get() as { id: number };
    const info = db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, url, apply_url, locations, is_india, rule_pass, detected_at, last_seen_at, baseline, priority, alerted_at, alert_msg_id, closed_at)
        VALUES(?,?,?,?,?,?,?,1,1,?,?,0,'red',?,?,?)`).run(c.id, "t1", "Graduate Engineer Trainee", "graduate engineer trainee", "https://x.example/job", "https://x.example/apply", '["Pune, India"]',
      Date.now(), Date.now(), Date.now(), 77, Date.now());
    const id = Number(info.lastInsertRowid);
    const calls: Call[] = mockFetch([[/editMessageText/, () => tg(true)]]);
    const { announceClosed, announceReopened } = await import("../src/worker/closed");

    await announceClosed([id]);
    const edit = calls.find((x) => /editMessageText/.test(x.url))!;
    const body = edit.body as { message_id: number; text: string; reply_markup?: { inline_keyboard: unknown[] } };
    expect(body.message_id).toBe(77);
    expect(body.text).toContain("Posting closed");
    expect(body.text).toContain("Graduate Engineer Trainee");
    expect(body.reply_markup?.inline_keyboard).toEqual([]);

    await announceClosed([id]); // never edits twice
    expect(calls.filter((x) => /editMessageText/.test(x.url))).toHaveLength(1);

    db.prepare("UPDATE jobs SET closed_at = NULL WHERE id = ?").run(id);
    await announceReopened([id]);
    const restore = calls.filter((x) => /editMessageText/.test(x.url))[1].body as { text: string; reply_markup?: { inline_keyboard: unknown[][] } };
    expect(restore.text).not.toContain("Posting closed");
    expect(restore.reply_markup!.inline_keyboard.length).toBeGreaterThan(0);
  });
});

describe("Pipeline shows closed postings", () => {
  it("applications carry job_closed_at from the linked job", async () => {
    const { db } = await setup();
    const { listApplications, createApplication } = await import("../src/lib/pipeline");
    const j = db.prepare("SELECT id FROM jobs WHERE ext_id = 't1'").get() as { id: number };
    createApplication({ company: "TgCo", role: "Graduate Engineer Trainee", job_id: j.id, stage: "saved" });
    db.prepare("UPDATE jobs SET closed_at = ? WHERE id = ?").run(Date.now(), j.id);
    const app = listApplications().find((a) => a.job_id === j.id)!;
    expect(app.job_closed_at).not.toBeNull();
  });
});

void vi;

describe("gap fixes", () => {
  const DAY = 86400_000;
  async function seedWd(slug: string, ids: string[], opts: { fresh?: string } = {}) {
    const { db, addCompany } = await setup();
    addCompany({ name: slug, ats: "workday", slug, config: { host: `${slug}.example.com`, tenant: "t", site: "S" } } as never, { isContact: true });
    const c = db.prepare("SELECT id FROM companies WHERE slug = ?").get(slug) as { id: number };
    const ins = db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, url, locations, is_india, rule_pass, detected_at, last_seen_at, baseline) VALUES(?,?,?,?,?,?,1,1,?,?,1)`);
    for (const id of ids) ins.run(c.id, id, `Role ${id}`, `role ${id}`, "https://x", '["Pune, India"]', Date.now() - 2 * DAY, Date.now() - 2 * DAY);
    if (opts.fresh) ins.run(c.id, opts.fresh, "Fresh role", "fresh role", "https://x", '["Pune, India"]', Date.now(), Date.now());
    return { db, id: c.id };
  }
  const closedCount = (db: ReturnType<typeof import("../src/lib/db").getDb>, cid: number) =>
    (db.prepare("SELECT COUNT(*) n FROM jobs WHERE company_id = ? AND closed_at IS NOT NULL").get(cid) as { n: number }).n;

  it("safety brake: when the board fails its own control check, a wave of 'closed' answers closes nothing", async () => {
    const { db, id } = await seedWd("brakeco", ["/j/1", "/j/2", "/j/3", "/j/4", "/j/5", "/j/6"], { fresh: "/j/fresh" });
    mockFetch([[/.*/, () => ({ status: 404, body: {} })]]); // everything 404s, including the control job
    const { livenessSweep } = await import("../src/lib/radar");
    const r = await livenessSweep();
    expect(r.closed).toEqual([]);
    expect(closedCount(db, id)).toBe(0);
    const ev = db.prepare("SELECT message FROM events WHERE company_id = ? AND type = 'source_down'").get(id) as { message: string } | undefined;
    expect(ev?.message).toMatch(/not closing them/);
  });

  it("safety brake: a genuine mass closure goes through when the control job answers normally", async () => {
    const { db, id } = await seedWd("massco", ["/m/1", "/m/2", "/m/3", "/m/4", "/m/5", "/m/6"], { fresh: "/m/fresh" });
    mockFetch([[/m\/fresh/, () => ({ body: { jobPostingInfo: { canApply: true, posted: true } } })], [/.*/, () => ({ status: 404, body: {} })]]);
    const { livenessSweep } = await import("../src/lib/radar");
    await livenessSweep();
    expect(closedCount(db, id)).toBe(6);
  });

  it("never sends an alert for a job that is already closed", async () => {
    const { db, id } = await seedWd("noalertco", ["/n/1"]);
    db.prepare("UPDATE jobs SET closed_at = ?, baseline = 0, alerted_at = NULL, priority = 'red' WHERE company_id = ?").run(Date.now(), id);
    const j = db.prepare("SELECT id FROM jobs WHERE company_id = ?").get(id) as { id: number };
    const calls = mockFetch([[/sendMessage/, () => tg()]]);
    const { alertJob } = await import("../src/worker/alerting");
    await alertJob(j.id);
    expect(calls.filter((c) => /sendMessage/.test(c.url))).toHaveLength(0);
  });

  it("Telegram messages are cut below the 4096-character limit at a line break", async () => {
    const { capText } = await import("../src/lib/telegram");
    const long = Array.from({ length: 400 }, (_, i) => `line ${i} ${"x".repeat(20)}`).join("\n");
    const out = capText(long);
    expect(out.length).toBeLessThan(4000);
    expect(out.endsWith("…")).toBe(true);
    expect(capText("short")).toBe("short");
  });

  it("daily backup: a restorable snapshot is written once per day and only the newest 7 are kept", async () => {
    const fs = await import("node:fs");
    const { runBackup } = await import("../src/worker/backup");
    const Database = (await import("better-sqlite3")).default;
    const { getDb } = await import("../src/lib/db");
    const dbFile = (getDb().prepare("PRAGMA database_list").all() as { name: string; file: string }[]).find((d) => d.name === "main")!.file;
    fs.rmSync(path.join(path.dirname(dbFile), "backups"), { recursive: true, force: true }); // start clean
    const first = runBackup(new Date("2026-12-01T10:00:00Z"))!;
    expect(first).toMatch(/hiring101-2026-12-01\.db$/);
    expect(runBackup(new Date("2026-12-01T20:00:00Z"))).toBeNull(); // same day: no second copy
    for (let d = 2; d <= 10; d++) runBackup(new Date(`2026-12-${String(d).padStart(2, "0")}T10:00:00Z`));
    const files = fs.readdirSync(path.dirname(first)).filter((f) => f.endsWith(".db")).sort();
    expect(files).toHaveLength(7);
    expect(files[0]).toBe("hiring101-2026-12-04.db");
    const snap = new Database(path.join(path.dirname(first), files[6]), { readonly: true });
    expect((snap.prepare("SELECT COUNT(*) n FROM jobs").get() as { n: number }).n).toBeGreaterThan(0);
    snap.close();
  });

  it("retired seed sources are switched off in an existing database", async () => {
    const { db, addCompany, seedFromFile } = await setup();
    addCompany({ name: "Walmart Global Tech", ats: "workday", slug: "walmart", config: { host: "walmart.wd5.myworkdayjobs.com", tenant: "walmart", site: "WalmartExternal" } } as never);
    seedFromFile();
    const w = db.prepare("SELECT tier, last_error FROM companies WHERE slug = 'walmart'").get() as { tier: string; last_error: string };
    expect(w.tier).toBe("disabled");
    expect(w.last_error).toMatch(/manually/);
  });
});

describe("gap fixes 2", () => {
  it("prune trims old events and old closed posting text but keeps closed history and pipeline jobs", async () => {
    const { db, addCompany } = await setup();
    addCompany({ name: "PruneCo", ats: "workday", slug: "pruneco", config: { host: "p.example.com", tenant: "t", site: "S" } } as never);
    const c = db.prepare("SELECT id FROM companies WHERE slug='pruneco'").get() as { id: number };
    const old = Date.now() - 120 * 86400_000;
    const ins = db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, url, locations, is_india, detected_at, last_seen_at, closed_at, description) VALUES(?,?,?,?,?,?,1,?,?,?,?)`);
    const a = ins.run(c.id, "a", "Old closed", "old closed", "https://x", "[]", old, old, old, "long text").lastInsertRowid;
    const b = ins.run(c.id, "b", "Old closed saved", "old closed saved", "https://x", "[]", old, old, old, "long text").lastInsertRowid;
    db.prepare("INSERT INTO applications(job_id, company, role, stage, stage_updated_at, created_at) VALUES(?,?,?,?,?,?)").run(b, "PruneCo", "x", "saved", Date.now(), Date.now());
    db.prepare("INSERT INTO events(type, message, created_at) VALUES('info','old',?)").run(old);
    db.prepare("INSERT INTO events(type, message, created_at) VALUES('info','new',?)").run(Date.now());
    const { pruneOldData } = await import("../src/worker/prune");
    const r = pruneOldData();
    expect(r.events).toBe(1);
    expect((db.prepare("SELECT description d FROM jobs WHERE id=?").get(a) as { d: string | null }).d).toBeNull();
    expect((db.prepare("SELECT description d FROM jobs WHERE id=?").get(b) as { d: string | null }).d).toBe("long text");
    expect(db.prepare("SELECT COUNT(*) n FROM jobs WHERE company_id=?").get(c.id)).toEqual({ n: 2 }); // rows (history) stay
  });

  it("Telegram: if HTML is rejected the alert is resent as plain text instead of failing forever", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "t"; process.env.TELEGRAM_CHAT_ID = "999";
    let n = 0;
    mockFetch([[/sendMessage/, () => {
      n++;
      return n === 1 ? { body: { ok: false, description: "Bad Request: can't parse entities: Unsupported start tag" } }
                     : { body: { ok: true, result: { message_id: 7 } } };
    }]]);
    const { sendMessage, stripHtml } = await import("../src/lib/telegram");
    expect(await sendMessage("<b>Hi</b> a &lt; b")).toBe(7);
    expect(n).toBe(2);
    expect(stripHtml("<b>Hi</b> a &lt; b")).toBe("Hi a < b");
  });
});

describe("Workday liveness budget", () => {
  const DAY = 86400_000;
  it("asks only a few Workday jobs per run, from one company, and rotates past jobs it couldn't get an answer for", async () => {
    const { db, addCompany } = await setup();
    const { resetHttpDoors } = await import("../src/lib/adapters/types");
    resetHttpDoors();
    db.prepare("UPDATE jobs SET closed_at = 1 WHERE closed_at IS NULL").run(); // isolate from earlier tests
    const ins = db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, url, locations, is_india, rule_pass, detected_at, last_seen_at, baseline) VALUES(?,?,?,?,?,?,1,1,?,?,1)`);
    const ids: Record<string, number> = {};
    for (const slug of ["rota", "rotb"]) {
      addCompany({ name: slug, ats: "workday", slug, config: { host: `${slug}.example.com`, tenant: "t", site: "S" } } as never);
      const c = db.prepare("SELECT id FROM companies WHERE slug = ?").get(slug) as { id: number };
      ids[slug] = c.id;
      for (let i = 0; i < 12; i++) ins.run(c.id, `/${slug}/${i}`, `Role ${slug} ${i}`, `role ${slug} ${i}`, "https://x", '["Pune, India"]', Date.now() - 3 * DAY, Date.now() - 3 * DAY - i);
    }
    const calls = mockFetch([[/.*/, () => ({ status: 500, body: {} })]]); // board can't answer: nothing closes, nothing marked seen
    const { livenessSweep } = await import("../src/lib/radar");
    await livenessSweep();
    expect(calls.length).toBe(8);
    expect(new Set(calls.map((c) => c.url.split("/")[2])).size).toBe(1); // one company per run
    const first = new Set(calls.map((c) => c.url));
    calls.length = 0;
    await livenessSweep();
    expect(calls.length).toBe(8);
    expect(calls.some((c) => first.has(c.url))).toBe(false); // unanswered jobs went to the back of the line
    db.prepare("UPDATE jobs SET closed_at = 1 WHERE company_id IN (?, ?)").run(ids.rota, ids.rotb);
  });
});
