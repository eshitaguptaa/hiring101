/**
 * Postings stored without their description (older jobs on a company's first scan, or a failed details request):
 * the Apply link must still work, the job must not be called "not eligible" for lack of text, and the details are
 * filled in later.
 */
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { mockFetch } from "./helpers";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `h101-details-${Date.now()}.db`);
process.env.GEMINI_API_KEY = "test-key";
process.env.GEMINI_FIT_MODEL = "gemini-test-flash-lite";

const SR_ID = "744000162495398";
const detail = {
  id: SR_ID, name: "Cybersecurity development", releasedDate: new Date(Date.now() - 13 * 86400_000).toISOString(),
  postingUrl: `https://jobs.smartrecruiters.com/BoschGroup/${SR_ID}-cybersecurity-development`,
  applyUrl: `https://jobs.smartrecruiters.com/BoschGroup/${SR_ID}-cybersecurity-development?oga=true`,
  experienceLevel: { label: "Associate" },
  jobAd: { sections: {
    jobDescription: { text: "<p>Develop and test security features for automotive software. Work with Python, Linux and networking. Freshers and 2027 graduates are welcome to apply for this software engineer role.</p>" },
    qualifications: { text: "<p>B.Tech/MTech (EEE, ECE, E&amp;I, CSE)</p>" },
  } },
};

async function seed() {
  const { getDb } = await import("../src/lib/db");
  const db = getDb();
  const now = Date.now();
  db.prepare("INSERT INTO companies(name, ats, slug, created_at) VALUES('Bosch', 'smartrecruiters', 'BoschGroup', ?)").run(now);
  const c = (db.prepare("SELECT id FROM companies WHERE slug = 'BoschGroup'").get() as { id: number }).id;
  db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, locations, is_india, url, apply_url, description, posted_at, detected_at, last_seen_at,
      baseline, rule_pass, eligible) VALUES(?, ?, 'Software Engineer, Cybersecurity', 'software engineer cybersecurity', '["Bengaluru, Karnataka, India"]', 1, ?, ?, NULL, ?, ?, ?, 1, 1, 'unknown')`)
    .run(c, SR_ID, `https://jobs.smartrecruiters.com/BoschGroup/${SR_ID}`, `https://jobs.smartrecruiters.com/oneclick-ui/company/BoschGroup/publication/${SR_ID}`,
      now - 13 * 86400_000, now - 3600_000, now);
  return db;
}

