import { htmlToText } from "../text";
import { Adapter, CompanyRef, FetchResult, HttpError, RawJob, httpJson, toMs } from "./types";

/* ------------------------------------------------------------------ */
/* Greenhouse — https://boards-api.greenhouse.io/v1/boards/{slug}/jobs  */
/* ------------------------------------------------------------------ */
type GhJob = {
  id: number; title: string; updated_at?: string; first_published?: string; absolute_url: string;
  location?: { name?: string }; content?: string; departments?: { name: string }[];
  offices?: { name?: string; location?: string }[];
};
const greenhouse: Adapter = {
  host: () => "boards-api.greenhouse.io",
  async list(c) {
    const d = await httpJson<{ jobs: GhJob[] }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(c.slug)}/jobs?content=true`);
    return {
      complete: true,
      jobs: (d.jobs || []).map((j) => ({
        extId: String(j.id),
        title: j.title,
        locations: [j.location?.name, ...(j.offices || []).map((o) => o.location || o.name)].filter(Boolean) as string[],
        url: j.absolute_url,
        applyUrl: j.absolute_url.includes("#") ? j.absolute_url : `${j.absolute_url}#app`,
        team: j.departments?.[0]?.name,
        description: htmlToText(j.content),
        postedAt: toMs(j.first_published) ?? toMs(j.updated_at),
      })),
    };
  },
};

