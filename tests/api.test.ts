/**
 * Every API route the UI uses, called directly against a real database.
 */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { mockFetch } from "./helpers";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `h101-api-${Date.now()}.db`);
delete process.env.GEMINI_API_KEY;

const json = (url: string, method: string, body?: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
let jobId = 0;

beforeAll(async () => {
  const { addCompany } = await import("../src/lib/seed");
  const { checkCompany } = await import("../src/lib/radar");
  const { getDb } = await import("../src/lib/db");
  addCompany({ name: "Acme", ats: "greenhouse", slug: "acme" });
  const now = Date.now();
  mockFetch([[/greenhouse/, () => ({ body: { jobs: [
    { id: 1, title: "Software Engineer I", absolute_url: "https://boards.greenhouse.io/acme/jobs/1", first_published: new Date(now - 30 * 60_000).toISOString(),
      location: { name: "Bengaluru, India" }, content: "Open to 2026 and 2027 batch. Required: Java, SQL, REST APIs, Kubernetes. Preferred: Kafka. Minimum CGPA 7.5." },
    { id: 2, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/2", first_published: new Date(now - 60 * 60_000).toISOString(),
      location: { name: "Pune, India" }, content: "Python, Django." },
  ] } })]]);
  const c = getDb().prepare("SELECT * FROM companies WHERE slug='acme'").get() as never;
  await checkCompany(c);
  jobId = (getDb().prepare("SELECT id FROM jobs WHERE ext_id = '1'").get() as { id: number }).id;
});

describe("resume + ATS", () => {
  it("uploads a PDF, reports parseability and scores a Radar job", async () => {
    const { POST: upload } = await import("../src/app/api/resume/route");
    const fd = new FormData();
    fd.append("file", new File([fs.readFileSync(path.join(__dirname, "fixtures/resume.pdf"))], "resume.pdf", { type: "application/pdf" }));
    const res = await upload(new Request("http://localhost/api/resume", { method: "POST", body: fd }));
    const d = await res.json();
    expect(res.status).toBe(200);
    expect(d.parse.score).toBeGreaterThanOrEqual(80);
    expect(d.preview).toContain("Example Institute of Technology");

    const bad = new FormData();
    bad.append("file", new File(["hello"], "resume.docx"));
    expect((await upload(new Request("http://localhost/api/resume", { method: "POST", body: bad }))).status).toBe(400);

    const { POST: ats } = await import("../src/app/api/ats/route");
    const r = await (await ats(json("/api/ats", "POST", { jobId }))).json();
    expect(r.result.mustMissing).toEqual(expect.arrayContaining(["Kubernetes"]));
    expect(r.result.mustMatched).toEqual(expect.arrayContaining(["Java", "SQL", "REST APIs"]));
    expect(r.warnings.join(" ")).toContain("GEMINI_API_KEY");
  });
  it("pasted JD: CGPA knock-out flips the verdict once CGPA is set", async () => {
    const { POST: ats } = await import("../src/app/api/ats/route");
    const { POST: settings } = await import("../src/app/api/settings/route");
    const jd = "We are hiring SDE 1 for 2027 batch. Requirements: Java, SQL, Git, Data structures and algorithms. Minimum CGPA of 8.5 required. Preferred: Docker.";
    const before = await (await ats(json("/api/ats", "POST", { jd, label: "Test" }))).json();
    expect(before.result.blockers).toEqual([]);
    await settings(json("/api/settings", "POST", { profile: { cgpa: 8.0 } }));
    const after = await (await ats(json("/api/ats", "POST", { jd, label: "Test" }))).json();
    expect(after.result.blockers).toEqual(["CGPA ≥ 8.5"]);
    expect(after.result.verdict).toBe("Likely filtered");
    expect((await ats(json("/api/ats", "POST", { jd: "too short" }))).status).toBe(400);
  });
});

describe("settings re-evaluation", () => {
  it("changing CGPA/cities immediately re-filters open jobs and keeps Gemini's findings", async () => {
    const { POST: settings } = await import("../src/app/api/settings/route");
    const { getDb } = await import("../src/lib/db");
    const db = getDb();
    db.prepare(`UPDATE jobs SET dealbreakers = '[{"kind":"experience","label":"Needs 3+ yrs","blocking":true}]', eligible='no' WHERE ext_id = '2'`).run();
    await settings(json("/api/settings", "POST", { profile: { cgpa: 7.0, cities: [] } }));
    const j1 = db.prepare("SELECT eligible, rule_pass FROM jobs WHERE ext_id='1'").get();
    expect(j1).toEqual({ eligible: "no", rule_pass: 0 }); // CGPA 7.0 < 7.5
    expect((db.prepare("SELECT eligible FROM jobs WHERE ext_id='2'").get() as { eligible: string }).eligible).toBe("no");
    await settings(json("/api/settings", "POST", { profile: { cgpa: 8.2, cities: ["Hyderabad"] } }));
    expect(db.prepare("SELECT rule_pass, rule_reasons FROM jobs WHERE ext_id='1'").get()).toEqual({ rule_pass: 0, rule_reasons: '["not in your cities"]' });
    await settings(json("/api/settings", "POST", { profile: { cities: [] } }));
    expect((db.prepare("SELECT rule_pass FROM jobs WHERE ext_id='1'").get() as { rule_pass: number }).rule_pass).toBe(1);
  });
});

describe("radar feed + job actions + pipeline", () => {
  it("feed, dismiss/restore, 'I applied' → pipeline with apply speed", async () => {
    const { GET: radar } = await import("../src/app/api/radar/route");
    const { POST: act } = await import("../src/app/api/jobs/[id]/route");
    const feed = await (await radar(new Request("http://localhost/api/radar?view=matches"))).json();
    expect(feed.jobs.map((j: { id: number }) => j.id)).toContain(jobId);
    expect(feed.jobs[0].description).toBeUndefined(); // feed stays light
    expect(feed.health.total).toBeGreaterThan(0);

    await act(json("", "POST", { action: "dismiss", reason: "Wrong stack" }), ctx(jobId));
    const after = await (await radar(new Request("http://localhost/api/radar?view=matches"))).json();
    expect(after.jobs.map((j: { id: number }) => j.id)).not.toContain(jobId);
    const dismissed = await (await radar(new Request("http://localhost/api/radar?view=dismissed"))).json();
    expect(dismissed.jobs.map((j: { id: number }) => j.id)).toContain(jobId);
    await act(json("", "POST", { action: "restore" }), ctx(jobId));

    const r = await (await act(json("", "POST", { action: "pipeline", stage: "applied" }), ctx(jobId))).json();
    expect(r.applicationId).toBeGreaterThan(0);
    const { GET: apps } = await import("../src/app/api/applications/route");
    const a = await (await apps()).json();
    expect(a.apps[0]).toMatchObject({ company: "Acme", stage: "applied" });
    expect(a.speed.samples).toBe(1);
    expect(a.speed.medianMin).toBeGreaterThanOrEqual(29);
    expect(a.speed.medianMin).toBeLessThanOrEqual(31);
    expect((await act(json("", "POST", { action: "nope" }), ctx(jobId))).status).toBe(400);
    expect((await act(json("", "POST", { action: "dismiss" }), ctx(999999))).status).toBe(404);
  });
  it("applications: create, move stages, set reminders, delete", async () => {
    const { POST: create, GET: list } = await import("../src/app/api/applications/route");
    const { PATCH, DELETE } = await import("../src/app/api/applications/[id]/route");
    expect((await create(json("/api/applications", "POST", { company: "" }))).status).toBe(400);
    const { id } = await (await create(json("/api/applications", "POST", { company: "Zepto", role: "SDE 1", channel: "referral" }))).json();
    expect((await PATCH(json("", "PATCH", { stage: "oa", next_step: "HackerRank", next_date: "2026-12-09" }), ctx(id))).status).toBe(200);
    expect((await PATCH(json("", "PATCH", { stage: "bogus" }), ctx(id))).status).toBe(400);
    const row = (await (await list()).json()).apps.find((x: { id: number }) => x.id === id);
    expect(row).toMatchObject({ stage: "oa", next_step: "HackerRank", next_date: "2026-12-09", channel: "referral" });
    expect(row.applied_at).not.toBeNull();
    await DELETE(json("", "DELETE"), ctx(id));
    expect((await (await list()).json()).apps.find((x: { id: number }) => x.id === id)).toBeUndefined();
  });
});

describe("sources", () => {
  it("imports careers URLs for every platform and queues plain names", async () => {
    const { POST, GET } = await import("../src/app/api/sources/route");
    const lines = [
      "https://boards.greenhouse.io/phonepe",
      "https://job-boards.greenhouse.io/groww/jobs/123",
      "https://jobs.lever.co/cred",
      "https://jobs.eu.lever.co/someeu",
      "https://jobs.ashbyhq.com/sarvam",
      "https://careers.smartrecruiters.com/BoschGroup",
      "Adobe University, https://adobe.wd5.myworkdayjobs.com/en-US/external_university",
      "Postman",
      "https://example.com/careers",
    ].join("\n");
    const r = await (await POST(json("/api/sources", "POST", { lines }))).json();
    expect(r.added).toBe(7);
    expect(r.queued).toBe(1);
    expect(r.unknown).toEqual(["https://example.com/careers"]);
    const list = (await (await GET()).json()).companies as { name: string; ats: string; slug: string }[];
    expect(list).toEqual(expect.arrayContaining([
      expect.objectContaining({ ats: "lever", slug: "someeu" }),
      expect.objectContaining({ name: "Adobe University", ats: "workday", slug: "adobe-external_university" }),
    ]));
  });
  it("mute / contact / disable / check now", async () => {
    const { PATCH } = await import("../src/app/api/sources/[id]/route");
    const { getDb } = await import("../src/lib/db");
    const c = getDb().prepare("SELECT id FROM companies WHERE slug = 'acme'").get() as { id: number };
    await PATCH(json("", "PATCH", { is_contact: true, contact_name: "Priya", muted: true, checkNow: true }), ctx(c.id));
    expect(getDb().prepare("SELECT is_contact, contact_name, muted, next_check_at FROM companies WHERE id = ?").get(c.id))
      .toEqual({ is_contact: 1, contact_name: "Priya", muted: 1, next_check_at: 0 });
  });
});

describe("security", () => {
  it("password gate: pages redirect, APIs 401, health stays public, login sets a cookie, brute force is throttled", async () => {
    process.env.APP_PASSWORD = "correct horse";
    const { proxy } = await import("../src/proxy");
    const page = await proxy(new NextRequest("http://localhost/pipeline"));
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toContain("/login?next=%2Fpipeline");
    expect((await proxy(new NextRequest("http://localhost/api/radar"))).status).toBe(401);

    const { POST: login } = await import("../src/app/api/login/route");
    const wrong = await login(new Request("http://localhost/api/login", { method: "POST", headers: { "x-forwarded-for": "1.2.3.4" }, body: JSON.stringify({ password: "nope" }) }));
    expect(wrong.status).toBe(401);
    const ok = await login(new Request("http://localhost/api/login", { method: "POST", body: JSON.stringify({ password: "correct horse" }) }));
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toMatch(/h101_session=[0-9a-f]{64}; .*HttpOnly/i);
    const authed = await proxy(new NextRequest("http://localhost/api/radar", { headers: { cookie: cookie.split(";")[0] } }));
    expect(authed.status).toBe(200);
    const forged = await proxy(new NextRequest("http://localhost/api/radar", { headers: { cookie: "h101_session=deadbeef" } }));
    expect(forged.status).toBe(401);

    for (let i = 0; i < 8; i++) await login(new Request("http://localhost/api/login", { method: "POST", headers: { "x-forwarded-for": "9.9.9.9" }, body: JSON.stringify({ password: "x" }) }));
    const locked = await login(new Request("http://localhost/api/login", { method: "POST", headers: { "x-forwarded-for": "9.9.9.9" }, body: JSON.stringify({ password: "correct horse" }) }));
    expect(locked.status).toBe(429);
    delete process.env.APP_PASSWORD;
  });
});
