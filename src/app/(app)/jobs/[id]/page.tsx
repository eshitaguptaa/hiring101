import Link from "next/link";
import { notFound } from "next/navigation";
import { duplicatesOf, getJob } from "@/lib/jobs";
import { JobDetailClient } from "@/components/JobDetailClient";
import { Badges } from "@/components/JobCard";
import { postedTs } from "@/lib/format";
import { timeAgo } from "@/lib/text";

export const dynamic = "force-dynamic";

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const job = getJob(Number((await params).id));
  if (!job) notFound();
  const dups = duplicatesOf(job.id);
  const { description, ...feedJob } = job;
  const teamQuery = encodeURIComponent(`${job.company} ${job.team || ""} software engineer`.trim());

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/" className="text-sm text-muted hover:text-ink">← Radar</Link>
      <div className="card space-y-3 p-5">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-lg font-semibold">{job.company}</span>
          <span className="text-sm text-muted">posted {timeAgo(postedTs(job))} · first seen by Radar {timeAgo(job.detected_at)}</span>
        </div>
        <h1 className="h1">{job.title}</h1>
        <div className="text-sm text-muted">📍 {[...job.locations, ...dups.flatMap((d) => d.locations)].filter((v, i, a) => a.indexOf(v) === i).join(" · ") || "India"}</div>
        {job.closed_at && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
            ❌ This posting has been closed — it is no longer accepting applications.
          </div>
        )}
        <Badges j={feedJob} />
        {job.fit_reason && <p className="text-sm italic text-slate-600">{job.fit_reason}</p>}
        {job.rule_reasons.length > 0 && <p className="text-sm text-red-700">Filtered out because: {job.rule_reasons.join(" · ")}</p>}
        <div className="grid gap-3 border-t border-line pt-3 text-sm sm:grid-cols-3">
          <Fact k="Experience asked" v={job.exp_min == null ? "Not stated" : `${job.exp_min}+ years`} />
          <Fact k="Batches accepted" v={job.batch_years.length ? job.batch_years.join(", ") : "Not stated"} />
          <Fact k="Team" v={job.team || "Not stated"} />
          <Fact k="Must-have skills" v={job.must_skills?.join(", ") || "—"} />
          <Fact k="Nice-to-have" v={job.nice_skills?.join(", ") || "—"} />
          <Fact k="Fine print" v={job.dealbreakers.map((d) => d.label).join(" · ") || "Nothing unusual"} />
        </div>
        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          {!job.closed_at && <a className="btn-primary" href={job.apply_url || job.url} target="_blank" rel="noreferrer">📝 Open application form</a>}
          <a className="btn-ghost" href={job.url} target="_blank" rel="noreferrer">📄 Original posting</a>
          <a className="btn-ghost" href={`https://www.linkedin.com/search/results/people/?keywords=${teamQuery}`} target="_blank" rel="noreferrer">🔍 Find engineers on this team (LinkedIn)</a>
        </div>
      </div>

      <JobDetailClient job={feedJob} />

      <div className="card p-5">
        <div className="h2 mb-3">Job description</div>
        <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{description || "The board didn't provide a description — open the original posting."}</div>
      </div>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="text-xs text-muted">{k}</div>
      <div className="font-medium">{v}</div>
    </div>
  );
}