/* ------------------------------------------------------------------ */
/* Lever — https://api.lever.co/v0/postings/{slug}?mode=json             */
/* ------------------------------------------------------------------ */
type LeverJob = {
  id: string; text: string; createdAt?: number; hostedUrl: string; applyUrl?: string;
  categories?: { location?: string; team?: string; department?: string; allLocations?: string[] };
  descriptionPlain?: string; additionalPlain?: string; lists?: { text: string; content: string }[];
  workplaceType?: string; country?: string;
};
const lever: Adapter = {
  host: (c) => (c.config.eu ? "api.eu.lever.co" : "api.lever.co"),
  async list(c) {
    const base = c.config.eu ? "https://api.eu.lever.co" : "https://api.lever.co";
    const d = await httpJson<LeverJob[]>(`${base}/v0/postings/${encodeURIComponent(c.slug)}?mode=json`);
    return {
      complete: true,
      jobs: (d || []).map((j) => {
        const lists = (j.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n\n");
        const locs = j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location];
        return {
          extId: j.id,
          title: j.text,
          locations: [...locs, j.workplaceType === "remote" ? "Remote" : undefined, j.country === "IN" ? "India" : undefined].filter(Boolean) as string[],
          url: j.hostedUrl,
          applyUrl: j.applyUrl || `${j.hostedUrl}/apply`,
          team: j.categories?.team || j.categories?.department,
          description: [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join("\n\n"),
          postedAt: toMs(j.createdAt),
        };
      }),
    };
  },
};

/* ------------------------------------------------------------------ */
/* Ashby — https://api.ashbyhq.com/posting-api/job-board/{slug}          */
/* ------------------------------------------------------------------ */
type AshbyJob = {
  id: string; title: string; location?: string; secondaryLocations?: { location: string }[];
  department?: string; team?: string; isListed?: boolean; publishedAt?: string; jobUrl: string; applyUrl?: string;
  descriptionPlain?: string; isRemote?: boolean;
  address?: { postalAddress?: { addressCountry?: string; addressLocality?: string } };
};
const ashby: Adapter = {
  host: () => "api.ashbyhq.com",
  async list(c) {
    const d = await httpJson<{ jobs: AshbyJob[] }>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(c.slug)}?includeCompensation=false`);
    return {
      complete: true,
      jobs: (d.jobs || []).filter((j) => j.isListed !== false).map((j) => ({
        extId: j.id,
        title: j.title,
        locations: [
          j.location, ...(j.secondaryLocations || []).map((s) => s.location),
          j.address?.postalAddress?.addressLocality, j.address?.postalAddress?.addressCountry,
          j.isRemote ? "Remote" : undefined,
        ].filter(Boolean) as string[],
        url: j.jobUrl,
        applyUrl: j.applyUrl || `${j.jobUrl}/application`,
        team: j.team || j.department,
        description: j.descriptionPlain || "",
        postedAt: toMs(j.publishedAt),
      })),
    };
  },
};

/* ------------------------------------------------------------------ */
/* SmartRecruiters — public postings API (India only)                   */
/* ------------------------------------------------------------------ */
type SrPosting = {
  id: string; name: string; releasedDate?: string; ref?: string;
  location?: { city?: string; region?: string; country?: string; remote?: boolean; fullLocation?: string };
  department?: { label?: string };
};
const smartrecruiters: Adapter = {
  host: () => "api.smartrecruiters.com",
  async list(c) {
    const out: RawJob[] = [];
    let total = 0;
    for (let offset = 0; offset < 1000; offset += 100) {
      const d = await httpJson<{ totalFound: number; content: SrPosting[] }>(
        `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(c.slug)}/postings?country=in&limit=100&offset=${offset}`,
      );
      for (const p of d.content || []) {
        out.push({
          extId: p.id,
          title: p.name,
          locations: [p.location?.fullLocation || [p.location?.city, p.location?.region, "India"].filter(Boolean).join(", "), p.location?.remote ? "Remote" : ""].filter(Boolean),
          // The job page has the "I'm interested" (apply) button. The direct apply link only comes with the details.
          url: `https://jobs.smartrecruiters.com/${c.slug}/${p.id}`,
          team: p.department?.label,
          postedAt: toMs(p.releasedDate),
          needsDetail: true,
        });
      }
      total = d.totalFound || 0;
      if (!d.content || d.content.length < 100 || out.length >= total) break;
    }
    return { jobs: out, complete: out.length >= total };
  },
  async fetchDetail(c, job) {
    type D = { jobAd?: { sections?: Record<string, { title?: string; text?: string }> }; applyUrl?: string; postingUrl?: string;
      experienceLevel?: { label?: string }; customField?: { fieldLabel?: string; valueLabel?: string }[] };
    const d = await httpJson<D>(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(c.slug)}/postings/${job.extId}`);
    const s = d.jobAd?.sections || {};
    const section = (k: string, head: string) => {
      const t = htmlToText(s[k]?.text);
      if (!t) return "";
      // Bosch & others put just the years of experience here ("3", "2-4")
      if (/^\d{1,2}(?:\s*[-–to]+\s*\d{1,2})?\s*\+?\s*(?:years?|yrs?)?\.?$/i.test(t)) return `Experience required: ${t.replace(/\s*(?:years?|yrs?)\.?$/i, "")} years.`;
      return `${head}\n${t}`;
    };
    const fields = (d.customField || [])
      .filter((f) => f.fieldLabel && f.valueLabel && /salary level|experience|seniority|career level|position type/i.test(f.fieldLabel))
      .map((f) => `${f.fieldLabel}: ${f.valueLabel}`);
    return {
      description: [
        section("jobDescription", "Job description"),
        section("qualifications", "Qualifications"),
        section("additionalInformation", "Additional information"),
        d.experienceLevel?.label ? `Experience level: ${d.experienceLevel.label}` : "",
        ...fields,
      ].filter(Boolean).join("\n\n"),
      url: d.postingUrl || job.url,
      applyUrl: d.applyUrl || job.applyUrl,
    };
  },
};

/* ------------------------------------------------------------------ */
/* Workday — {host}/wday/cxs/{tenant}/{site}/jobs  (POST)               */
/* config: { host, tenant, site, searchText?, pages? }                   */
/* ------------------------------------------------------------------ */
type WdPosting = { title: string; externalPath: string; locationsText?: string; postedOn?: string; bulletFields?: string[] };
export function parseWorkdayPostedOn(s: string | undefined, ref = Date.now()): number | null {
  if (!s) return null;
  const t = s.toLowerCase();
  if (t.includes("today")) return ref;
  if (t.includes("yesterday")) return ref - 86400_000;
  const m = t.match(/(\d+)\+?\s*days?/);
  if (m) return ref - (parseInt(m[1], 10) + (t.includes("+") ? 1 : 0)) * 86400_000;
  return null;
}
const workday: Adapter = {
  host: (c) => String(c.config.host),
  async list(c) {
    const { host, tenant, site } = c.config as { host: string; tenant: string; site: string };
    const pages = Number(c.config.pages || 3);
    const out: RawJob[] = [];
    for (let p = 0; p < pages; p++) {
      const d = await httpJson<{ total?: number; jobPostings?: WdPosting[] }>(`https://${host}/wday/cxs/${tenant}/${site}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appliedFacets: c.config.facets || {}, limit: 20, offset: p * 20, searchText: c.config.searchText || "" }),
      });
      for (const j of d.jobPostings || []) {
        const multi = /^\d+\s+locations?$/i.test(j.locationsText || "");
        out.push({
          extId: j.externalPath,
          title: j.title,
          locations: multi || !j.locationsText ? [] : [j.locationsText],
          url: `https://${host}/en-US/${site}${j.externalPath}`,
          applyUrl: `https://${host}/en-US/${site}${j.externalPath}/apply`,
          postedAt: parseWorkdayPostedOn(j.postedOn),
          needsDetail: true,
        });
      }
      if (!d.jobPostings || d.jobPostings.length < 20) break;
    }
    return { jobs: out, complete: false };
  },
  async fetchDetail(c, job) {
    const { host, tenant, site } = c.config as { host: string; tenant: string; site: string };
    type D = { jobPostingInfo?: { jobDescription?: string; location?: string; additionalLocations?: string[]; startDate?: string; country?: { descriptor?: string } } };
    const d = await httpJson<D>(`https://${host}/wday/cxs/${tenant}/${site}${job.extId}`);
    const i = d.jobPostingInfo || {};
    return {
      description: htmlToText(i.jobDescription),
      locations: [i.location, ...(i.additionalLocations || []), i.country?.descriptor].filter(Boolean) as string[],
      postedAt: toMs(i.startDate) ?? job.postedAt,
    };
  },
  // A closed Workday posting answers 404 ("not found: Job_Posting_Anchor_ID") — verified against live tenants.
  async isOpen(c, extId) {
    const { host, tenant, site } = c.config as { host: string; tenant: string; site: string };
    try {
      const d = await httpJson<{ jobPostingInfo?: { canApply?: boolean; posted?: boolean } }>(`https://${host}/wday/cxs/${tenant}/${site}${extId}`);
      if (d.jobPostingInfo?.canApply === false || d.jobPostingInfo?.posted === false) return false; // still reachable but no longer open
      return true;
    } catch (e) {
      if (e instanceof HttpError && (e.status === 404 || e.status === 410)) return false;
      return null;
    }
  },
};

