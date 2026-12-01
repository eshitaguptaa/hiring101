import Link from "next/link";
import { notFound } from "next/navigation";
import { duplicatesOf, getJob } from "@/lib/jobs";
import { loadJobDetailNow } from "@/lib/radar";
import { experienceEvidence, experienceLabel } from "@/lib/rules";
import { JobDetailClient } from "@/components/JobDetailClient";
import { Badges } from "@/components/JobCard";
import { FitRing, Icon, Monogram } from "@/components/ui";
import { postedTs } from "@/lib/format";
import { timeAgo } from "@/lib/text";

export const dynamic = "force-dynamic";

const PRI: Record<string, { label: string; cls: string } | undefined> = {
  red: { label: "Dream match", cls: "border-red-100 bg-red-50 text-red-700" },
  yellow: { label: "Good match", cls: "border-amber-100 bg-amber-50 text-amber-800" },
};

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  let job = getJob(id);
  if (!job) notFound();
  // Full posting not loaded yet (the job board's list only had a summary): fetch it now, then show the re-checked job.
  if (await loadJobDetailNow(id)) job = getJob(id)!;
  const dups = duplicatesOf(job.id);
  const { description, ...feedJob } = job;
  const places = [...job.locations, ...dups.flatMap((d) => d.locations)].filter((v, i, a) => a.indexOf(v) === i);
  const pri = job.closed_at ? undefined : PRI[job.priority || "white"];

  return (
    <div className="mx-auto max-w-[1120px] space-y-5">
      <Link href="/" className="inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-ink"><Icon name="arrowLeft" className="h-4 w-4" />Radar</Link>

      <section className="card p-6 md:p-7">
        <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
          <Monogram name={job.company} size="lg" />
          <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[14px]">
              <span className="font-semibold text-ink-2">{job.company}</span>
              {pri && <span className={`chip ${pri.cls}`}>{pri.label}</span>}
            </div>
            <h1 className="h1 mt-1.5 !text-[23px] sm:!text-[28px]">{job.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-muted">
              <span className="flex items-center gap-1.5"><Icon name="pin" className="h-4 w-4 text-faint" />{places.join(", ") || "India"}</span>
              <span className="flex items-center gap-1.5"><Icon name="clock" className="h-4 w-4 text-faint" />Posted {timeAgo(postedTs(job))}, seen by the radar {timeAgo(job.detected_at)}</span>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <div className="text-right text-[12px] leading-tight text-muted">Fit<br />score</div>
            <FitRing score={job.fit_score} size={56} />
          </div>
        </div>
        {job.closed_at && (
          <div className="mt-5 flex items-center gap-2 rounded-[10px] border border-red-200 bg-red-50 px-4 py-2.5 text-[13.5px] font-medium text-red-800">
            <Icon name="x" className="h-4 w-4" />This posting was taken down {timeAgo(job.closed_at)}. It no longer accepts applications.
          </div>
        )}
        <div className="mt-5"><Badges j={feedJob} /></div>
        {job.fit_reason && <p className="mt-3 max-w-[80ch] text-[14px] leading-relaxed text-ink-2">{job.fit_reason}</p>}
        {job.exp_min != null && (() => {
          const quote = job.ai_exp_quote || experienceEvidence(description || "", job.exp_min);
          return (
            <p className="mt-2 max-w-[80ch] text-[13.5px] leading-relaxed text-muted">
              <span className="font-semibold text-ink-2">{job.exp_min === 0 ? "Open to freshers" : experienceLabel(job.exp_min)}</span>
              {quote && <> · the posting says: <q className="italic">{quote}</q></>}
            </p>
          );
        })()}
        {job.rule_reasons.length > 0 && <p className="mt-2 text-[13.5px] text-red-700">Not in your matches because: {job.rule_reasons.join("; ")}</p>}
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          <section className="card">
            <div className="panel-head"><h2 className="h2">At a glance</h2></div>
            <dl className="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2">
              <Fact k="Experience asked" v={job.exp_min == null ? "Not stated" : `${job.exp_min}+ years`} />
              <Fact k="Batches accepted" v={job.batch_years.length ? job.batch_years.join(", ") : "Not stated"} />
              <Fact k="Team" v={job.team || "Not stated"} />
              <Fact k="Fine print" v={job.dealbreakers.map((d) => d.label).join("; ") || "Nothing unusual"} />
              <Fact k="Must-have skills" v={job.must_skills?.join(", ") || "Not extracted yet"} wide />
              <Fact k="Nice to have" v={job.nice_skills?.join(", ") || "Not extracted yet"} wide />
            </dl>
          </section>

          <div id="ats" />
          <JobDetailClient job={feedJob} slot="results" />

          <section className="card">
            <div className="panel-head"><h2 className="h2">Job description</h2></div>
            <div className="max-w-[78ch] whitespace-pre-wrap px-6 py-5 text-[14px] leading-[1.7] text-ink-2">{description || "The board didn't include a description. Open the original posting."}</div>
          </section>
        </div>

        <aside className="order-first space-y-4 lg:sticky lg:top-6 lg:order-none">
          <JobDetailClient job={feedJob} slot="actions" />
          <section className="card p-2">
            <LinkRow href={job.url} icon="file" label="Original posting" />
            <LinkRow href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${job.company} ${job.team || ""} software engineer`.trim())}`} icon="linkedin" label="Find engineers on this team" />
          </section>
        </aside>
      </div>
    </div>
  );
}

function Fact({ k, v, wide }: { k: string; v: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <dt className="text-[12.5px] text-muted">{k}</dt>
      <dd className="mt-0.5 text-[14px] font-medium text-ink">{v}</dd>
    </div>
  );
}

function LinkRow({ href, icon, label }: { href: string; icon: "file" | "linkedin"; label: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-[9px] px-3 py-2.5 text-[13.5px] text-ink-2 hover:bg-sunk hover:text-ink">
      <Icon name={icon} className="h-4 w-4 text-muted" /><span className="flex-1">{label}</span><Icon name="external" className="h-3.5 w-3.5 text-faint" />
    </a>
  );
}
