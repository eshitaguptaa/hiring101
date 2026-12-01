import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getJob } from "@/lib/jobs";
import { getResume } from "@/lib/resume";
import { getProfile } from "@/lib/settings";
import { scoreAts, skillsFromJd } from "@/lib/ats";
import { extractBatchYears, extractDealbreakers, extractMinExperience } from "@/lib/rules";
import { geminiConfigured, scoreFitBatch, suggestKeywordFixes, type AtsSuggestion } from "@/lib/gemini";
import { profileSummary } from "@/lib/radar";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { jobId?: number; jd?: string; label?: string; suggest?: boolean };
  const resume = getResume();
  if (!resume) return NextResponse.json({ error: "Upload your resume PDF first." }, { status: 400 });
  const profile = getProfile();

  let jdText = "";
  let must: string[] = [];
  let nice: string[] = [];
  let dealbreakers;
  let label = body.label || "Pasted job description";
  const job = body.jobId ? getJob(body.jobId) : null;
  const warnings: string[] = [];

  if (job) {
    jdText = job.description || "";
    label = `${job.company} — ${job.title}`;
    must = job.must_skills || [];
    nice = job.nice_skills || [];
    dealbreakers = job.dealbreakers;
  } else {
    jdText = (body.jd || "").trim();
    if (jdText.length < 80) return NextResponse.json({ error: "Paste the full job description." }, { status: 400 });
    const local = skillsFromJd(jdText);
    must = local.must;
    nice = local.nice;
    const years = extractBatchYears(jdText);
    dealbreakers = extractDealbreakers(jdText, profile, years, extractMinExperience(jdText));
    if (geminiConfigured()) {
      try {
        const [r] = await scoreFitBatch(profileSummary(), [{ id: 1, company: "", title: label, locations: [], description: jdText }]);
        if (r?.must_have_skills.length) { must = r.must_have_skills; nice = r.nice_to_have_skills; }
      } catch (e) { warnings.push(`Gemini skill extraction skipped: ${(e as Error).message}`); }
    }
  }

  const result = scoreAts({ resumeText: resume.text, parse: resume.parse, mustSkills: must, niceSkills: nice, dealbreakers: dealbreakers || [], profile });

  let suggestions: AtsSuggestion[] = [];
  const missing = [...result.mustMissing, ...result.niceMissing].slice(0, 10);
  if (body.suggest !== false && missing.length) {
    if (!geminiConfigured()) warnings.push("Add GEMINI_API_KEY to get “where to add it” suggestions.");
    else {
      try { suggestions = await suggestKeywordFixes(resume.text, jdText, missing); }
      catch (e) { warnings.push(`Suggestions unavailable: ${(e as Error).message}`); }
    }
  }

  const db = getDb();
  db.prepare("INSERT INTO ats_checks(job_id, label, result, created_at) VALUES(?, ?, ?, ?)")
    .run(job?.id ?? null, label, JSON.stringify({ result, suggestions }), Date.now());
  if (job) db.prepare("UPDATE jobs SET ats_score = ?, ats_verdict = ?, ats_missing = ? WHERE id = ?").run(result.score, result.verdict, JSON.stringify(missing), job.id);

  return NextResponse.json({ label, result, suggestions, parse: resume.parse, warnings });
}

export function GET() {
  const rows = getDb().prepare("SELECT id, job_id, label, result, created_at FROM ats_checks ORDER BY created_at DESC LIMIT 15").all() as { id: number; job_id: number | null; label: string; result: string; created_at: number }[];
  return NextResponse.json(rows.map((r) => ({ ...r, result: JSON.parse(r.result) })));
}
