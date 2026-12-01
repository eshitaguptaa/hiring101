"use client";
import { useEffect, useState } from "react";
import { AtsResultView, type AtsResponse } from "./AtsResultView";
import type { ParseReport } from "@/lib/ats";
import { timeAgo } from "@/lib/text";
import { Icon, PageHeader } from "./ui";

type ResumeInfo = { file_name: string; uploaded_at: number; parse: ParseReport; preview: string; rescored?: number } | null;

export function ResumeUploader({ onChange }: { onChange?: (r: ResumeInfo) => void }) {
  const [info, setInfo] = useState<ResumeInfo>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => { fetch("/api/resume").then((r) => r.json()).then((d) => { setInfo(d); setLoaded(true); onChange?.(d); }); }, [onChange]);

  async function upload(file: File) {
    if (file.type !== "application/pdf") return setErr("That isn't a PDF. Export your resume as PDF first.");
    setBusy(true); setErr(""); setMsg("");
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/resume", { method: "POST", body: fd });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(d.error);
    setInfo(d); onChange?.(d);
    setMsg(`Saved. ATS scores re-checked for ${d.rescored} recent matches.`);
  }

  const score = info?.parse.score;
  return (
    <section className="card"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) void upload(f); }}>
      <div className={`flex flex-wrap items-center gap-4 p-5 transition-colors ${drag ? "bg-brand-soft" : ""}`}>
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-[11px] ${info ? "bg-brand-soft text-brand" : "bg-sunk text-faint ring-1 ring-line"}`}><Icon name="file" className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="h2">Your resume</h2>
          <p className="truncate text-[13px] text-muted">
            {!loaded ? "Loading…" : info ? <>{info.file_name}, uploaded {timeAgo(info.uploaded_at)}</> : "Export your resume from Overleaf as a PDF, then drop it here."}
          </p>
        </div>
        {score != null && (
          <div className="text-right">
            <div className={`display num text-[22px] font-semibold leading-none ${score >= 80 ? "text-brand" : score >= 60 ? "text-amber-700" : "text-red-700"}`}>{score}</div>
            <div className="mt-1 text-[11.5px] text-muted">readability</div>
          </div>
        )}
        <label className={`${info ? "btn-ghost" : "btn-primary"} cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
          <Icon name="upload" className="h-3.5 w-3.5" />{busy ? "Reading PDF…" : info ? "Replace PDF" : "Upload PDF"}
          <input type="file" accept="application/pdf" className="sr-only" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
      </div>
      {(err || msg) && <div className={`border-t border-line px-5 py-2.5 text-[13px] ${err ? "text-red-700" : "text-emerald-700"}`}>{err || msg}</div>}
      {info && (
        <details className="group border-t border-line">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-5 py-3 text-[13px] font-medium text-muted hover:text-ink">
            <Icon name="arrowRight" className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />What the ATS sees (extracted text)
          </summary>
          <pre className="mx-5 mb-5 max-h-72 overflow-auto whitespace-pre-wrap rounded-[10px] bg-sunk p-4 font-mono text-[12px] leading-relaxed text-ink-2 ring-1 ring-line">{info.preview}</pre>
        </details>
      )}
    </section>
  );
}

export function AtsClient() {
  const [jd, setJd] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<AtsResponse | null>(null);
  const [history, setHistory] = useState<{ id: number; label: string; created_at: number; result: { result: AtsResponse["result"] } }[]>([]);
  useEffect(() => { fetch("/api/ats").then((r) => r.json()).then(setHistory); }, [res]);

  async function run() {
    setBusy(true); setErr("");
    const r = await fetch("/api/ats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jd, label: label || undefined }) });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(d.error);
    setRes(d);
  }
  const short = jd.trim().length < 80;

  return (
    <div className="mx-auto max-w-[1120px] space-y-6">
      <PageHeader title="ATS Check" sub="Will your resume get past the filter? A score, a verdict, and which keywords to add where." />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          <ResumeUploader />
          <section className="card">
            <div className="panel-head">
              <h2 className="h2">Check against a job</h2>
              <span className="hidden text-[12.5px] text-muted sm:inline">Radar jobs have a one-click check on their page</span>
            </div>
            <div className="space-y-3 p-5">
              <div>
                <label className="label" htmlFor="ats-label">Label (optional)</label>
                <input id="ats-label" className="input" placeholder="e.g. Razorpay, SDE 1" value={label} onChange={(e) => setLabel(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="ats-jd">Job description</label>
                <textarea id="ats-jd" className="textarea min-h-56 font-mono !text-[12.5px] leading-relaxed" placeholder="Paste the full job description here" value={jd} onChange={(e) => setJd(e.target.value)} />
              </div>
              {err && <div className="text-[13px] text-red-700">{err}</div>}
              <div className="flex items-center gap-3">
                <button className="btn-primary" disabled={busy || short} onClick={run}>{busy ? "Scoring…" : "Run ATS check"}</button>
                {short && jd.length > 0 && <span className="text-[12.5px] text-muted">Paste the whole description, not just the title.</span>}
              </div>
            </div>
          </section>
          {res && <AtsResultView data={res} />}
        </div>

        <aside className="card lg:sticky lg:top-6">
          <div className="panel-head"><h2 className="h2">Recent checks</h2></div>
          {history.length === 0 ? (
            <p className="px-5 py-6 text-[13px] text-muted">Your checks appear here so you can compare versions of your resume.</p>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((h) => {
                const s = h.result.result.score;
                return (
                  <li key={h.id} className="flex items-center gap-3 px-5 py-3">
                    <span className={`num grid h-9 w-9 shrink-0 place-items-center rounded-full text-[12.5px] font-semibold ${s >= 75 ? "bg-emerald-50 text-emerald-800" : s >= 55 ? "bg-amber-50 text-amber-900" : "bg-red-50 text-red-800"}`}>{s}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium text-ink">{h.label}</span>
                      <span className="block text-[12px] text-muted">{h.result.result.verdict}, {timeAgo(h.created_at)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
