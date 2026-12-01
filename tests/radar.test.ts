import { beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `h101-test-${Date.now()}.db`);

const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();

// Response shapes copied from the live APIs (Dec 2026), trimmed.
const fixtures: Record<string, unknown> = {
  "boards-api.greenhouse.io": {
    jobs: [
      { id: 1, title: "Software Engineer, New Grad 2027", absolute_url: "https://boards.greenhouse.io/acme/jobs/1", first_published: iso(60_000), updated_at: iso(60_000),
        location: { name: "Bengaluru, India" }, departments: [{ name: "Payments" }],
        content: "&lt;p&gt;Open to 2026 and 2027 batch. Java, Spring Boot, SQL, REST APIs required. Kafka is a plus.&lt;/p&gt;" },
      { id: 2, title: "Senior Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/2", first_published: iso(60_000),
        location: { name: "Bengaluru, India" }, content: "&lt;p&gt;6+ years&lt;/p&gt;" },
      { id: 3, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/3", first_published: iso(60_000),
        location: { name: "Pune, India" }, content: "&lt;p&gt;Java. Open to 2027 graduates.&lt;/p&gt;" },
      { id: 4, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/4", first_published: iso(60_000),
        location: { name: "San Francisco, CA" }, content: "&lt;p&gt;Java&lt;/p&gt;" },
    ],
  },
  "www.amazon.jobs": {
    hits: 2,
    jobs: [
      { id_icims: "10617521", title: "Software Development Engineer II, AB ESI", posted_date: "December 1, 2026", normalized_location: "Hyderabad, Telangana, IND",
        job_path: "/en/jobs/10617521/sde-ii", description: "Build things", basic_qualifications: "- 3+ years of non-internship professional software development experience",
        preferred_qualifications: "", url_next_step: "https://account.amazon.jobs/jobs/10617521/apply", team: { label: "no-team-listed" } },
      { id_icims: "10617999", title: "Software Development Engineer I", posted_date: "December 1, 2026", normalized_location: "Bengaluru, Karnataka, IND",
        job_path: "/en/jobs/10617999/sde-i", description: "Entry level role for recent graduates", basic_qualifications: "- Bachelor's degree in CS<br/>- Experience programming in Java or C++",
        preferred_qualifications: "", url_next_step: "https://account.amazon.jobs/jobs/10617999/apply", team: { label: "no-team-listed" } },
    ],
  },
};

beforeAll(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const host = new URL(url).host;
    const body = fixtures[host];
    return { ok: !!body, status: body ? 200 : 404, json: async () => body, text: async () => "" } as Response;
  }));
});

describe("checkCompany end-to-end", () => {
  it("baselines first, then alerts only on new matches, dedupes multi-location, closes removed jobs", async () => {
    const { getDb } = await import("../src/lib/db");
    const { addCompany } = await import("../src/lib/seed");
    const { checkCompany } = await import("../src/lib/radar");
    const { listFeed, getJob } = await import("../src/lib/jobs");
    const { formatJobAlert } = await import("../src/lib/alerts");

    const db = getDb();
    addCompany({ name: "Acme", ats: "greenhouse", slug: "acme" }, { isContact: true });
    const row = () => db.prepare("SELECT * FROM companies WHERE slug = 'acme'").get() as never;

    // 1st run = baseline: stored, no alerts
    const first = await checkCompany(row());
    expect(first.ok).toBe(true);
    expect(first.newJobs).toBe(4);
    expect(first.alertable).toEqual([]);

    // A new posting appears + job 3 is removed
    const gh = fixtures["boards-api.greenhouse.io"] as { jobs: Record<string, unknown>[] };
    gh.jobs = gh.jobs.filter((j) => j.id !== 3);
    gh.jobs.push({ id: 5, title: "Graduate Engineer Trainee", absolute_url: "https://boards.greenhouse.io/acme/jobs/5", first_published: iso(30_000),
      location: { name: "Chennai, India" }, content: "&lt;p&gt;Freshers, 2027 batch. Minimum CGPA 7. Python, SQL.&lt;/p&gt;" });
    gh.jobs.push({ id: 6, title: "Graduate Engineer Trainee", absolute_url: "https://boards.greenhouse.io/acme/jobs/6", first_published: iso(30_000),
      location: { name: "Hyderabad, India" }, content: "&lt;p&gt;Freshers, 2027 batch.&lt;/p&gt;" });
    const second = await checkCompany(row());
    expect(second.newJobs).toBe(2);
    expect(second.alertable).toHaveLength(1); // id 6 merged into id 5's card

    const job = getJob(second.alertable[0])!;
    expect(job.title).toBe("Graduate Engineer Trainee");
    expect(job.locations).toEqual(expect.arrayContaining(["Chennai, India", "Hyderabad, India"]));
    expect(job.is_newgrad).toBe(1);
    expect(job.priority).toBe("red"); // contact company + new-grad
    expect(job.dealbreakers.map((d) => d.label)).toContain("CGPA ≥ 7");

    // One missing poll is not enough to close a job (a glitchy response must not flap the feed)…
    const stillOpen = db.prepare("SELECT closed_at, miss_count FROM jobs WHERE ext_id = '3'").get() as { closed_at: number | null; miss_count: number };
    expect(stillOpen.closed_at).toBeNull();
    expect(stillOpen.miss_count).toBe(1);
    // …a second consecutive miss closes it
    const third = await checkCompany(row());
    expect(third.closed).toHaveLength(1);
    const closed = db.prepare("SELECT closed_at FROM jobs WHERE ext_id = '3'").get() as { closed_at: number | null };
    expect(closed.closed_at).not.toBeNull();

    const feed = listFeed({ view: "matches" });
    expect(feed.map((j) => j.ext_id)).toEqual(expect.arrayContaining(["1", "5"]));
    expect(feed.map((j) => j.ext_id)).not.toContain("2");

    const msg = formatJobAlert(job);
    expect(msg.text).toContain("NEW-GRAD DRIVE");
    expect(msg.text).toContain("You have a contact at Acme");
    expect(msg.keyboard[1][0].callback_data).toBe(`add:${job.id}`);
  });

  it("parses Amazon India and filters SDE II by title", async () => {
    const { getDb } = await import("../src/lib/db");
    const { addCompany } = await import("../src/lib/seed");
    const { checkCompany } = await import("../src/lib/radar");
    addCompany({ name: "Amazon", ats: "amazon", slug: "amazon-india" }, { isContact: true });
    const db = getDb();
    const c = db.prepare("SELECT * FROM companies WHERE slug = 'amazon-india'").get() as never;
    const r = await checkCompany(c);
    expect(r.ok).toBe(true);
    const rows = db.prepare("SELECT title, rule_pass, rule_reasons FROM jobs WHERE company_id = (SELECT id FROM companies WHERE slug='amazon-india') ORDER BY title").all() as { title: string; rule_pass: number; rule_reasons: string }[];
    expect(rows.find((x) => x.title.includes("II"))!.rule_pass).toBe(0);
    expect(rows.find((x) => x.title.endsWith(" I"))!.rule_pass).toBe(1);
  });
});
