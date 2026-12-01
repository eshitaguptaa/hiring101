/**
 * Every adapter, fed with responses shaped exactly like the live APIs returned on 1 Dec 2026
 * (field names, nesting, encodings and quirks copied from real responses).
 */
import { describe, expect, it } from "vitest";
import { ADAPTERS, probeSlug } from "../src/lib/adapters";
import type { CompanyRef } from "../src/lib/adapters/types";
import { mockFetch } from "./helpers";

const ref = (ats: string, slug: string, config: Record<string, unknown> = {}): CompanyRef => ({ id: 1, name: slug, ats, slug, config });

describe("Greenhouse", () => {
  it("parses first_published, escaped HTML content and eu job-board URLs", async () => {
    mockFetch([[/boards-api\.greenhouse\.io\/v1\/boards\/groww\/jobs/, () => ({ body: { jobs: [{
      absolute_url: "https://job-boards.eu.greenhouse.io/groww/jobs/5049076101", internal_job_id: 4657018101,
      location: { name: "Bengaluru-VTP, India" }, id: 5049076101, updated_at: "2026-11-26T07:22:28-05:00",
      requisition_id: "GRID-18015", title: "Software Engineer - Backend", company_name: "Groww", first_published: "2026-11-26T07:19:15-05:00",
      content: "&lt;p&gt;0-1 years&amp;nbsp;experience. Java&lt;/p&gt;", departments: [{ name: "Engineering" }],
    }], meta: { total: 1 } } })]]);
    const r = await ADAPTERS.greenhouse.list(ref("greenhouse", "groww"));
    expect(r.complete).toBe(true);
    const j = r.jobs[0];
    expect(j.extId).toBe("5049076101");
    expect(j.locations).toContain("Bengaluru-VTP, India");
    expect(j.postedAt).toBe(Date.parse("2026-11-26T07:19:15-05:00"));
    expect(j.description).toBe("0-1 years experience. Java");
    expect(j.applyUrl).toBe("https://job-boards.eu.greenhouse.io/groww/jobs/5049076101#app");
    expect(j.team).toBe("Engineering");
  });
  it("404 for unknown boards throws (so discovery skips them)", async () => {
    mockFetch([[/greenhouse/, () => ({ status: 404, body: { status: 404, error: "Job not found" } })]]);
    await expect(ADAPTERS.greenhouse.list(ref("greenhouse", "nope"))).rejects.toThrow(/404/);
    expect((await probeSlug("greenhouse", "nope")).ok).toBe(false);
  });
});

describe("Lever", () => {
  it("parses lowercase state locations with country=IN, lists, createdAt", async () => {
    mockFetch([[/api\.lever\.co\/v0\/postings\/cred/, () => ({ body: [{
      additionalPlain: "", categories: { commitment: "full time", department: "Prefr", location: "tamil nadu", team: "collections", allLocations: ["tamil nadu"] },
      createdAt: 1787308401605, descriptionPlain: "prefr is a lending platform.\n", id: "af4cc539-ea8b-4405-8067-2d7d729c9759",
      lists: [{ text: "you should apply if you have/are:", content: "<div><li data-x=\"1\">2-4 years in collections</li></div>" }],
      text: "area collections manager chennai- flows", country: "IN", workplaceType: "onsite",
      hostedUrl: "https://jobs.lever.co/cred/af4cc539-ea8b-4405-8067-2d7d729c9759", applyUrl: "https://jobs.lever.co/cred/af4cc539-ea8b-4405-8067-2d7d729c9759/apply",
    }] })]]);
    const r = await ADAPTERS.lever.list(ref("lever", "cred"));
    const j = r.jobs[0];
    expect(j.locations).toEqual(["tamil nadu", "India"]);
    expect(j.postedAt).toBe(1787308401605);
    expect(j.description).toContain("2-4 years in collections");
    expect(j.applyUrl).toMatch(/\/apply$/);
  });
  it("unknown company → error", async () => {
    mockFetch([[/lever/, () => ({ status: 404, body: { ok: false, error: "Document not found" } })]]);
    expect((await probeSlug("lever", "nope")).ok).toBe(false);
  });
});

describe("Ashby", () => {
  it("parses secondary locations, address and remote flag", async () => {
    mockFetch([[/api\.ashbyhq\.com\/posting-api\/job-board\/ashby/, () => ({ body: { jobs: [{
      id: "7458d4e9", title: "Software Engineer", department: "Engineering", team: "APAC Engineering", employmentType: "FullTime",
      location: "Bengaluru", secondaryLocations: [{ location: "Hyderabad", address: { postalAddress: { addressCountry: "India" } } }],
      publishedAt: "2026-11-30T14:29:08.532+00:00", isListed: true, isRemote: false,
      address: { postalAddress: { addressCountry: "India", addressLocality: "Bengaluru" } },
      jobUrl: "https://jobs.ashbyhq.com/Ashby/7458d4e9", applyUrl: "https://jobs.ashbyhq.com/Ashby/7458d4e9/application",
      descriptionPlain: "Freshers welcome.",
    }, { id: "x", title: "Hidden", isListed: false, jobUrl: "https://x" }] } })]]);
    const r = await ADAPTERS.ashby.list(ref("ashby", "ashby"));
    expect(r.jobs).toHaveLength(1);
    expect(r.jobs[0].locations).toEqual(expect.arrayContaining(["Bengaluru", "Hyderabad", "India"]));
    expect(r.jobs[0].team).toBe("APAC Engineering");
  });
  it("unknown board → 'Not Found' text → error", async () => {
    mockFetch([[/ashby/, () => ({ status: 404, body: "Not Found" })]]);
    expect((await probeSlug("ashby", "nope")).ok).toBe(false);
  });
});

