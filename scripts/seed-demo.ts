/**
 * Fills a throwaway database with realistic sample postings so you can see the UI
 * without waiting for real alerts:  DATABASE_PATH=data/demo.db npm run seed:demo
 * (never point this at your real database).
 */
import path from "node:path";

if (!process.env.DATABASE_PATH || !/demo/.test(process.env.DATABASE_PATH)) {
  process.env.DATABASE_PATH = path.join(process.cwd(), "data", "demo.db");
}

const now = Date.now();
const iso = (min: number) => new Date(now - min * 60_000).toISOString();
let round = 0;

const boards: Record<string, () => unknown> = {
  "boards-api.greenhouse.io": () => ({
    jobs: [
      { id: 101, title: "Software Engineer I (Backend)", absolute_url: "https://boards.greenhouse.io/demo/jobs/101", first_published: iso(round ? 3 : 4000),
        location: { name: "Bengaluru, India" }, departments: [{ name: "Payments Platform" }],
        content: "&lt;p&gt;We are hiring 2026 and 2027 batch graduates. 0-1 years of experience.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Java or Go&lt;/li&gt;&lt;li&gt;SQL, REST APIs&lt;/li&gt;&lt;li&gt;Data structures and algorithms&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;Preferred: Kafka, Docker, Kubernetes.&lt;/p&gt;" },
      ...(round ? [
        { id: 102, title: "Graduate Engineer Trainee — Off-campus 2027", absolute_url: "https://boards.greenhouse.io/demo/jobs/102", first_published: iso(9),
          location: { name: "Hyderabad, India" }, departments: [{ name: "Engineering" }],
          content: "&lt;p&gt;Off-campus hiring for 2027 graduates. Minimum CGPA 7.0, no active backlogs. 1-year service agreement.&lt;/p&gt;&lt;p&gt;Skills: Python, SQL, Linux, Git.&lt;/p&gt;" },
        { id: 103, title: "Senior Software Engineer", absolute_url: "https://boards.greenhouse.io/demo/jobs/103", first_published: iso(20),
          location: { name: "Bengaluru, India" }, content: "&lt;p&gt;6+ years&lt;/p&gt;" },
      ] : []),
    ],
  }),
  "api.lever.co": () => (round ? [
    { id: "lv-1", text: "SDE 1 - Frontend", createdAt: now - 45 * 60_000, hostedUrl: "https://jobs.lever.co/demo2/lv-1", applyUrl: "https://jobs.lever.co/demo2/lv-1/apply",
      categories: { location: "Pune, India", team: "Growth" }, descriptionPlain: "Freshers welcome. React, TypeScript, HTML/CSS, REST APIs. Next.js is a plus." },
    { id: "lv-2", text: "Software Engineer (2-4 years)", createdAt: now - 70 * 60_000, hostedUrl: "https://jobs.lever.co/demo2/lv-2",
      categories: { location: "Gurugram, India", team: "Core" }, descriptionPlain: "2-4 years of experience in Node.js." },
  ] : []),
  "www.amazon.jobs": () => ({
    jobs: [
      { id_icims: "990001", title: "Software Development Engineer I", posted_date: new Date(now - (round ? 25 : 3000) * 60_000).toDateString(), normalized_location: "Bengaluru, Karnataka, IND",
        job_path: "/en/jobs/990001/sde-i", description: "Join Amazon as a new grad SDE. Recent graduates welcome.",
        basic_qualifications: "- Bachelor's degree in computer science<br/>- Experience programming in Java, C++ or Python<br/>- Knowledge of data structures and algorithms",
        preferred_qualifications: "- AWS, distributed systems", url_next_step: "https://account.amazon.jobs/jobs/990001/apply", team: { label: "AWS Payments" } },
    ],
  }),
};

const origFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  const host = new URL(url).host;
  const f = boards[host];
  if (!f) return origFetch(input);
  const body = f();
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

async function main() {
  const { getDb } = await import("../src/lib/db");
  const { addCompany } = await import("../src/lib/seed");
  const { checkCompany } = await import("../src/lib/radar");
  const { createApplication } = await import("../src/lib/pipeline");
  const db = getDb();
  addCompany({ name: "Razorpay (demo)", ats: "greenhouse", slug: "demo" }, { isContact: false });
  addCompany({ name: "CRED (demo)", ats: "lever", slug: "demo2" });
  addCompany({ name: "Amazon", ats: "amazon", slug: "amazon-india" }, { isContact: true });
  db.prepare("UPDATE companies SET contact_name = 'Priya' WHERE slug = 'amazon-india'").run();
  for (round = 0; round < 2; round++) {
    for (const c of db.prepare("SELECT * FROM companies").all() as never[]) {
      const r = await checkCompany(c);
      console.log(`round ${round}: ${(c as { name: string }).name} → ${r.newJobs} new, ${r.alertable.length} alertable`);
    }
  }
  db.prepare("UPDATE jobs SET fit_score = 82, fit_reason = 'Java + DSA match; explicitly hires 2027 batch.', scored_at = ? WHERE ext_id = '101'").run(now);
  db.prepare("UPDATE jobs SET fit_score = 74, fit_reason = 'Fresher role, Python/SQL match; CGPA cutoff to check.', scored_at = ? WHERE ext_id = '102'").run(now);
  db.prepare("UPDATE jobs SET detected_at = ?, posted_at = ? WHERE ext_id = '990001'").run(now - 25 * 60_000, now - 25 * 60_000);
  db.prepare("INSERT INTO settings(key, value) VALUES('worker_heartbeat', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(Date.now()));
  db.prepare("UPDATE companies SET last_ok_at = ?, last_checked_at = ?").run(now, now);
  createApplication({ company: "Zepto", role: "SDE 1", stage: "oa", channel: "referral", posted_at: now - 5 * 3600_000 });
  createApplication({ company: "Groww", role: "Backend Engineer - Fresher", stage: "applied", channel: "direct", posted_at: now - 26 * 3600_000 });
  createApplication({ company: "PhonePe", role: "Software Engineer", stage: "technical", channel: "cold" });
  db.prepare("UPDATE applications SET applied_at = posted_at + 50*60000 WHERE posted_at IS NOT NULL").run();
  db.prepare("UPDATE applications SET next_step = 'HackerRank OA (90 min)', next_date = date('now') WHERE company = 'Zepto'").run();
  console.log("Demo data ready.");
}
void main();
