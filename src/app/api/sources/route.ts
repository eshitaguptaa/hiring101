import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { addCompany } from "@/lib/seed";

export const dynamic = "force-dynamic";

export function GET() {
  const db = getDb();
  const companies = db.prepare(`SELECT id, name, ats, slug, tier, is_contact, contact_name, muted, last_checked_at, last_ok_at, consecutive_failures, last_error,
      open_jobs, india_jobs, last_fresher_post_at, source, next_check_at,
      (SELECT COUNT(*) FROM jobs j WHERE j.company_id = companies.id AND j.rule_pass = 1 AND j.closed_at IS NULL) AS matches
    FROM companies ORDER BY is_contact DESC, matches DESC, india_jobs DESC, name`).all();
  const disc = db.prepare(`SELECT COUNT(*) total, SUM(CASE WHEN probed_at IS NOT NULL THEN 1 ELSE 0 END) probed,
      SUM(CASE WHEN result != 'not found' AND result IS NOT NULL THEN 1 ELSE 0 END) found FROM discovery_candidates`).get();
  return NextResponse.json({ companies, discovery: disc });
}

const ATS_RE: [RegExp, string, (m: RegExpMatchArray) => { slug: string; config?: Record<string, unknown> }][] = [
  [/boards(?:-api)?\.greenhouse\.io\/(?:v1\/boards\/)?([\w-]+)/i, "greenhouse", (m) => ({ slug: m[1] })],
  [/job-boards\.greenhouse\.io\/([\w-]+)/i, "greenhouse", (m) => ({ slug: m[1] })],
  [/jobs\.(eu\.)?lever\.co\/([\w.-]+)/i, "lever", (m) => ({ slug: m[2], config: m[1] ? { eu: true } : {} })],
  [/jobs\.ashbyhq\.com\/([\w.-]+)/i, "ashby", (m) => ({ slug: m[1] })],
  [/(?:jobs|careers)\.smartrecruiters\.com\/([\w-]+)/i, "smartrecruiters", (m) => ({ slug: m[1] })],
  [/([\w-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w-]+)/i, "workday",
    (m) => ({ slug: `${m[1]}-${m[3]}`.toLowerCase(), config: { host: `${m[1]}.${m[2]}.myworkdayjobs.com`, tenant: m[1], site: m[3], searchText: "India" } })],
];

/** Add by careers-page URL (auto-detects the platform) or queue company names for auto-discovery. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { lines?: string; isContact?: boolean };
  const lines = (b.lines || "").split(/\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2000);
  const db = getDb();
  let added = 0, queued = 0;
  const unknown: string[] = [];
  for (const line of lines) {
    const [nameOrUrl, maybeUrl] = line.split(/\s*[,|]\s*(?=https?:)/);
    const url = /^https?:/.test(nameOrUrl) ? nameOrUrl : maybeUrl;
    if (url) {
      const hit = ATS_RE.map(([re, ats, f]) => { const m = url.match(re); return m ? { ats, ...f(m) } : null; }).find(Boolean);
      if (!hit) { unknown.push(line); continue; }
      const name = /^https?:/.test(nameOrUrl) ? hit.slug.split("-")[0].replace(/^\w/, (c) => c.toUpperCase()) : nameOrUrl;
      const id = addCompany({ name, ats: hit.ats, slug: hit.slug, config: hit.config }, { isContact: b.isContact, source: "manual" });
      if (id) added++;
    } else {
      const r = db.prepare("INSERT OR IGNORE INTO discovery_candidates(name) VALUES(?)").run(line);
      queued += r.changes;
    }
  }
  return NextResponse.json({ added, queued, unknown });
}
