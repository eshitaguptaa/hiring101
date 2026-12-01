import { getDb } from "./db";
import { getSetting, setSetting } from "./settings";
import { requirementsFirst } from "./text";

/**
 * Gemini usage is split exactly as agreed:
 *   - FIT  (Flash-Lite): batch fit-scoring of new Radar postings
 *   - ATS  (Flash):      keyword-fix suggestions on the ATS Check page
 * Free-tier quotas are tracked locally and reset at midnight Pacific time.
 */

export type ModelRole = "fit" | "ats";

const API = "https://generativelanguage.googleapis.com/v1beta";

function key(): string | null {
  return process.env.GEMINI_API_KEY || null;
}

export function geminiConfigured() {
  return !!key();
}

function ptDay(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function dailyCap(role: ModelRole): number {
  return role === "fit" ? Number(process.env.GEMINI_FIT_DAILY_CAP || 450) : Number(process.env.GEMINI_ATS_DAILY_CAP || 18);
}
function rpm(role: ModelRole): number {
  return role === "fit" ? Number(process.env.GEMINI_FIT_RPM || 8) : Number(process.env.GEMINI_ATS_RPM || 4);
}

export function usageToday(role: ModelRole): number {
  const row = getDb().prepare("SELECT count FROM llm_usage WHERE day = ? AND model = ?").get(ptDay(), role) as { count: number } | undefined;
  return row?.count ?? 0;
}
function bumpUsage(role: ModelRole) {
  getDb().prepare("INSERT INTO llm_usage(day, model, count) VALUES(?, ?, 1) ON CONFLICT(day, model) DO UPDATE SET count = count + 1").run(ptDay(), role);
}
export function quotaLeft(role: ModelRole): number {
  return Math.max(0, dailyCap(role) - usageToday(role));
}

const recent: Record<ModelRole, number[]> = { fit: [], ats: [] };
async function waitForRpm(role: ModelRole) {
  for (;;) {
    const t = Date.now();
    recent[role] = recent[role].filter((x) => t - x < 60_000);
    if (recent[role].length < rpm(role)) {
      recent[role].push(t);
      return;
    }
    await new Promise((r) => setTimeout(r, 60_000 - (t - recent[role][0]) + 50));
  }
}

/** Picks the newest available Flash-Lite / Flash model unless pinned in .env. Cached for a day. */
export async function resolveModel(role: ModelRole): Promise<string> {
  const pinned = role === "fit" ? process.env.GEMINI_FIT_MODEL : process.env.GEMINI_ATS_MODEL;
  if (pinned) return pinned.replace(/^models\//, "");
  const cache = getSetting<{ fit?: string; ats?: string; at?: number }>("gemini_models", {});
  if (cache[role] && cache.at && Date.now() - cache.at < 86400_000) return cache[role]!;
  const fallback = role === "fit" ? "gemini-flash-lite-latest" : "gemini-flash-latest";
  try {
    const res = await fetch(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": key()! } });
    if (!res.ok) return cache[role] || fallback;
    const data = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
    const pick = (re: RegExp) =>
      (data.models || [])
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, ""))
        .map((n) => ({ n, m: n.match(re) }))
        .filter((x) => x.m)
        .sort((a, b) => parseFloat(b.m![1]) - parseFloat(a.m![1]))[0]?.n;
    const fit = pick(/^gemini-(\d+(?:\.\d+)?)-flash-lite$/) || "gemini-flash-lite-latest";
    const ats = pick(/^gemini-(\d+(?:\.\d+)?)-flash$/) || "gemini-flash-latest";
    setSetting("gemini_models", { fit, ats, at: Date.now() });
    return role === "fit" ? fit : ats;
  } catch {
    return cache[role] || fallback;
  }
}

export class QuotaError extends Error {}

export async function generateJson<T>(role: ModelRole, prompt: string, opts: { maxOutputTokens?: number; temperature?: number } = {}): Promise<T> {
  if (!key()) throw new Error("GEMINI_API_KEY is not set");
  if (quotaLeft(role) <= 0) throw new QuotaError(`Daily ${role} quota used up (resets at midnight Pacific = 1:30 PM IST)`);
  await waitForRpm(role);
  const model = await resolveModel(role);
  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: opts.temperature ?? 0.2,
      maxOutputTokens: opts.maxOutputTokens ?? 4096,
    },
  };
  bumpUsage(role);
  const post = (b: unknown) => fetch(`${API}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key()! },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(90_000),
  });
  // Keep "thinking" short so it doesn't eat the output budget; older models reject the field, so retry without it.
  let res = await post({ ...body, generationConfig: { ...body.generationConfig, thinkingConfig: { thinkingLevel: "low" } } });
  if (res.status === 400) {
    const errText = await res.text();
    if (/thinking/i.test(errText)) res = await post(body);
    else throw new Error(`Gemini 400: ${errText.slice(0, 300)}`);
  }
  if (res.status === 429) throw new QuotaError("Gemini rate limit hit (429)");
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  return parseLooseJson<T>(text);
}

export function parseLooseJson<T>(text: string): T {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.search(/[[{]/);
    const end = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1)) as T;
    throw new Error("Gemini returned invalid JSON");
  }
}

/* ------------------------------ Fit scoring ------------------------------ */

export type FitInput = { id: number; company: string; title: string; locations: string[]; description: string };
export type FitOutput = {
  id: number;
  fit: number;
  fresher_ok: boolean;
  min_years: number | null;
  experience_quote: string | null;
  batch_years: number[];
  must_have_skills: string[];
  nice_to_have_skills: string[];
  team: string | null;
  reason: string;
};

export type FitLimits = { batchYear: number; maxYears: number };

export function buildFitPrompt(profileSummary: string, jobs: FitInput[], lim: FitLimits = { batchYear: 2027, maxYears: 1 }): string {
  const blocks = jobs
    .map((j) => `### JOB ${j.id}\nCompany: ${j.company}\nTitle: ${j.title}\nLocation: ${j.locations.join("; ")}\n${requirementsFirst(j.description, 6000) || "(no description available)"}`)
    .join("\n\n");
  return `You screen job postings for an Indian B.Tech CSE fresher applying off-campus.

CANDIDATE:
${profileSummary}

Read each posting completely and literally. Requirements are usually under headings like "Basic/Minimum qualifications", "Requirements", "Eligibility", "Who you are", "What we're looking for" or "Preferred candidate profile".
For EACH job return one object:
- min_years: the minimum full-time years of experience the candidate MUST have, as a number, or null if the posting states none.
  * Count only required qualifications. Ignore anything under "Preferred / Nice to have / Good to have / Bonus" (when the posting also has a separate required list) and lines that say "preferred" or "a plus".
  * If several required lines state years, the candidate needs all of them: use the highest.
  * Alternatives ("2 years OR a bachelor's degree and 1 year", "Bachelor's degree, or 3+ years of experience") need only the easiest route for someone who will have a B.Tech: use that.
  * A range counts from its lower end ("3-5 years" is 3). Months count as fractions ("6 months" is 0.5). "Freshers", "0-2 years" or "no experience required" is 0.
  * Internships don't count as full-time years.
- experience_quote: the exact words from the posting that min_years is based on (max 25 words, copied verbatim), or null.
- fresher_ok: false ONLY if min_years is more than ${lim.maxYears}, the role is clearly senior/lead/manager, or the posting explicitly excludes freshers or ${lim.batchYear} graduates. If it doesn't mention experience or eligibility, return true. Never return false just because details are missing.
- fit: 0-100, how well the candidate fits (skills overlap, seniority, eligibility). If min_years is more than ${lim.maxYears}, fit must be below 40. If there is no description, score on the title and say so.
- batch_years: graduation years explicitly accepted, [] if not stated.
- must_have_skills: up to 10 concrete required skills/tools as short keywords (e.g. "Java", "REST APIs", "SQL", "Kubernetes").
- nice_to_have_skills: up to 8 preferred skills.
- team: team/product name if stated, else null.
- reason: max 18 words, why this score. Mention the experience requirement if there is one.

Return ONLY a JSON array: [{"id":number,"min_years":number|null,"experience_quote":string|null,"fresher_ok":boolean,"fit":number,"batch_years":number[],"must_have_skills":string[],"nice_to_have_skills":string[],"team":string|null,"reason":string}]

${blocks}`;
}