/* ------------------------------------------------------------------ */
/* Oracle Recruiting Cloud (Oracle, JPMorgan, ...)                       */
/* config: { host, siteNumber, locationId? }                             */
/* ------------------------------------------------------------------ */
type OraReq = { Id: string; Title: string; PostedDate?: string; PrimaryLocation?: string; ShortDescriptionStr?: string; secondaryLocations?: { Name?: string }[] };
const oraclehcm: Adapter = {
  host: (c) => String(c.config.host),
  async list(c) {
    const { host, siteNumber, locationId } = c.config as { host: string; siteNumber: string; locationId?: string };
    const out: RawJob[] = [];
    for (let offset = 0; offset < 100; offset += 50) {
      const finder = `findReqs;siteNumber=${siteNumber},limit=50,offset=${offset},sortBy=POSTING_DATES_DESC${locationId ? `,locationId=${locationId}` : ""}`;
      const d = await httpJson<{ items: { requisitionList?: OraReq[] }[] }>(
        `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${encodeURIComponent(finder).replace(/%3B/g, ";").replace(/%2C/g, ",").replace(/%3D/g, "=")}`,
      );
      const list = d.items?.[0]?.requisitionList || [];
      for (const r of list) {
        out.push({
          extId: r.Id,
          title: r.Title,
          locations: [r.PrimaryLocation, ...(r.secondaryLocations || []).map((s) => s.Name)].filter(Boolean) as string[],
          url: `https://${host}/hcmUI/CandidateExperience/en/sites/${siteNumber}/job/${r.Id}`,
          applyUrl: `https://${host}/hcmUI/CandidateExperience/en/sites/${siteNumber}/job/${r.Id}/apply/email`,
          description: r.ShortDescriptionStr || "",
          postedAt: toMs(r.PostedDate),
          needsDetail: true,
        });
      }
      if (list.length < 50) break;
    }
    return { jobs: out, complete: false };
  },
  async fetchDetail(c, job) {
    const { host, siteNumber } = c.config as { host: string; siteNumber: string };
    type D = { items?: { ExternalDescriptionStr?: string; ExternalQualificationsStr?: string; ExternalResponsibilitiesStr?: string; Organization?: string;
      JobFunction?: string; requisitionFlexFields?: { Prompt?: string; Value?: string }[] }[] };
    const finder = `ById;Id="${job.extId}",siteNumber=${siteNumber}`;
    const d = await httpJson<D>(`https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=${encodeURIComponent(finder)}`);
    const i = d.items?.[0];
    if (!i) return {};
    const flex = (i.requisitionFlexFields || [])
      .filter((f) => f.Prompt && f.Value && /year|experience|level|grade/i.test(f.Prompt))
      .map((f) => `${/year/i.test(f.Prompt!) ? "Experience required" : f.Prompt}: ${f.Value}.`);
    return {
      description: [i.ExternalDescriptionStr, i.ExternalResponsibilitiesStr, i.ExternalQualificationsStr].map(htmlToText).concat(flex).filter(Boolean).join("\n\n") || job.description,
      team: i.Organization || i.JobFunction,
    };
  },
  // A closed requisition returns an empty items list for its Id — verified against live JPMorgan Chase data.
  async isOpen(c, extId) {
    const { host, siteNumber } = c.config as { host: string; siteNumber: string };
    const finder = `ById;Id="${extId}",siteNumber=${siteNumber}`;
    const d = await httpJson<{ items?: unknown[] }>(`https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?onlyData=true&finder=${encodeURIComponent(finder)}`);
    if (!Array.isArray(d.items)) return null;
    return d.items.length > 0;
  },
};