describe("jobs stored without a description", () => {
  it("the broken guessed SmartRecruiters apply link is removed, and new listings don't guess one", async () => {
    const db = await seed();
    const { closeDb, openDbFile, DB_PATH } = await import("../src/lib/db");
    closeDb();
    openDbFile(DB_PATH).close(); // migration runs when the database is opened
    const { getDb } = await import("../src/lib/db");
    void db;
    expect((getDb().prepare("SELECT apply_url FROM jobs WHERE ext_id = ?").get(SR_ID) as { apply_url: string | null }).apply_url).toBeNull();

    const { ADAPTERS } = await import("../src/lib/adapters");
    mockFetch([[/postings\?country=in/, () => ({ body: { totalFound: 1, content: [{ id: SR_ID, name: "x", releasedDate: detail.releasedDate, location: { fullLocation: "Bengaluru, India" } }] } })]]);
    const r = await ADAPTERS.smartrecruiters.list({ id: 1, name: "Bosch", ats: "smartrecruiters", slug: "BoschGroup", config: {} });
    expect(r.jobs[0].applyUrl).toBeUndefined();
    expect(r.jobs[0].url).toBe(`https://jobs.smartrecruiters.com/BoschGroup/${SR_ID}`);
  });

  it("Gemini's 'not for freshers' is ignored when there was no description to read", async () => {
    const { getDb } = await import("../src/lib/db");
    const db = getDb();
    const { runFitQueue } = await import("../src/worker/fit");
    let prompt = "";
    mockFetch([[/generateContent/, (_u, init) => {
      const b = JSON.parse(String(init!.body));
      prompt = b.contents[0].parts[0].text;
      const id = (db.prepare("SELECT id FROM jobs WHERE ext_id = ?").get(SR_ID) as { id: number }).id;
      const ans = [{ id, fit: 30, fresher_ok: false, min_years: null, batch_years: [], must_have_skills: [], nice_to_have_skills: [], team: null, reason: "Incomplete job description, lacks fresher eligibility details." }];
      return { body: { candidates: [{ content: { parts: [{ text: JSON.stringify(ans) }] } }] } };
    }]]);
    db.prepare("UPDATE jobs SET posted_at = ? WHERE ext_id = ?").run(Date.now() - 2 * 86400_000, SR_ID);
    await runFitQueue();
    expect(prompt).toBe(""); // not judged while its full posting can still be fetched
    db.prepare("UPDATE jobs SET detail_at = ? WHERE ext_id = ?").run(-Date.now(), SR_ID); // the details fetch was tried and failed
    await runFitQueue();
    expect(prompt).toContain("Never return false just because details are missing");
    expect(prompt).toContain("min_years is more than 1");
    const j = db.prepare("SELECT eligible, fit_score FROM jobs WHERE ext_id = ?").get(SR_ID) as { eligible: string; fit_score: number };
    expect(j.fit_score).toBe(30);
    expect(j.eligible).toBe("unknown"); // not "no"
  });

  it("missing details are fetched later: real description and apply link, eligibility re-checked, fit queued again", async () => {
    const { getDb } = await import("../src/lib/db");
    const db = getDb();
    const { backfillDetails } = await import("../src/lib/radar");
    db.prepare("UPDATE jobs SET detail_at = ? WHERE ext_id = ?").run(-(Date.now() - 13 * 3600_000), SR_ID); // failed 13 hours ago: tried again
    mockFetch([[new RegExp(`/postings/${SR_ID}$`), () => ({ body: detail })]]);
    expect(await backfillDetails(10)).toBe(1);
    expect(await backfillDetails(10)).toBe(0); // loaded once, not fetched again
    const j = db.prepare("SELECT description, url, apply_url, eligible, rule_pass, fit_score, scored_at, score_attempts, is_newgrad FROM jobs WHERE ext_id = ?").get(SR_ID) as Record<string, unknown>;
    expect(String(j.description)).toContain("Freshers and 2027 graduates are welcome");
    expect(j.apply_url).toBe(detail.applyUrl);
    expect(j.url).toBe(detail.postingUrl);
    expect(j.eligible).toBe("yes");
    expect(j.rule_pass).toBe(1);
    expect(j.fit_score).toBeNull(); // re-scored now that there is a real posting
    expect(j.scored_at).toBeNull();
    expect(j.score_attempts).toBe(0);
    expect(await backfillDetails(10)).toBe(0); // nothing left to fill
  });
});

describe("SmartRecruiters details", () => {
  it("reads the years Bosch puts on their own under Additional information", async () => {
    const { ADAPTERS } = await import("../src/lib/adapters");
    const { extractMinExperience } = await import("../src/lib/rules");
    mockFetch([[/postings\/9$/, () => ({ body: {
      jobAd: { sections: { jobDescription: { text: "<p>Embedded C, CAN, LIN</p>" }, qualifications: { text: "<p>BE in E&amp;C or equivalent</p>" }, additionalInformation: { text: "<p>3</p>" } } },
      experienceLevel: { label: "Associate" }, customField: [{ fieldLabel: "Global Salary Level", valueLabel: "Experienced/ Middle Tariff" }],
    } })]]);
    const d = await ADAPTERS.smartrecruiters.fetchDetail!({ id: 1, name: "Bosch", ats: "smartrecruiters", slug: "BoschGroup", config: {} }, { extId: "9", title: "x", locations: [], url: "", postedAt: null });
    expect(d.description).toContain("Experience required: 3 years.");
    expect(d.description).toContain("Global Salary Level: Experienced");
    expect(extractMinExperience(d.description!)).toBe(3);
  });
});
