"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FeedJob } from "@/lib/radarData";
import { AtsResultView, type AtsResponse } from "./AtsResultView";
import { copyReferral } from "./JobCard";

export function JobDetailClient({ job }: { job: FeedJob }) {
  const router = useRouter();
  const [ats, setAts] = useState<AtsResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);

  async function runAts() {
    setBusy("ats"); setErr("");
    const r = await fetch("/api/ats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId: job.id }) });
    const d = await r.json();
    setBusy(null);
    if (!r.ok) return setErr(d.error);
    setAts(d);
  }
  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    await fetch(`/api/jobs/${job.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    setBusy(null);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-2 p-4">
        <button className="btn-primary" onClick={runAts} disabled={!!busy}>{busy === "ats" ? "Checking…" : "🎯 Run ATS check + fixes"}</button>
        {job.closed_at ? (
          job.status === "pipeline" ? <span className="chip bg-indigo-50 text-indigo-700">In your Pipeline</span> : <span className="chip bg-red-50 text-red-700">Closed</span>
        ) : job.status !== "pipeline" ? (
          <>
            <button className="btn-ghost" disabled={!!busy} onClick={() => act("pipeline", { stage: "applied" })}>✓ I applied</button>
            <button className="btn-ghost" disabled={!!busy} onClick={() => act("pipeline", { stage: "saved" })}>➕ Save to Pipeline</button>
          </>
        ) : <span className="chip bg-indigo-50 text-indigo-700">In your Pipeline</span>}
        <button className="btn-ghost" onClick={async () => { await copyReferral(job); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
          {copied ? "Copied ✓" : "👥 Copy referral ask"}
        </button>
        {job.status === "dismissed"
          ? <button className="btn-ghost" onClick={() => act("restore")}>Restore</button>
          : <button className="btn-danger ml-auto" onClick={() => act("dismiss", { reason: "Not interested" })}>Dismiss</button>}
        {err && <div className="w-full text-sm text-red-600">{err}</div>}
      </div>
      {ats && <AtsResultView data={ats} />}
    </div>
  );
}