/* ------------------------------------------------------------------ */
/* Amazon — amazon.jobs search.json (India, newest first)               */
/* ------------------------------------------------------------------ */
type AmzJob = {
  id_icims: string; title: string; posted_date?: string; normalized_location?: string; location?: string; city?: string;
  job_path: string; description?: string; basic_qualifications?: string; preferred_qualifications?: string;
  url_next_step?: string; team?: { label?: string }; job_category?: string;
};
const amazon: Adapter = {
  host: () => "www.amazon.jobs",
  async list(c) {
    const out: RawJob[] = [];
    const extra = String(c.config.query || "");
    for (let offset = 0; offset < 200; offset += 100) {
      const d = await httpJson<{ jobs: AmzJob[] }>(
        `https://www.amazon.jobs/en/search.json?normalized_country_code%5B%5D=IND&sort=recent&result_limit=100&offset=${offset}${extra}`,
      );
      for (const j of d.jobs || []) {
        out.push({
          extId: j.id_icims,
          title: j.title,
          locations: [j.normalized_location || j.location || j.city || "India"],
          url: `https://www.amazon.jobs${j.job_path}`,
          applyUrl: j.url_next_step,
          team: j.team?.label && j.team.label !== "no-team-listed" ? j.team.label : j.job_category,
          description: [htmlToText(j.description), "Basic qualifications:\n" + htmlToText(j.basic_qualifications), "Preferred qualifications:\n" + htmlToText(j.preferred_qualifications)].join("\n\n"),
          postedAt: toMs(j.posted_date),
        });
      }
      if (!d.jobs || d.jobs.length < 100) break;
    }
    return { jobs: out, complete: false };
  },
  // Searching by the job id returns that job while it is open and zero hits once it is gone — verified live.
  async isOpen(c, extId) {
    const d = await httpJson<{ hits?: number; jobs?: { id_icims?: string }[] }>(
      `https://www.amazon.jobs/en/search.json?normalized_country_code%5B%5D=IND&result_limit=5&base_query=${encodeURIComponent(extId)}`,
    );
    if (d.jobs?.some((j) => String(j.id_icims) === extId)) return true;
    if (d.hits === 0 && Array.isArray(d.jobs) && d.jobs.length === 0) return false;
    return null;
  },
};

