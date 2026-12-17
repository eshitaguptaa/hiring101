/** Workday via your PC: the PC records Workday's answers, the GitHub run replays them and never calls Workday. */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockFetch } from "./helpers";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `h101-relay-${Date.now()}.db`);

const HOST = "relayco.wd5.myworkdayjobs.com";
const board = () => mockFetch([
  [/\/wday\/cxs\/relayco\/Ext\/jobs$/, () => ({ body: { total: 2, jobPostings: [
    { title: "Graduate Engineer Trainee", externalPath: "/job/Bengaluru/GET_R1", locationsText: "Bengaluru, India", postedOn: "Posted Today" },
    { title: "Software Engineer I", externalPath: "/job/Pune/SE1_R2", locationsText: "Pune, India", postedOn: "Posted Today" },
  ] } })],
  [/\/wday\/cxs\/relayco\/Ext\/job\//, () => ({ body: { jobPostingInfo: { jobDescription: "<p>Freshers, 2027 batch. 0-1 years.</p>", location: "Bengaluru", country: { descriptor: "India" }, canApply: true, posted: true } } })],
]);

async function company() {
  const { getDb } = await import("../src/lib/db");
  const { addCompany } = await import("../src/lib/seed");
  addCompany({ name: "RelayCo", ats: "workday", slug: "relayco", config: { host: HOST, tenant: "relayco", site: "Ext", pages: 1 } } as never);
  const db = getDb();
  return { db, c: db.prepare("SELECT * FROM companies WHERE slug = 'relayco'").get() as never };
}
const reset = (db: { prepare: (s: string) => { run: () => unknown } }) => {
  db.prepare("DELETE FROM jobs WHERE company_id = (SELECT id FROM companies WHERE slug = 'relayco')").run();
  db.prepare("UPDATE companies SET consecutive_failures = 0, last_error = NULL, last_ok_at = NULL WHERE slug = 'relayco'").run();
};

afterEach(async () => {
  const t = await import("../src/lib/adapters/types");
  t.stopRelay(); t.resetHttpDoors(); vi.unstubAllGlobals();
});

describe("Workday relay", () => {
  it("what the PC records, GitHub replays to the same result without calling Workday", async () => {
    const { db, c } = await company();
    const t = await import("../src/lib/adapters/types");
    const { checkCompany } = await import("../src/lib/radar");
    const count = () => (db.prepare("SELECT COUNT(*) n FROM jobs WHERE company_id = (SELECT id FROM companies WHERE slug = 'relayco')").get() as { n: number }).n;

    board();
    t.startRelayRecording();
    const pc = await checkCompany(c);
    const entries = t.stopRelay();
    expect(pc.ok).toBe(true);
    const jobsOnPc = count();
    expect(jobsOnPc).toBe(2);
    expect(Object.keys(entries).length).toBeGreaterThanOrEqual(1);

    reset(db);
    const net = vi.fn(async () => { throw new Error("GitHub must not call Workday"); });
    vi.stubGlobal("fetch", net);
    t.startRelayReplay(JSON.parse(JSON.stringify(entries))); // as it arrives after upload/download
    const gh = await checkCompany(c);
    expect(gh.ok).toBe(true);
    expect(count()).toBe(jobsOnPc);
    expect(net).not.toHaveBeenCalled();
  });

  it("with nothing from the PC: Workday is closed, nothing is fetched, other boards still go to the network", async () => {
    const t = await import("../src/lib/adapters/types");
    t.startRelayReplay({});
    expect(t.workdayOpen()).toBe(false);
    const calls = mockFetch([[/greenhouse/, () => ({ body: { jobs: [] } })]]);
    await expect(t.httpJson(`https://${HOST}/wday/cxs/relayco/Ext/jobs`, { method: "POST", body: "{}" })).rejects.toThrow(/not fetched by your PC/);
    await expect(t.httpJson("https://boards-api.greenhouse.io/v1/boards/x/jobs")).resolves.toEqual({ jobs: [] });
    expect(calls.map((x) => x.url)).toEqual(["https://boards-api.greenhouse.io/v1/boards/x/jobs"]);
  });

  it("a 429 recorded on the PC fails only that board on GitHub, without pausing the others", async () => {
    const t = await import("../src/lib/adapters/types");
    t.startRelayReplay({ [t.relayKey(`https://${HOST}/x`)]: { status: 429, error: "HTTP 429" } });
    await expect(t.httpJson(`https://${HOST}/x`)).rejects.toThrow(/429/);
    expect(t.doorCooldownLeft("workday")).toBe(0);
  });

  it("the PC side only looks up Workday jobs, and the same ones GitHub will pick", async () => {
    const { db } = await company();
    const { livenessSweep } = await import("../src/lib/radar");
    const ins = db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, url, locations, is_india, rule_pass, detected_at, last_seen_at, baseline) VALUES((SELECT id FROM companies WHERE slug='relayco'),?,?,?,?,?,1,1,?,?,1)`);
    for (let i = 0; i < 3; i++) ins.run(`/job/X/Old_R${i}`, `Old ${i}`, `old ${i}`, "https://x", '["Pune, India"]', Date.now() - 3 * 86400_000, Date.now() - 3 * 86400_000);
    const calls = board();
    const t = await import("../src/lib/adapters/types");
    t.startRelayRecording();
    await livenessSweep({ onlyAts: "workday" });
    const rec = t.stopRelay();
    expect(calls.every((x) => x.url.includes(HOST))).toBe(true);
    expect(Object.keys(rec).length).toBe(calls.length);
  });

  it("upload and download through the data repository round-trip, encrypted", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "h101-relay-git-"));
    const bare = path.join(root, "data.git");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    const o = { repoUrl: bare, key: "k".repeat(32), dir: path.join(root, "pc", "data-repo") };
    const { uploadRelay, fetchRelay } = await import("../src/lib/relay");
    expect(fetchRelay(o)).toBeNull();
    const relay = { v: 1 as const, at: 123, boards: ["relayco"], entries: { "GET https://x ": { status: 200, body: { a: 1 } } } };
    uploadRelay(o, relay);
    uploadRelay(o, { ...relay, at: 456 }); // replaced, not appended
    const raw = execFileSync("git", ["--git-dir", bare, "show", "workday-relay:relay.enc"]);
    expect(raw.toString("latin1")).not.toContain("relayco");
    const got = fetchRelay({ ...o, dir: path.join(root, "gh", "data-repo") });
    expect(got).toEqual({ ...relay, at: 456 });
    expect(execFileSync("git", ["--git-dir", bare, "rev-list", "--count", "workday-relay"]).toString().trim()).toBe("1");
  });
});
