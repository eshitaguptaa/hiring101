"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FeedJob } from "@/lib/radarData";
import { AtsResultView, type AtsResponse } from "./AtsResultView";
import { copyReferral } from "./JobCard";
import { Icon } from "./ui";

/** `actions`: the sticky panel beside the job. `results`: the ATS check in the main column. */
export function JobDetailClient({ job, slot }: { job: FeedJob; slot: "actions" | "results" }) {
  return slot === "actions" ? <Actions job={job} /> : <AtsPanel job={job} />;
}

function Actions({ job }: { job: FeedJob }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const inPipeline = job.status === "pipeline";

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    await fetch(`/api/jobs/${job.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    setBusy(null);
    router.refresh();
  }

  return (
    <section className="card space-y-2 p-4">
      {!job.closed_at && (
        <a className="btn-primary h-10 w-full text-[14px]" href={job.apply_url || job.url} target="_blank" rel="noreferrer">Open application form<Icon name="external" className="h-4 w-4 opacity-80" /></a>
      )}
      {inPipeline ? (
        <div className="flex items-center justify-center gap-1.5 rounded-[9px] bg-brand-soft py-2 text-[13px] font-medium text-brand-deep"><Icon name="check" className="h-4 w-4" strokeWidth={2.2} />In your pipeline</div>
      ) : !job.closed_at ? (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost" disabled={!!busy} onClick={() => act("pipeline", { stage: "applied" })}><Icon name="check" className="h-3.5 w-3.5" />I applied</button>
          <button className="btn-ghost" disabled={!!busy} onClick={() => act("pipeline", { stage: "saved" })}><Icon name="bookmark" className="h-3.5 w-3.5" />Save</button>
        </div>
      ) : null}
      <button className="btn-ghost w-full" onClick={async () => { await copyReferral(job); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
        <Icon name={copied ? "check" : "copy"} className="h-3.5 w-3.5" />{copied ? "Copied to clipboard" : "Copy referral request"}
      </button>
      <div className="border-t border-line pt-2">
        {job.status === "dismissed"
          ? <button className="btn-quiet w-full" onClick={() => act("restore")}>Restore to the radar</button>
          : <button className="btn-quiet w-full hover:!text-red-700" onClick={() => act("dismiss", { reason: "Not interested" })}>Dismiss this job</button>}
      </div>
    </section>
  );
}

function AtsPanel({ job }: { job: FeedJob }) {
  const [ats, setAts] = useState<AtsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function runAts() {
    setBusy(true); setErr("");
    const r = await fetch("/api/ats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId: job.id }) });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(d.error);
    setAts(d);
  }

  return (
    <section className="space-y-4">
      <div className="card flex flex-wrap items-center gap-4 p-5">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand"><Icon name="target" className="h-5 w-5" /></span>
        <div className="min-w-[220px] flex-1">
          <h2 className="h2">Will your resume pass this job&apos;s ATS?</h2>
          <p className="text-[13px] text-muted">
            {job.ats_score != null ? <>Last check: <b className="text-ink">{job.ats_score}</b>, {job.ats_verdict?.toLowerCase()}. Run it again for keyword fixes.</> : "Scores your resume against this posting and shows which keywords to add where."}
          </p>
        </div>
        <button className="btn-primary" onClick={runAts} disabled={busy}>{busy ? "Checking…" : ats ? "Check again" : "Run ATS check"}</button>
        {err && <div className="w-full text-[13px] text-red-600">{err}</div>}
      </div>
      {ats && <AtsResultView data={ats} />}
    </section>
  );
}
