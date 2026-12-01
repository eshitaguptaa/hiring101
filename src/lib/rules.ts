import type { Profile } from "./settings";
import { keywordRegex } from "./text";

/**
 * Rule-based filtering. Runs instantly (no AI), so alerts never wait on Gemini.
 * Every function here is pure and unit-tested in tests/rules.test.ts.
 */

export const INDIA_CITIES = [
  "india", "bengaluru", "bangalore", "hyderabad", "secunderabad", "pune", "chennai", "mumbai", "navi mumbai", "thane",
  "gurugram", "gurgaon", "noida", "greater noida", "new delhi", "delhi", "ncr", "kolkata", "ahmedabad", "gandhinagar",
  "kochi", "cochin", "thiruvananthapuram", "trivandrum", "coimbatore", "jaipur", "chandigarh", "mohali", "indore",
  "bhubaneswar", "nagpur", "vadodara", "mysore", "mysuru", "mangalore", "mangaluru", "visakhapatnam", "vizag",
  "lucknow", "goa", "surat", "madurai", "vijayawada", "tiruchirappalli", "bhopal",
  // states / UTs (some boards only give the state)
  "karnataka", "telangana", "maharashtra", "tamil nadu", "kerala", "haryana", "uttar pradesh", "west bengal", "gujarat",
  "rajasthan", "andhra pradesh", "odisha", "punjab", "madhya pradesh", "bihar", "assam", "uttarakhand", "jharkhand",
];
const INDIA_RE = new RegExp(`(?<![a-z])(${INDIA_CITIES.join("|")})(?![a-z])`, "i");
const INDIA_CODE_RE = /(^|[\s,(])(IN|IND)([\s,)]|$)/; // "IN, TS, Hyderabad" / "Bengaluru, KA, IN"

export function isIndiaLocation(locations: string[]): boolean {
  return locations.some((l) => INDIA_RE.test(l) || (INDIA_CODE_RE.test(l) && !/united states|\busa?\b|indianapolis|indiana/i.test(l)));
}

export function isRemoteOnly(locations: string[]): boolean {
  return locations.length > 0 && locations.every((l) => /remote|anywhere/i.test(l) && !INDIA_RE.test(l));
}

export function cityMatches(locations: string[], cities: string[]): boolean {
  if (!cities.length) return true;
  const joined = locations.join(" | ").toLowerCase();
  const alias: Record<string, string[]> = {
    bengaluru: ["bangalore"], bangalore: ["bengaluru"], gurugram: ["gurgaon"], gurgaon: ["gurugram"],
    kochi: ["cochin"], thiruvananthapuram: ["trivandrum"], delhi: ["new delhi", "ncr", "noida", "gurugram", "gurgaon"],
  };
  return cities.some((c) => {
    const k = c.toLowerCase().trim();
    return [k, ...(alias[k] || [])].some((x) => joined.includes(x));
  }) || /remote/i.test(joined);
}

/** Returns a reason string when the title is out of scope, null when it's a match. */
export function titleCheck(title: string, profile: Profile): { ok: boolean; reason?: string; level?: number } {
  const t = ` ${title.toLowerCase()} `;
  if (!profile.includeInternships && /\bintern(ship)?\b|\bco-?op\b|apprentice/i.test(t)) {
    return { ok: false, reason: "internship" };
  }
  const forExclude = t.replace(/member of technical staff|technical staff/g, "mts");
  for (const kw of profile.excludeKeywords) {
    if (keywordRegex(kw.trim()).test(forExclude)) return { ok: false, reason: `title has “${kw.trim()}”` };
  }
  // Level markers: "SDE II", "Software Engineer 2", "L4", "Engineer III"
  const lvl = t.match(/\b(?:sde|swe|engineer|developer|analyst|scientist|mts|level|l)\s*[-–]?\s*(i{1,3}|iv|[1-6])\b/i);
  let level: number | undefined;
  if (lvl) {
    const raw = lvl[1].toLowerCase();
    level = { i: 1, ii: 2, iii: 3, iv: 4 }[raw] ?? parseInt(raw, 10);
    const isLPrefix = /\bl\s*[-–]?\s*[1-6]\b/i.test(lvl[0]) && !/level/i.test(lvl[0]);
    // Amazon/Google style "L3"/"L4" are entry levels; "SDE II"/"Engineer 2" are not.
    if (isLPrefix ? level >= 5 : level >= 2) return { ok: false, reason: `level ${lvl[1].toUpperCase()} role`, level };
  }
  const matched = profile.roleKeywords.some((kw) => keywordRegex(kw).test(t));
  if (!matched) return { ok: false, reason: "not a tech role you track" };
  return { ok: true, level };
}

