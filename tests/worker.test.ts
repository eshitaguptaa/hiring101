/**
 * Worker behaviour end-to-end against a real SQLite file, with Telegram and Gemini mocked at the HTTP level.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { mockFetch, tg, type Call } from "./helpers";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `h101-worker-${Date.now()}.db`);
process.env.TELEGRAM_BOT_TOKEN = "123:TEST";
process.env.GEMINI_API_KEY = "test-key";
process.env.GEMINI_FIT_MODEL = "gemini-test-flash-lite";
process.env.GEMINI_ATS_MODEL = "gemini-test-flash";

const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
let board: Record<string, unknown>[] = [];
const ghBoard = () => ({ body: { jobs: board } });

async function setup() {
  const { getDb } = await import("../src/lib/db");
  const { addCompany } = await import("../src/lib/seed");
  const { setChatId } = await import("../src/lib/telegram");
  getDb();
  addCompany({ name: "Acme", ats: "greenhouse", slug: "acme" }, { isContact: true });
  setChatId("999");
}
const company = async () => (await import("../src/lib/db")).getDb().prepare("SELECT * FROM companies WHERE slug = 'acme'").get() as never;

beforeAll(setup);
afterEach(() => vi.useRealTimers());

describe("alerts", () => {
  it("sends one ringing alert per new match, with working buttons, and never twice", async () => {
    const { checkCompany } = await import("../src/lib/radar");
    const { alertJob, alertSweeper } = await import("../src/worker/alerting");
    board = [{ id: 1, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/1", first_published: iso(5000), location: { name: "Pune, India" }, content: "Java" }];
    let calls = mockFetch([[/greenhouse/, ghBoard], [/api\.telegram\.org/, () => tg()]]);
    await checkCompany(await company()); // baseline
    board.push({ id: 2, title: "Graduate Engineer Trainee", absolute_url: "https://boards.greenhouse.io/acme/jobs/2", first_published: iso(2),
      location: { name: "Chennai, India" }, content: "&lt;p&gt;2027 batch freshers &amp; interns. Java &lt;b&gt;&amp;lt;3&lt;/b&gt;&lt;/p&gt;" });
    const r = await checkCompany(await company());
    expect(r.alertable).toHaveLength(1);
    await alertJob(r.alertable[0]);
    await alertJob(r.alertable[0]);   // second call must not send again
    await alertSweeper();             // sweeper must not resend either
    const sends = calls.filter((c) => c.url.endsWith("/sendMessage"));
    expect(sends).toHaveLength(1);
    const msg = sends[0].body as { chat_id: string; text: string; parse_mode: string; disable_notification: boolean; reply_markup: { inline_keyboard: { text: string; url?: string; callback_data?: string }[][] } };
    expect(msg.chat_id).toBe("999");
    expect(msg.disable_notification).toBe(false); // rings
    expect(msg.parse_mode).toBe("HTML");
    expect(msg.text).toContain("<b>Acme</b> — Graduate Engineer Trainee");
    expect(msg.reply_markup.inline_keyboard[0][0].url).toBe("https://boards.greenhouse.io/acme/jobs/2#app");
    expect(msg.reply_markup.inline_keyboard.flat().map((b) => b.callback_data).filter(Boolean)).toEqual([`add:${r.alertable[0]}`, expect.stringMatching(/^mute:/), `dis:${r.alertable[0]}`]);
    calls = [];
  });

  it("retries when Telegram fails and the sweeper delivers missed alerts", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    const { checkCompany } = await import("../src/lib/radar");
    const { alertSweeper } = await import("../src/worker/alerting");
    const { getDb } = await import("../src/lib/db");
    board.push({ id: 3, title: "SDE 1", absolute_url: "https://boards.greenhouse.io/acme/jobs/3", first_published: iso(1), location: { name: "Hyderabad, India" }, content: "Work on our payments platform in Python." });
    let fail = 2;
    const calls = mockFetch([[/greenhouse/, ghBoard], [/sendMessage/, () => (fail-- > 0 ? { status: 502, body: { ok: false, description: "Bad Gateway" } } : tg({ message_id: 77 }))]]);
    const r = await checkCompany(await company());
    const p = alertSweeper();
    await vi.advanceTimersByTimeAsync(20_000);
    await p;
    expect(calls.filter((c) => c.url.endsWith("/sendMessage"))).toHaveLength(3);
    const row = getDb().prepare("SELECT alert_msg_id FROM jobs WHERE id = ?").get(r.alertable[0]) as { alert_msg_id: number };
    expect(row.alert_msg_id).toBe(77);
  });

  it("muted companies and dismissed jobs never alert", async () => {
    const { getDb } = await import("../src/lib/db");
    const { checkCompany } = await import("../src/lib/radar");
    const { alertSweeper } = await import("../src/worker/alerting");
    getDb().prepare("UPDATE companies SET muted = 1 WHERE slug = 'acme'").run();
    board.push({ id: 4, title: "Backend Developer", absolute_url: "https://boards.greenhouse.io/acme/jobs/4", first_published: iso(1), location: { name: "Pune, India" }, content: "Freshers" });
    const calls = mockFetch([[/greenhouse/, ghBoard], [/api\.telegram\.org/, () => tg()]]);
    const r = await checkCompany(await company());
    expect(r.alertable).toHaveLength(0);
    await alertSweeper();
    expect(calls.filter((c) => c.url.endsWith("/sendMessage"))).toHaveLength(0);
    getDb().prepare("UPDATE companies SET muted = 0 WHERE slug = 'acme'").run();
    getDb().prepare("UPDATE jobs SET status = 'dismissed'").run();
    await alertSweeper();
    expect(calls.filter((c) => c.url.endsWith("/sendMessage"))).toHaveLength(0);
    getDb().prepare("UPDATE jobs SET status = 'new'").run();
  });
});

describe("Gemini fit scoring", () => {
  it("scores a batch, blocks hidden experience requirements, recomputes ATS and edits the alert", async () => {
    const { getDb } = await import("../src/lib/db");
    const { runFitQueue } = await import("../src/worker/fit");
    const db = getDb();
    db.prepare("UPDATE jobs SET scored_at = ?, score_attempts = 0").run(Date.now()); // only score the two we set up
    const ids = (db.prepare("SELECT id FROM jobs WHERE ext_id IN ('2','3') ORDER BY ext_id").all() as { id: number }[]).map((r) => r.id);
    db.prepare(`UPDATE jobs SET scored_at = NULL, alert_msg_id = 55 WHERE id IN (${ids.join(",")})`).run();
    // a requirement the text rules can't read ("three full years"), which Gemini quotes from the posting
    db.prepare("UPDATE jobs SET description = ? WHERE id = ?").run("Work on our payments platform in Python. ".repeat(6)
      + "We need someone who has run Python services in production for three full years. You will own reconciliation jobs, on-call and the ledger APIs used by every team.", ids[1]);
    let prompt = "";
    const calls: Call[] = mockFetch([
      [/generateContent/, (_u, init) => {
        const b = JSON.parse(String(init!.body));
        prompt = b.contents[0].parts[0].text;
        expect(b.generationConfig.responseMimeType).toBe("application/json");
        const ans = [
          { id: ids[0], fit: 84, fresher_ok: true, min_years: 0, batch_years: [2027], must_have_skills: ["Java", "SQL"], nice_to_have_skills: ["Kafka"], team: "Payments", reason: "2027 batch, Java." },
          { id: ids[1], fit: 35, fresher_ok: false, min_years: 3, experience_quote: "has run Python services in production for three full years", batch_years: [], must_have_skills: ["Python"], nice_to_have_skills: [], team: null, reason: "Needs 3 years." },
        ];
        return { body: { candidates: [{ content: { parts: [{ text: "```json\n" + JSON.stringify(ans) + "\n```" }] } }] } };
      }],
      [/editMessageText/, () => tg(true)],
    ]);
    await runFitQueue();
    expect(prompt).toContain(`### JOB ${ids[0]}`);
    expect(prompt).toContain("graduating 2027");
    const a = db.prepare("SELECT * FROM jobs WHERE id = ?").get(ids[0]) as Record<string, unknown>;
    const b = db.prepare("SELECT * FROM jobs WHERE id = ?").get(ids[1]) as Record<string, unknown>;
    expect(a.fit_score).toBe(84);
    expect(a.priority).toBe("red"); // contact company + fit ≥ 70
    expect(JSON.parse(String(a.must_skills))).toEqual(["Java", "SQL"]);
    expect(b.eligible).toBe("no");
    expect(b.priority).toBe("white");
    expect(String(b.dealbreakers)).toContain("Needs 3+ yrs");
    const edits = calls.filter((c) => c.url.endsWith("/editMessageText"));
    expect(edits).toHaveLength(2);
    expect((edits[0].body as { text: string }).text).toContain("Fit 84/100");
  });

  it("pauses instead of crashing on 429 and retries a model that rejects thinking config", async () => {
    const { parseLooseJson, generateJson } = await import("../src/lib/gemini");
    expect(parseLooseJson<{ a: number }>("Sure! ```json\n{\"a\":1}\n``` hope that helps")).toEqual({ a: 1 });
    let n = 0;
    mockFetch([[/generateContent/, () => (++n === 1
      ? { status: 400, body: { error: { message: "Invalid JSON payload received. Unknown name \"thinking_level\"" } } }
      : { body: { candidates: [{ content: { parts: [{ text: "{\"ok\":true}" }] } }] } })]]);
    expect(await generateJson("ats", "hi")).toEqual({ ok: true });
    expect(n).toBe(2);
    mockFetch([[/generateContent/, () => ({ status: 429, body: {} })]]);
    await expect(generateJson("ats", "hi")).rejects.toThrow(/429/);
  });
});

describe("Telegram buttons and commands", () => {
  it("links on /start, ignores strangers, handles Pipeline / Mute / Dismiss taps", async () => {
    const { handle } = await import("../src/worker/bot");
    const { getDb } = await import("../src/lib/db");
    const db = getDb();
    const job = db.prepare("SELECT id, company_id FROM jobs WHERE ext_id = '2'").get() as { id: number; company_id: number };
    const calls = mockFetch([[/api\.telegram\.org/, () => tg(true)]]);
    await handle({ update_id: 1, callback_query: { id: "cbX", data: `dis:${job.id}`, message: { message_id: 1, chat: { id: 111 } } } });
    expect((db.prepare("SELECT status FROM jobs WHERE id = ?").get(job.id) as { status: string }).status).not.toBe("dismissed");
    await handle({ update_id: 2, callback_query: { id: "cb1", data: `add:${job.id}`, message: { message_id: 1, chat: { id: 999 } } } });
    expect(db.prepare("SELECT company, stage, channel FROM applications WHERE job_id = ?").get(job.id)).toEqual({ company: "Acme", stage: "saved", channel: "referral" });
    await handle({ update_id: 3, callback_query: { id: "cb2", data: `add:${job.id}`, message: { message_id: 1, chat: { id: 999 } } } });
    expect((db.prepare("SELECT COUNT(*) n FROM applications WHERE job_id = ?").get(job.id) as { n: number }).n).toBe(1);
    await handle({ update_id: 4, callback_query: { id: "cb3", data: `mute:${job.company_id}`, message: { message_id: 1, chat: { id: 999 } } } });
    expect((db.prepare("SELECT muted FROM companies WHERE id = ?").get(job.company_id) as { muted: number }).muted).toBe(1);
    db.prepare("UPDATE companies SET muted = 0").run();
    await handle({ update_id: 5, message: { message_id: 9, chat: { id: 111 }, text: "/start" } });
    const lastSend = calls.filter((c) => c.url.endsWith("/sendMessage")).pop()!;
    expect((lastSend.body as { text: string; chat_id: string }).text).toContain("already linked to another chat");
    expect(calls.filter((c) => c.url.endsWith("/answerCallbackQuery"))).toHaveLength(3); // strangers get no answer at all
  });
});

describe("pipeline reminders", () => {
  it("due next-steps, OA expiry and 14-day ghosting — each sent once", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-05T05:00:00Z"), shouldAdvanceTime: true }); // 10:30 IST
    const { getDb } = await import("../src/lib/db");
    const { createApplication } = await import("../src/lib/pipeline");
    const { runReminders } = await import("../src/worker/reminders");
    const db = getDb();
    db.prepare("DELETE FROM applications").run();
    const a = createApplication({ company: "Zepto", role: "SDE 1", stage: "technical" });
    db.prepare("UPDATE applications SET next_step = 'DSA round', next_date = '2026-12-05' WHERE id = ?").run(a);
    const b = createApplication({ company: "Groww", role: "SDE", stage: "oa" });
    db.prepare("UPDATE applications SET stage_updated_at = ? WHERE id = ?").run(Date.now() - 3 * 86400_000, b);
    const c = createApplication({ company: "Meesho", role: "SDE", stage: "applied" });
    db.prepare("UPDATE applications SET stage_updated_at = ? WHERE id = ?").run(Date.now() - 15 * 86400_000, c);
    const calls = mockFetch([[/sendMessage/, () => tg()]]);
    await runReminders();
    await runReminders();
    const texts = calls.map((x) => (x.body as { text: string }).text);
    expect(texts).toHaveLength(3);
    expect(texts.join("\n")).toMatch(/Zepto.*DSA round/);
    expect(texts.join("\n")).toMatch(/Groww.*expire in 3–5 days/);
    expect(texts.join("\n")).toMatch(/No response from <b>Meesho<\/b> in 14 days/);
  });
  it("stays quiet at night", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-06T20:00:00Z"), shouldAdvanceTime: true }); // 01:30 IST
    const { runReminders } = await import("../src/worker/reminders");
    const { getDb } = await import("../src/lib/db");
    getDb().prepare("UPDATE applications SET next_date = '2026-12-07', reminded_on = NULL").run();
    const calls = mockFetch([[/sendMessage/, () => tg()]]);
    await runReminders();
    expect(calls).toHaveLength(0);
  });
});

describe("auto-discovery", () => {
  it("probes platforms with slug variants and adds the board it finds", async () => {
    const { getDb } = await import("../src/lib/db");
    const { runDiscoveryTick } = await import("../src/worker/discovery");
    const db = getDb();
    db.prepare("DELETE FROM discovery_candidates").run();
    db.prepare("INSERT INTO discovery_candidates(name) VALUES ('Urban Company|urbancompany'), ('Nobody Corp')").run();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
    mockFetch([
      [/api\.lever\.co\/v0\/postings\/urbancompany/, () => ({ body: [{ id: "1", text: "SDE", hostedUrl: "https://jobs.lever.co/urbancompany/1", categories: { location: "Gurugram" } }] })],
      [/smartrecruiters/, () => ({ body: { totalFound: 0, content: [] } })],
      [/./, () => ({ status: 404, body: "Not Found" })],
    ]);
    const p = runDiscoveryTick();
    await vi.advanceTimersByTimeAsync(60_000);
    await p;
    expect(db.prepare("SELECT name, ats, slug, source FROM companies WHERE slug = 'urbancompany'").get()).toEqual({ name: "Urban Company", ats: "lever", slug: "urbancompany", source: "discovered" });
    expect((db.prepare("SELECT result FROM discovery_candidates WHERE name = 'Nobody Corp'").get() as { result: string }).result).toBe("not found");
  });
});