describe("SmartRecruiters", () => {
  it("paginates past 500 and only claims completeness when everything was fetched", async () => {
    const page = (offset: number, total: number) => ({
      offset, limit: 100, totalFound: total,
      content: Array.from({ length: Math.min(100, total - offset) }, (_, i) => ({
        id: String(744000164531899 + offset + i), name: "IN_RBIN_Software Engineer", releasedDate: "2026-12-01T11:11:37.312Z",
        location: { city: "Bengaluru", region: "Karnataka", country: "in", remote: false, fullLocation: "Bengaluru, Karnataka, India" },
        department: {}, ref: "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/x",
      })),
    });
    mockFetch([[/postings\?country=in&limit=100&offset=(\d+)/, (u) => ({ body: page(Number(u.match(/offset=(\d+)/)![1]), 702) })]]);
    const r = await ADAPTERS.smartrecruiters.list(ref("smartrecruiters", "BoschGroup"));
    expect(r.jobs).toHaveLength(702);
    expect(r.complete).toBe(true);
    expect(r.jobs[0].locations[0]).toBe("Bengaluru, Karnataka, India");

    mockFetch([[/postings\?/, (u) => ({ body: page(Number(u.match(/offset=(\d+)/)![1]), 1500) })]]);
    const big = await ADAPTERS.smartrecruiters.list(ref("smartrecruiters", "Huge"));
    expect(big.jobs).toHaveLength(1000);
    expect(big.complete).toBe(false); // never close jobs we didn't fetch
  });
  it("detail: sections, postingUrl, experience level", async () => {
    mockFetch([[/postings\/744000164531899$/, () => ({ body: {
      id: "744000164531899", postingUrl: "https://jobs.smartrecruiters.com/BoschGroup/744000164531899-x", applyUrl: "https://jobs.smartrecruiters.com/BoschGroup/744000164531899-x?oga=true",
      jobAd: { sections: {
        companyDescription: { text: "<p>Bosch India</p>" }, jobDescription: { text: "<p>Build&#xa0;things</p>" },
        qualifications: { text: "<ul><li>8-12 years in Production</li></ul>" }, additionalInformation: { text: "<p>SAP</p>" },
      } }, experienceLevel: { label: "Executive" },
    } })]]);
    const d = await ADAPTERS.smartrecruiters.fetchDetail!(ref("smartrecruiters", "BoschGroup"), { extId: "744000164531899", title: "x", locations: [], url: "u", postedAt: null });
    expect(d.description).toContain("8-12 years in Production");
    expect(d.description).toContain("Experience level: Executive");
    expect(d.url).toMatch(/jobs\.smartrecruiters\.com\/BoschGroup/);
  });
});

describe("Workday", () => {
  it("POSTs the search, pages, parses 'Posted N Days Ago' and multi-location", async () => {
    const calls = mockFetch([[/\/wday\/cxs\/adobe\/external_experienced\/jobs$/, (_u, init) => {
      const b = JSON.parse(String(init!.body));
      const posts = b.offset === 0
        ? Array.from({ length: 20 }, (_, i) => ({ title: `SDE ${i}`, externalPath: `/job/Noida/SDE_R${i}`, locationsText: i === 0 ? "2 Locations" : "Noida", postedOn: "Posted 4 Days Ago", bulletFields: [`R${i}`] }))
        : [{ title: "Last", externalPath: "/job/Bangalore/Last_R99", locationsText: "Bangalore", postedOn: "Posted Today" }];
      return { body: { total: 21, jobPostings: posts } };
    }]]);
    const r = await ADAPTERS.workday.list(ref("workday", "adobe", { host: "adobe.wd5.myworkdayjobs.com", tenant: "adobe", site: "external_experienced", pages: 3 }));
    expect(r.jobs).toHaveLength(21);
    expect(r.complete).toBe(false);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toMatchObject({ limit: 20, offset: 0, searchText: "" });
    expect(r.jobs[0].locations).toEqual([]); // "2 Locations" → resolved by detail
    expect(r.jobs[1].url).toBe("https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/Noida/SDE_R1");
    expect(r.jobs[1].applyUrl).toMatch(/\/apply$/);
  });
  it("detail: description, exact start date, country", async () => {
    mockFetch([[/\/job\/Noida\/Software-Development-Engineer-3_R173673$/, () => ({ body: { jobPostingInfo: {
      title: "Software Development Engineer 3", jobDescription: "<ul><li>5&#43; years of professional cloud engineering experience</li></ul>",
      location: "Noida", postedOn: "Posted 4 Days Ago", startDate: "2026-11-27", country: { descriptor: "India" },
    } } })]]);
    const d = await ADAPTERS.workday.fetchDetail!(ref("workday", "adobe", { host: "adobe.wd5.myworkdayjobs.com", tenant: "adobe", site: "external_experienced" }),
      { extId: "/job/Noida/Software-Development-Engineer-3_R173673", title: "x", locations: [], url: "u", postedAt: null });
    expect(d.description).toContain("5+ years of professional cloud engineering experience");
    expect(d.locations).toEqual(["Noida", "India"]);
    expect(d.postedAt).toBe(Date.parse("2026-11-27"));
  });
});