const NUM = "(\\d{1,2}(?:\\.\\d)?)";
/** Minimum years of experience the posting asks for (lowest number found near "experience"). */
export function extractMinExperience(text: string): number | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/–|—/g, "-");
  if (/\b(fresher|freshers|new grad(uate)?s?|recent graduates?|0\s*-\s*1\s*(years?|yrs?))\b/.test(t)) {
    const m0 = t.match(/\b0\s*(?:-|to)\s*\d+\s*(?:\+\s*)?(?:years?|yrs?)/);
    if (m0) return 0;
  }
  const found: number[] = [];
  const ic = t.match(/career level\s*[-:]?\s*ic\s*(\d)/); // Oracle: IC1 entry, IC2 ~2 yrs, IC3+ senior
  if (ic) found.push(Math.max(0, (parseInt(ic[1], 10) - 1) * 2));
  const sentences = t.split(/(?<=[.;\n•])\s*/);
  let prevMentionsExp = false;
  for (const s of sentences) {
    const mentionsExp = /experience|exp\b|work(ed|ing)? in/.test(s);
    const strongRange = new RegExp(`${NUM}\\s*(?:-|to)\\s*${NUM}\\s*\\+?\\s*(?:years?|yrs?)\\b(?!\\s*(?:old|ago|of age))`).test(s)
      || new RegExp(`${NUM}\\s*\\+\\s*(?:years?|yrs?)\\b(?!\\s*(?:old|ago))`).test(s)
      // "more than 6 years", "at least 3 years", "minimum 2 years" — a requirement even without the word "experience"
      || new RegExp(`(?:more than|at least|minimum(?: of)?|min\\.?)\\s*${NUM}\\s*\\+?\\s*(?:years?|yrs?)\\b(?!\\s*(?:old|ago|of age|warranty))`).test(s);
    // the number may sit on the line after the "experience" heading (tables, bullet lists)
    const nearExp = mentionsExp || (prevMentionsExp && new RegExp(`^\\s*(?:more than|at least|minimum|min\\.?|over)?\\s*${NUM}\\s*\\+?\\s*(?:years?|yrs?)`).test(s));
    prevMentionsExp = mentionsExp;
    if (!nearExp && !strongRange) continue;
    if (/years? (old|ago)|history|founded|since \d{4}|anniversary/.test(s) && !/experience/.test(s)) continue;
    if (/intern(ship)?s? (experience )?(is|are|will be) (a )?plus|preferred qualifications/.test(s)) continue;
    const range = s.match(new RegExp(`${NUM}\\s*(?:-|to)\\s*${NUM}\\s*\\+?\\s*(?:years?|yrs?)`));
    if (range) { found.push(parseFloat(range[1])); continue; }
    const plus = s.match(new RegExp(`(?:more than|at least|minimum(?: of)?|min\\.?|over)?\\s*${NUM}\\s*\\+?\\s*(?:years?|yrs?)`));
    if (plus) found.push(parseFloat(plus[1]));
  }
  const sane = found.filter((n) => n >= 0 && n <= 25);
  return sane.length ? Math.min(...sane) : null;
}