/* ------------------------------------------------------------------ */
/* Microsoft — apply.careers.microsoft.com (India, newest first)         */
/* ------------------------------------------------------------------ */
type MsPos = { id: number; name: string; locations?: string[]; standardizedLocations?: string[]; postedTs?: number; department?: string };
const microsoft: Adapter = {
  host: () => "apply.careers.microsoft.com",
  async list() {
    const out: RawJob[] = [];
    for (let start = 0; start < 50; start += 10) {
      const d = await httpJson<{ data?: { positions?: MsPos[] } }>(
        `https://apply.careers.microsoft.com/api/pcsx/search?domain=microsoft.com&query=&location=India&start=${start}&sort_by=timestamp`,
      );
      const list = d.data?.positions || [];
      for (const p of list) {
        out.push({
          extId: String(p.id),
          title: p.name,
          locations: p.locations || p.standardizedLocations || [],
          url: `https://apply.careers.microsoft.com/careers/job/${p.id}`,
          applyUrl: `https://apply.careers.microsoft.com/careers/job/${p.id}`,
          team: p.department,
          postedAt: toMs(p.postedTs),
          needsDetail: true,
        });
      }
      if (list.length < 10) break;
    }
    return { jobs: out, complete: false };
  },
  async fetchDetail(_c, job) {
    const d = await httpJson<{ data?: { jobDescription?: string } }>(
      `https://apply.careers.microsoft.com/api/pcsx/position_details?position_id=${job.extId}&domain=microsoft.com&hl=en`,
    );
    return { description: htmlToText(d.data?.jobDescription) };
  },
  // A closed position answers 404 "Position not found" — verified live.
  async isOpen(_c, extId) {
    try {
      const d = await httpJson<{ status?: number; data?: { id?: number } }>(
        `https://apply.careers.microsoft.com/api/pcsx/position_details?position_id=${extId}&domain=microsoft.com&hl=en`,
      );
      if (d.status === 404) return false;
      return d.data ? true : null;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return false;
      return null;
    }
  },
};

export const ADAPTERS: Record<string, Adapter> = {
  greenhouse, lever, ashby, smartrecruiters, workday, oraclehcm, amazon, microsoft,
};

/** Platforms whose list API leaves out (part of) the description, so each posting's details are fetched separately. */
export const DETAIL_ATS_LIST = Object.entries(ADAPTERS).filter(([, a]) => !!a.fetchDetail).map(([k]) => k);

export function getAdapter(ats: string): Adapter {
  const a = ADAPTERS[ats];
  if (!a) throw new Error(`No adapter for ${ats}`);
  return a;
}

/** Probe URLs used by discovery to check whether a slug exists on a platform. */
export async function probeSlug(ats: "greenhouse" | "lever" | "ashby" | "smartrecruiters", slug: string): Promise<{ ok: boolean; jobs: number }> {
  const c: CompanyRef = { id: 0, name: slug, ats, slug, config: {} };
  try {
    const r: FetchResult = await ADAPTERS[ats].list(c);
    return { ok: true, jobs: r.jobs.length };
  } catch {
    return { ok: false, jobs: 0 };
  }
}
