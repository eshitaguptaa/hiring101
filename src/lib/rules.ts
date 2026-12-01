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

/** Minimum years of experience the posting asks for (lowest number found near "experience"). */
const WORD_NUMS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15 };
const WORD_RE = "one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen";

/** Lower-cases and rewrites the ways postings write years ("two or more years", "24 months", "3-5 yrs") into "N years". */
function normalizeExperienceText(text: string): string {
  return text.toLowerCase()
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/[–—−]/g, "-").replace(/[’‘`]/g, "'").replace(/\s*·\s*/g, "\n• ")
    .replace(new RegExp(`\\b(${WORD_RE})\\s+or\\s+more\\s+(?=years?|yrs?)`, "g"), (_m, w) => `${WORD_NUMS[w]}+ `)
    .replace(new RegExp(`\\b(${WORD_RE})\\b(?=\\s*(?:\\+|-|to)?\\s*(?:(?:${WORD_RE}|\\d{1,2})\\s*)?\\+?\\s*\\(?\\d*\\)?\\s*(?:years?|yrs?)\\b)`, "g"), (_m, w) => String(WORD_NUMS[w]))
    .replace(/\b(\d{1,2})\s*\(\s*\d{1,2}\s*\)\s*(?=years?|yrs?)/g, "$1 ") // "two (2) years" -> "2 (2) years" -> "2 years"
    .split("\n").map((ln) => (/experience|exp\b/.test(ln)
      ? ln.replace(/\b(\d{1,3})\s*\+?\s*months?\b/g, (_m, n) => `${Math.round((parseInt(n, 10) / 12) * 10) / 10} years`) : ln)).join("\n");
}

// Headings that start a "nice to have" part of the posting. Years asked for there don't decide eligibility.
const PREFERRED_HEAD = /^\s*(?:#+\s*)?(?!(?:preferred|desired) (?:candidate|profile|skills? (?:and|&) experience))(?:preferred|desired|desirable|nice[- ]to[- ]haves?|good[- ]to[- ]haves?|bonus(?: points)?|pluses|additional qualifications|preferred\/additional|it'?s a plus|what would make you stand out|extra credit)\b[^\n]{0,60}$/;
// Headings that start the required part again.
const REQUIRED_HEAD = /^\s*(?:#+\s*)?(?:basic|minimum|required|requirements?|must[- ]haves?|qualifications?|what you(?:'ll)? need|who you are|you have|what we(?:'re| are) looking for|eligibility|skills? (?:and|&) experience|experience)\b[^\n]{0,60}$/;
const PREFERRED_INLINE = /\b(?:preferred|is a plus|are a plus|a plus\b|nice to have|good to have|bonus|desirable|an advantage|added advantage|will be preferred|optional)\b/;
// Sentences about the company or the contract, not about you.
const NOT_ABOUT_YOU = /\b(?:years? (?:old|ago)|founded|since (?:19|20)\d\d|anniversary|history|legacy|our (?:company|clients|customers|team) (?:has|have)|we have (?:over|more than)|for over \d|serving|service bond|bond (?:period|of|for)|years? bond|service agreement|commitment period|warranty|tenure of|contract (?:of|for)|duration|course|degree program|\d-year degree|every \d)/;
const NUM_RE = "(\\d{1,2}(?:\\.\\d)?)";
const YEARS = "(?:years?|yrs?)\\b(?!\\s*(?:old|ago|of age))";

/** The years one requirement line asks for: the lower end of a range ("3-5 years" -> 3), or N in "N+ years". */
function yearsInItem(s: string): number | null {
  const range = s.match(new RegExp(`${NUM_RE}\\s*\\+?\\s*(?:-|to)\\s*${NUM_RE}\\s*\\+?\\s*${YEARS}`));
  if (range) return parseFloat(range[1]);
  const all = [...s.matchAll(new RegExp(`${NUM_RE}\\s*\\+?\\s*${YEARS}`, "g"))].map((m) => parseFloat(m[1]));
  if (!all.length) return null;
  // "10+ years in operations, or 5+ years in a related role": either one is enough
  return new RegExp(`\\bor\\s+(?:\\w+\\s+){0,3}${NUM_RE}\\s*\\+?\\s*${YEARS}`).test(s) ? Math.min(...all) : all[0];
}

/**
 * The minimum years of full-time experience a posting REQUIRES.
 * - Only the required part counts; "preferred / nice to have / a plus" sections and lines are ignored.
 * - When several required lines ask for years, you need all of them, so the highest one decides
 *   ("2+ years as data scientist" and "3+ years of SQL" means 3).
 * - Lines starting with "OR" are alternatives to the line before; the easiest alternative counts.
 * - Ranges count from their lower end, and "freshers / 0-2 years" means 0.
 */
export function extractMinExperience(text: string): number | null {
  if (!text) return null;
  const t = normalizeExperienceText(text);

  const ic = t.match(/career level\s*[-:]?\s*ic\s*(\d)/); // Oracle: IC1 entry, IC2 ~2 yrs, IC3+ senior
  const icYears = ic ? Math.max(0, (parseInt(ic[1], 10) - 1) * 2) : null;

  // Walk line by line, tracking whether we're inside a "preferred" section.
  type Item = { text: string; alt: boolean };
  const items: Item[] = [];
  let preferred = false;
  let prevMentionsExp = false;
  // Many Indian postings only have a "Preferred skills and qualifications" section; then that IS the requirements list.
  const hasRequiredPart = /^\s*(?:#+\s*)?(?:basic|minimum|required|requirements?|must[- ]haves?|what you(?:'ll)? need|eligibility)\b[^\n]{0,60}$/m.test(t);
  for (const rawLine of t.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const isHeading = line.length <= 70 && (/:\s*$/.test(line) || !/[.!?]$/.test(line)) && !/\d\s*\+?\s*(?:years?|yrs?)/.test(line);
    if (isHeading && PREFERRED_HEAD.test(line.replace(/:\s*$/, ""))) { preferred = hasRequiredPart; continue; }
    if (isHeading && REQUIRED_HEAD.test(line.replace(/:\s*$/, ""))) preferred = false;
    if (preferred) continue;
    // Inline "Preferred qualifications: 3+ years ..." on the same line.
    const head = line.match(/^([a-z /&'-]{3,40}):\s*(.+)$/);
    if (head && PREFERRED_HEAD.test(head[1])) continue;
    for (const piece of line.split(/(?<=[;•])\s*|(?<=\.)\s+(?=[a-z(•-])|(?<=[a-z.)])\s+-\s+(?=\d)/)) {
      const p = piece.replace(/^[•\-*\s]+/, "").trim();
      if (p) items.push({ text: p, alt: /^or\b/.test(p) });
    }
  }

  const groups: number[][] = [];
  for (const it of items) {
    const s = it.text;
    const mentionsExp = /experience|exp\b|work(?:ed|ing)? (?:in|with|on|as)|hands-on|track record|proven|expertise|exposure|professional|industry|background in|relevant/.test(s);
    const strong = new RegExp(`${NUM_RE}\\s*\\+\\s*${YEARS}|${NUM_RE}\\s*(?:-|to)\\s*${NUM_RE}\\s*${YEARS}|(?:more than|at least|minimum(?: of)?|min\\.?)\\s*${NUM_RE}\\s*\\+?\\s*${YEARS}`).test(s);
    const startsWithYears = new RegExp(`^(?:more than|at least|minimum|min\\.?|over)?\\s*${NUM_RE}\\s*\\+?\\s*${YEARS}`).test(s);
    const counts = mentionsExp || strong || (prevMentionsExp && startsWithYears);
    prevMentionsExp = mentionsExp && !/\d\s*\+?\s*(?:years?|yrs?)/.test(s); // a heading-like "Experience" line
    if (!counts) continue;
    if (NOT_ABOUT_YOU.test(s) && !/\b(?:you|candidate|applicant|require|must|minimum|need)/.test(s)) continue;
    if (PREFERRED_INLINE.test(s.replace(/\([^)]*\)/g, ""))) continue; // "(consumer internet is preferred)" is about the domain, not the years
    // Company history: "Amazon has spent more than 25 years inventing..."
    if (!mentionsExp && /\b(?:has|have) (?:spent|been|grown|built|served|existed)\b|\binventing\b|\bin business\b/.test(s)) continue;
    // "Bachelor's degree, or 3+ years of experience": the years replace a degree, which you'll have.
    if (new RegExp(`\\b(?:bachelor'?s?|degree|b\\.?\\s?tech|graduat\\w*)\\b[^.]{0,80},?\\s+or\\s+(?:equivalent\\s+)?${NUM_RE}\\s*\\+?\\s*${YEARS}`).test(s) && !/\band\b[^.]{0,40}\d\s*\+?\s*(?:years?|yrs?)/.test(s)) continue;
    // A route for diploma holders ("Diploma ... with min 8 years") doesn't apply to graduates.
    if (/^(?:or\s+)?diploma\b/.test(s)) continue;
    if (/intern(?:ship)?s?\b[^.]{0,30}\b(?:count|plus|welcome)/.test(s)) continue;
    const y = yearsInItem(s);
    if (y == null || y > 25) { if (it.alt && groups.length) groups[groups.length - 1].push(0); continue; }
    if (it.alt && groups.length) groups[groups.length - 1].push(y);
    else groups.push([y]);
  }
  // Explicit fresher wording wins over stray numbers ("freshers / 0-2 years").
  const fresher = /\b0\s*(?:-|to)\s*\d{1,2}\s*\+?\s*(?:years?|yrs?)\b/.test(t)
    || /\bfreshers?\s+(?:can|may|are)\s+(?:also\s+)?(?:apply|eligible|welcome)|\bno (?:prior )?experience (?:is )?(?:required|needed|necessary)/.test(t);
  if (fresher) return 0;
  const needs = groups.map((g) => Math.min(...g));
  if (icYears != null) needs.push(icYears);
  return needs.length ? Math.max(...needs) : null;
}

/** The posting's own line that states `years` of experience, to show next to the requirement. */
export function experienceEvidence(text: string, years: number): string | null {
  const n = String(years).replace(/\.0$/, "");
  const lines = (text || "").split(/\n|(?<=\.)\s+(?=[A-Z])/).map((l) => l.replace(/^[\s•·*-]+/, "").trim());
  const re = new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}\\s*\\+?\\s*(?:-|to)?\\s*\\d*\\s*\\+?\\s*(?:years?|yrs?)`, "i");
  const hit = lines.find((l) => re.test(l) && !/preferred|a plus|nice to have/i.test(l)) || lines.find((l) => re.test(l));
  return hit ? (hit.length > 220 ? hit.slice(0, 219) + "…" : hit) : null;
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

const OTHER_BRANCHES: [RegExp, string][] = [
  [/\beee\b|electrical(?: (?:and|&) electronics)?(?: engineering)?/i, "EEE"],
  [/\bece\b|\be\s?&\s?c\b|electronics(?: (?:and|&) (?:communication|telecommunication))?/i, "ECE"],
  [/\be\s?&\s?i\b|instrumentation/i, "E&I"],
  [/\bmech(?:anical)?\b/i, "Mechanical"],
  [/\bcivil\b/i, "Civil"],
  [/\bchemical\b/i, "Chemical"],
  [/\bmechatronics\b/i, "Mechatronics"],
  [/\bautomobile|automotive engineering\b/i, "Automobile"],
];
const CS_OK = /\bcomputer|\bcse?\b|\bc\.s\.|information (?:technology|science)|\bit\b|\bis\b|software|\bmca\b|data science|artificial intelligence|\bai\b|any (?:branch|discipline|stream|engineering|graduate)|all branches|related (?:field|discipline|branch|stream)|equivalent|stem\b|engineering degree\b|or similar/i;

/** "B.E/B.Tech in EEE/ECE/E&I" — a degree line that names branches and none of them is CS (or "related field"). */
export function branchOnly(text: string): string | null {
  for (const sentence of text.split(/\n|(?<=\.)\s+(?=[A-Z])/)) {
    if (!/\bb\.\s?e\b|\bbe\s*\/|\bb\.?\s?tech|\bbachelor|\bdegree\b|\bgraduat|\bdiploma\b/i.test(sentence)) continue;
    // Degrees in business, management, architecture etc. aren't an engineering-branch restriction.
    if (/business|management|commerce|finance|architecture|economics|mba\b/i.test(sentence)) continue;
    if (/^[\s•*-]*diploma\b/i.test(sentence) || /\bor\b[^.]{0,25}\d+\s*\+?\s*(?:years?|yrs?)/i.test(sentence)) continue; // a diploma route, or "or N years instead"
    const named = OTHER_BRANCHES.filter(([re]) => re.test(sentence)).map(([, n]) => n);
    if (named.length && !CS_OK.test(sentence)) return [...new Set(named)].join("/");
  }
  return null;
}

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
  // An employment bond, not "Master Service Agreements" or a bonds business.
  if (/\b(?:service|employment|training) bond\b|\bbond (?:period|of \d|for \d)|\d+[\s-]*(?:years?|months?)\s*(?:service\s*)?bond\b|(?:sign|execute)[^.\n]{0,30}\b(?:bond|service agreement)\b|service agreement (?:of|for) \d|surety|lock-?in period/i.test(t)) {
    out.push({ kind: "bond", label: "Service bond / agreement", blocking: !profile.acceptBond });
  }
  // "Master's degree required" — but not "Bachelor's or Master's required", and not words ending in "ms" ("programs ... required").
  const pg = t.match(/[^.\n]{0,80}\b(?:master'?s(?: degree)?|m\.\s?tech|mtech|m\.\s?s\.|ph\.?\s?d)\b[^.\n]{0,40}\b(?:required|mandatory|is a must)\b/i);
  if (pg && !/\b(?:bachelor'?s?|b\.?\s?tech|b\.?\s?e\b|undergraduate|graduate degree)\b[^.\n]{0,40}\bor\b/i.test(pg[0]) && !/\bor\s+(?:a\s+)?(?:bachelor|b\.?\s?tech)/i.test(pg[0])) {
    out.push({ kind: "degree", label: "Master's/PhD required", blocking: true });
  }
  const branches = branchOnly(t);
  if (branches) out.push({ kind: "degree", label: `Only ${branches} branches`, blocking: true });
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
  opts: { aiExpMin?: number | null } = {},
): RuleResult {
  const reasons: string[] = [];
  const isIndia = isIndiaLocation(job.locations) || (isRemoteOnly(job.locations) && /india/i.test(job.description.slice(0, 3000)));
  if (!isIndia) reasons.push("not in India");
  if (isIndia && !cityMatches(job.locations, profile.cities)) reasons.push("not in your cities");
  if (isRemoteOnly(job.locations) && !profile.acceptRemote) reasons.push("remote");
  const tc = titleCheck(job.title, profile);
  if (!tc.ok && tc.reason) reasons.push(tc.reason);

  // What Gemini read (checked against the posting's own words) beats the text rules; they're the fallback.
  const expMin = opts.aiExpMin != null && Number.isFinite(opts.aiExpMin) ? opts.aiExpMin : extractMinExperience(job.description);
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