/** Graduation batches mentioned, e.g. "2025/2026 batch", "class of 2027", "graduating in 2026". */
export function extractBatchYears(text: string): number[] {
  if (!text) return [];
  const years = new Set<number>();
  const t = text.replace(/–|—/g, "-");
  const groupRe = /((?:\b20[2-3]\d\b\s*(?:[,/&-]|and|or|&amp;)?\s*){1,5})\s*(?:batch(?:es)?|grads?\b|graduates?|graduating|pass[\s-]?outs?|passing out|passouts?)/gi;
  for (const m of t.matchAll(groupRe)) {
    for (const y of m[1].match(/20[2-3]\d/g) || []) years.add(parseInt(y, 10));
  }
  const ofRe = /(?:batch|class|graduat(?:ing|ion|e)|pass(?:ing)?[\s-]?out)\s*(?:year)?\s*(?:of|in|by|:|-)?\s*((?:\b20[2-3]\d\b\s*(?:[,/&]|and|or|-)?\s*){1,5})/gi;
  for (const m of t.matchAll(ofRe)) {
    for (const y of m[1].match(/20[2-3]\d/g) || []) years.add(parseInt(y, 10));
  }
  return [...years].sort();
}

/** How many years of experience a posting may ask for and still count as eligible (Settings → Eligibility). */
export function maxExperience(profile: Pick<Profile, "maxExperienceYears">): number {
  const v = Number(profile.maxExperienceYears);
  return Number.isFinite(v) && v >= 0 ? v : 1;
}
export const experienceLabel = (years: number) => `Needs ${years}+ yrs`;

export type Dealbreaker = { kind: "cgpa" | "percentage" | "backlogs" | "bond" | "degree" | "shift" | "batch" | "experience" | "relocation"; label: string; blocking: boolean };