describe("Oracle Recruiting Cloud", () => {
  it("list with India locationId; detail adds flex 'Years' field", async () => {
    const calls = mockFetch([
      [/recruitingCEJobRequisitions\?/, () => ({ body: { items: [{ TotalJobsCount: 423, requisitionList: [{
        Id: "344213", Title: "Principal Network Developer", PostedDate: "2026-12-01", PrimaryLocation: "BENGALURU, KARNATAKA, India",
        PrimaryLocationCountry: "IN", ShortDescriptionStr: "Designs networks.", secondaryLocations: [],
      }] }] } })],
      [/recruitingCEJobRequisitionDetails/, () => ({ body: { items: [{
        Id: "344213", ExternalDescriptionStr: "Designs and develops advanced network systems.", ExternalQualificationsStr: "<p>Career Level - IC4</p>",
        ExternalResponsibilitiesStr: "<div>Lead incident response</div>", JobFunction: "Engineering Services",
        requisitionFlexFields: [{ Prompt: "Role", Value: "Individual Contributor" }, { Prompt: "Years", Value: "3 to 5+ years" }],
      }] } })],
    ]);
    const c = ref("oraclehcm", "oracle-india", { host: "eeho.fa.us2.oraclecloud.com", siteNumber: "CX_45001", locationId: "300000000106947" });
    const r = await ADAPTERS.oraclehcm.list(c);
    expect(calls[0].url).toContain("finder=findReqs;siteNumber=CX_45001,limit=50,offset=0,sortBy=POSTING_DATES_DESC,locationId=300000000106947");
    expect(r.jobs[0].url).toBe("https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_45001/job/344213");
    const d = await ADAPTERS.oraclehcm.fetchDetail!(c, r.jobs[0]);
    expect(d.description).toContain("Experience required: 3 to 5+ years.");
    expect(d.description).toContain("Career Level - IC4");
  });
});

describe("Amazon & Microsoft", () => {
  it("Amazon search.json", async () => {
    mockFetch([[/amazon\.jobs\/en\/search\.json/, () => ({ body: { hits: 1, jobs: [{
      id_icims: "10617521", title: "Software Development Engineer II, AB ESI", posted_date: "December 1, 2026", normalized_location: "Hyderabad, Telangana, IND",
      job_path: "/en/jobs/10617521/software-development-engineer-ii-ab-esi", description: "Build software.",
      basic_qualifications: "- 3+ years of non-internship professional software development experience<br/>- Experience programming with at least one language",
      preferred_qualifications: "- Bachelor's degree", url_next_step: "https://account.amazon.jobs/jobs/10617521/apply", team: { label: "no-team-listed" }, job_category: "Software Development",
    }] } })]]);
    const r = await ADAPTERS.amazon.list(ref("amazon", "amazon-india"));
    const j = r.jobs[0];
    expect(j.url).toBe("https://www.amazon.jobs/en/jobs/10617521/software-development-engineer-ii-ab-esi");
    expect(j.team).toBe("Software Development");
    expect(j.description).toContain("3+ years of non-internship");
    expect(j.postedAt).not.toBeNull();
  });
  it("Microsoft search + position_details", async () => {
    mockFetch([
      [/pcsx\/search/, () => ({ body: { status: 200, data: { positions: [{
        id: 1970393557106306, displayJobId: "200069046", name: "Software Engineer 2", locations: ["India, Telangana, Hyderabad", "India, Uttar Pradesh, Noida"],
        postedTs: 1796037723, department: "Software Engineering", positionUrl: "/careers/job/1970393557106306",
      }] } } })],
      [/pcsx\/position_details/, () => ({ body: { data: { jobDescription: "<b>Qualifications</b><ul><li>4+ years technical engineering experience</li></ul>" } } })],
    ]);
    const r = await ADAPTERS.microsoft.list(ref("microsoft", "microsoft-india"));
    const j = r.jobs[0];
    expect(j.postedAt).toBe(1796037723000);
    expect(j.url).toBe("https://apply.careers.microsoft.com/careers/job/1970393557106306");
    const d = await ADAPTERS.microsoft.fetchDetail!(ref("microsoft", "m"), j);
    expect(d.description).toContain("4+ years technical engineering experience");
  });
});