export async function scoreFitBatch(profileSummary: string, jobs: FitInput[], lim?: FitLimits): Promise<FitOutput[]> {
  if (!jobs.length) return [];
  const out = await generateJson<FitOutput[] | { jobs: FitOutput[] }>("fit", buildFitPrompt(profileSummary, jobs, lim), { maxOutputTokens: 700 * jobs.length + 500 });
  const arr = Array.isArray(out) ? out : out.jobs || [];
  return arr
    .filter((o) => o && typeof o.id === "number")
    .map((o) => ({
      id: o.id,
      fit: Math.max(0, Math.min(100, Math.round(Number(o.fit) || 0))),
      fresher_ok: !!o.fresher_ok,
      min_years: o.min_years == null || !Number.isFinite(Number(o.min_years)) ? null : Number(o.min_years),
      experience_quote: o.experience_quote ? String(o.experience_quote).slice(0, 300) : null,
      batch_years: Array.isArray(o.batch_years) ? o.batch_years.map(Number).filter(Boolean) : [],
      must_have_skills: (o.must_have_skills || []).map(String).slice(0, 10),
      nice_to_have_skills: (o.nice_to_have_skills || []).map(String).slice(0, 8),
      team: o.team ? String(o.team) : null,
      reason: String(o.reason || "").slice(0, 200),
    }));
}

/* ---------------------- ATS keyword-fix suggestions ---------------------- */

export type AtsSuggestion = {
  keyword: string;
  section: string;            // e.g. "Skills", "Projects — Payments app", "Experience — Internship"
  how: string;                // concrete wording suggestion
  evidence: "resume" | "none";// does the resume show related work?
};

export async function suggestKeywordFixes(resumeText: string, jdText: string, missing: string[]): Promise<AtsSuggestion[]> {
  if (!missing.length) return [];
  const prompt = `You are an ATS resume coach for an Indian fresher. The resume is missing these keywords from the job description: ${missing.join(", ")}.

For each missing keyword, say WHERE in this resume it belongs and HOW to phrase it — but ONLY if the resume shows related real work (same tech, a close equivalent, or an obvious use in a listed project/internship). If the resume shows no evidence, set evidence:"none" and how:"Only add if you have actually used it." Never invent experience, metrics or tools.

Return ONLY JSON: {"suggestions":[{"keyword":string,"section":string,"how":string,"evidence":"resume"|"none"}]}

RESUME:
${resumeText.slice(0, 6000)}

JOB DESCRIPTION:
${requirementsFirst(jdText, 6000)}`;
  const out = await generateJson<{ suggestions: AtsSuggestion[] }>("ats", prompt, { maxOutputTokens: 2500, temperature: 0.3 });
  return (out.suggestions || []).filter((s) => s && s.keyword).map((s) => ({
    keyword: String(s.keyword),
    section: String(s.section || "Skills"),
    how: String(s.how || ""),
    evidence: s.evidence === "resume" ? "resume" : "none",
  }));
}