export function extractDealbreakers(text: string, profile: Profile, batchYears: number[], expMin: number | null): Dealbreaker[] {
  const out: Dealbreaker[] = [];
  const t = (text || "").replace(/–|—/g, "-");

  const cg = t.match(/(?:cgpa|gpa|cpi)\s*(?:of|:)?\s*(?:at least|minimum(?: of)?|min\.?|above|>=?|≥|greater than)?\s*(\d{1,2}(?:\.\d{1,2})?)/i)
    || t.match(/(\d{1,2}(?:\.\d{1,2})?)\s*(?:\/\s*10\s*)?(?:cgpa|gpa|cpi)/i);
  if (cg) {
    const v = parseFloat(cg[1]);
    if (v >= 5 && v <= 10) {
      const blocking = profile.cgpa != null && profile.cgpa < v;
      out.push({ kind: "cgpa", label: `CGPA ≥ ${v}`, blocking });
    }
  }
  const pct = t.match(/(\d{2})\s*%\s*(?:or above|and above|or more|throughout|aggregate|in (?:all|10th|12th|academics|graduation))/i)
    || t.match(/(?:minimum|at least|min\.?)\s*(?:of\s*)?(\d{2})\s*%/i);
  if (pct) {
    const v = parseInt(pct[1], 10);
    if (v >= 50 && v <= 95) out.push({ kind: "percentage", label: `${v}% academic cutoff`, blocking: profile.percentage != null && profile.percentage < v });
  }
  if (/no (?:active |standing |current )?backlogs?|backlogs? (?:are )?not allowed|zero backlogs?/i.test(t)) {
    out.push({ kind: "backlogs", label: "No active backlogs", blocking: profile.hasActiveBacklogs });
  }
  if (/service (?:agreement|bond)|\bbond\b|surety|lock-?in period/i.test(t)) {
    out.push({ kind: "bond", label: "Service bond / agreement", blocking: !profile.acceptBond });
  }
  if (/(master'?s|m\.?\s?tech|m\.?s\.?|ph\.?\s?d)[^.\n]{0,40}(required|mandatory|is a must)/i.test(t)) {
    out.push({ kind: "degree", label: "Master's/PhD required", blocking: true });
  }
  if (/night shifts?|rotational shifts?|24\s*[x×*]\s*7 (?:shift|support)/i.test(t)) {
    out.push({ kind: "shift", label: "Night/rotational shifts", blocking: false });
  }
  if (batchYears.length && !batchYears.includes(profile.batchYear)) {
    out.push({ kind: "batch", label: `Only ${batchYears.join("/")} batch`, blocking: true });
  }
  if (expMin != null && expMin > maxExperience(profile)) {
    out.push({ kind: "experience", label: experienceLabel(expMin), blocking: true });
  }
  return out;
}

const NEWGRAD_RE = /\b(new grad(uate)?s?|university grad(uate)?s?|campus hir(e|ing)|off[\s-]?campus|graduate (engineer|trainee|program(me)?)|early careers?|entry[\s-]level|freshers?|recent graduates?|20(2[5-9]|3\d) (batch|graduates|pass[\s-]?outs?)|class of 20(2[5-9]|3\d))\b/i;
export function isNewGradPosting(title: string, text: string): boolean {
  return NEWGRAD_RE.test(title) || NEWGRAD_RE.test((text || "").slice(0, 4000));
}

const GHOST_TITLE_RE = /talent (pool|community|network|pipeline)|general application|future (opportunities|openings)|evergreen|expression of interest|always hiring|open application/i;
export function isGhostPosting(title: string, postedAt: number | null, ref = Date.now()): boolean {
  if (GHOST_TITLE_RE.test(title)) return true;
  if (postedAt && ref - postedAt > 60 * 86400_000) return true;
  return false;
}

export type RuleResult = {
  pass: boolean;
  isIndia: boolean;
  reasons: string[];
  expMin: number | null;
  batchYears: number[];
  eligible: "yes" | "no" | "unknown";
  dealbreakers: Dealbreaker[];
  isNewGrad: boolean;
  isGhost: boolean;
};

export function evaluateJob(
  job: { title: string; locations: string[]; description: string; postedAt: number | null },
  profile: Profile,
  ref = Date.now(),
): RuleResult {
  const reasons: string[] = [];
  const isIndia = isIndiaLocation(job.locations) || (isRemoteOnly(job.locations) && /india/i.test(job.description.slice(0, 3000)));
  if (!isIndia) reasons.push("not in India");
  if (isIndia && !cityMatches(job.locations, profile.cities)) reasons.push("not in your cities");
  if (isRemoteOnly(job.locations) && !profile.acceptRemote) reasons.push("remote");
  const tc = titleCheck(job.title, profile);
  if (!tc.ok && tc.reason) reasons.push(tc.reason);

  const expMin = extractMinExperience(job.description);
  const batchYears = extractBatchYears(`${job.title}\n${job.description}`);
  const dealbreakers = extractDealbreakers(job.description, profile, batchYears, expMin);
  const isNewGrad = isNewGradPosting(job.title, job.description);
  const isGhost = isGhostPosting(job.title, job.postedAt, ref);
  if (isGhost) reasons.push("ghost/evergreen posting");

  let eligible: RuleResult["eligible"] = "unknown";
  if (dealbreakers.some((d) => d.blocking)) eligible = "no";
  else if (batchYears.includes(profile.batchYear) || (expMin != null && expMin <= maxExperience(profile)) || isNewGrad) eligible = "yes";
  if (eligible === "no") reasons.push(...dealbreakers.filter((d) => d.blocking).map((d) => d.label));

  return { pass: reasons.length === 0, isIndia, reasons, expMin, batchYears, eligible, dealbreakers, isNewGrad, isGhost };
}

/** Cheap pre-check on list data (before fetching a full description). */
export function quickPrefilter(title: string, locations: string[], profile: Profile): boolean {
  const india = isIndiaLocation(locations) || isRemoteOnly(locations) || locations.length === 0;
  return india && titleCheck(title, profile).ok;
}

export type Priority = "red" | "yellow" | "white";
export function computePriority(
  args: { isContact: boolean; isNewGrad: boolean; fit: number | null; eligible: string },
  alerts: { redMinFit: number; yellowMinFit: number },
): Priority {
  const { isContact, isNewGrad, fit, eligible } = args;
  if (eligible === "no") return "white";
  if (isContact && (fit == null || fit >= alerts.redMinFit)) return "red";
  if (isNewGrad && fit != null && fit >= alerts.redMinFit) return "red";
  if (fit == null || fit >= alerts.yellowMinFit) return "yellow";
  return "white";
}
