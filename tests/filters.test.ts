import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `h101-filters-${Date.now()}.db`);

async function seed() {
  const { getDb } = await import("../src/lib/db");
  const db = getDb();
  const now = Date.now();
  const co = (name: string, contact = 0) => {
    db.prepare("INSERT INTO companies(name, ats, slug, is_contact, created_at) VALUES(?, 'greenhouse', ?, ?, ?)").run(name, name.toLowerCase(), contact, now);
    return (db.prepare("SELECT id FROM companies WHERE name = ?").get(name) as { id: number }).id;
  };
  const acme = co("Acme", 1), zed = co("Zed");
  const add = (company: number, title: string, desc: string, loc: string, extra: Record<string, unknown> = {}) =>
    db.prepare(`INSERT INTO jobs(company_id, ext_id, title, norm_title, locations, is_india, url, description, posted_at, detected_at, last_seen_at,
        rule_pass, eligible, exp_min, priority, is_newgrad, is_ghost, fit_score) VALUES(?,?,?,?,?,1,'https://x',?,?,?,?,1,?,?,?,?,?,?)`)
      .run(company, title, title, title.toLowerCase(), JSON.stringify([loc]), desc, now - 3600_000, now - 3600_000, now,
        extra.eligible ?? "unknown", extra.exp ?? null, extra.priority ?? "white", extra.newgrad ?? 0, extra.ghost ?? 0, extra.fit ?? null);
  add(acme, "SDE 1", "0-1 years of experience. 2027 batch.", "Bengaluru, Karnataka, IND", { eligible: "yes", exp: 0, priority: "red", newgrad: 1, fit: 85 });
  add(acme, "Platform Engineer", "Requires 2+ years of experience.", "Hyderabad, India", { eligible: "unknown", exp: 2, priority: "yellow", fit: 70 });
  add(zed, "Backend Engineer", "Great team.", "Bengaluru, India", { eligible: "unknown", priority: "white", fit: 60 });
  add(zed, "Talent Community", "Join our talent pool.", "Pune, India", { eligible: "no", ghost: 1 });
  return db;
}

describe("Radar filters", () => {
  it("filter by eligibility, experience, priority, new-grad, contacts and evergreen; offer company and city options", async () => {
    await seed();
    const { listFeed, feedFacets, filtersFromParams } = await import("../src/lib/jobs");
    const titles = (q: string) => listFeed({ ...filtersFromParams(new URLSearchParams(q)), view: "all" }).map((j) => j.title).sort();

    expect(titles("")).toHaveLength(4);
    expect(titles("eligible=yes")).toEqual(["SDE 1"]);
    expect(titles("eligible=notno")).not.toContain("Talent Community");
    expect(titles("maxExp=1")).toEqual(["Backend Engineer", "SDE 1", "Talent Community"]); // unknown experience is kept
    expect(titles("priority=red")).toEqual(["SDE 1"]);
    expect(titles("priority=good")).toEqual(["Platform Engineer", "SDE 1"]);
    expect(titles("newgrad=1")).toEqual(["SDE 1"]);
    expect(titles("contacts=1")).toEqual(["Platform Engineer", "SDE 1"]);
    expect(titles("hideGhost=1")).not.toContain("Talent Community");
    expect(titles("company=Acme")).toEqual(["Platform Engineer", "SDE 1"]);
    expect(titles("company=Ac")).toEqual([]); // company is an exact choice from the list now
    expect(titles("city=Bengaluru")).toEqual(["Backend Engineer", "SDE 1"]);

    const f = feedFacets({ view: "all" });
    expect(f.companies).toEqual([["Acme", 2], ["Zed", 2]]);
    expect(f.cities[0]).toEqual(["Bengaluru", 2]);
    expect(f.cities.map(([c]) => c).sort()).toEqual(["Bengaluru", "Hyderabad", "Pune"]);
    // the company list ignores the company you picked, so you can switch to another
    expect(feedFacets({ view: "all", company: "Acme" }).companies).toHaveLength(2);
  });

  it("raising the experience limit in Settings re-checks open jobs, and the GitHub radar re-applies changes that arrive by sync", async () => {
    const { getDb } = await import("../src/lib/db");
    const db = getDb();
    const { POST } = await import("../src/app/api/settings/route");
    const { rulesChanged } = await import("../src/lib/reevaluate");
    const { getProfile } = await import("../src/lib/settings");
    const ii = () => db.prepare("SELECT eligible, rule_pass, dealbreakers FROM jobs WHERE title = 'Platform Engineer'").get() as { eligible: string; rule_pass: number; dealbreakers: string };

    const save = (years: number) => POST(new Request("http://x/api/settings", { method: "POST", body: JSON.stringify({ profile: { maxExperienceYears: years } }) }));
    await save(1);
    expect(ii().eligible).toBe("no");
    expect(JSON.parse(ii().dealbreakers)).toContainEqual({ kind: "experience", label: "Needs 2+ yrs", blocking: true });
    expect(rulesChanged()).toBe(false);

    await save(2);
    expect(getProfile().maxExperienceYears).toBe(2);
    expect(ii().eligible).toBe("yes");
    expect(ii().rule_pass).toBe(1);

    // A sync from your PC brings a newer profile into the radar's copy: the next run must notice and re-apply it.
    db.prepare("UPDATE settings SET value = ?, updated_at = ? WHERE key = 'profile'").run(JSON.stringify({ ...getProfile(), maxExperienceYears: 1 }), Date.now() + 1000);
    expect(rulesChanged()).toBe(true);
    const { reevaluateOpenJobs } = await import("../src/lib/reevaluate");
    reevaluateOpenJobs();
    expect(ii().eligible).toBe("no");
  });
});
