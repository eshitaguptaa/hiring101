"use client";
import { useEffect, useState } from "react";
import { AtsResultView, type AtsResponse } from "./AtsResultView";
import type { ParseReport } from "@/lib/ats";
import { timeAgo } from "@/lib/text";

type ResumeInfo = { file_name: string; uploaded_at: number; parse: ParseReport; preview: string; rescored?: number } | null;

export function ResumeUploader({ onChange }: { onChange?: (r: ResumeInfo) => void }) {
  const [info, setInfo] = useState<ResumeInfo>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => { fetch("/api/resume").then((r) => r.json()).then((d) => { setInfo(d); onChange?.(d); }); }, [onChange]);

  async function upload(file: File) {
    setBusy(true); setErr(""); setMsg("");
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/resume", { method: "POST", body: fd });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(d.error);
    setInfo(d); onChange?.(d);
    setMsg(`Saved. Re-scored ATS for ${d.rescored} recent matches.`);
  }

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-semibold">Master resume</div>
          <div className="text-xs text-muted">
            {info ? <>{info.file_name} · uploaded {timeAgo(info.uploaded_at)} · parseability <b>{info.parse.score}/100</b></> : "Export your Overleaf resume as PDF and upload it here."}
          </div>
        </div>
        <label className={`btn-primary cursor-pointer ${busy ? "opacity-50" : ""}`}>
          {busy ? "Reading PDF…" : info ? "Replace PDF" : "Upload PDF"}
          <input type="file" accept="application/pdf" className="hidden" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
      </div>
      {err && <div className="mt-2 text-sm text-red-600">{err}</div>}
      {msg && <div className="mt-2 text-sm text-emerald-700">{msg}</div>}
      {info && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted">What the ATS sees (extracted text)</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs">{info.preview}</pre>
        </details>
      )}
    </div>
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

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="h1">ATS Check</h1>
        <p className="text-sm text-muted">Will your resume get past the filter? Score, verdict, and exactly which keywords to add where.</p>
      </div>
      <ResumeUploader />
      <div className="card space-y-3 p-4">
        <div className="font-semibold">Check against a job</div>
        <p className="text-xs text-muted">Jobs from the Radar have a one-click check on their detail page. For anything else, paste the description here.</p>
        <input className="input" placeholder="Label, e.g. Razorpay — SDE 1 (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <textarea className="input min-h-48 font-mono text-xs" placeholder="Paste the full job description…" value={jd} onChange={(e) => setJd(e.target.value)} />
        {err && <div className="text-sm text-red-600">{err}</div>}
        <button className="btn-primary" disabled={busy || jd.trim().length < 80} onClick={run}>{busy ? "Scoring…" : "Run ATS check"}</button>
      </div>
      {res && <AtsResultView data={res} />}
      {history.length > 0 && (
        <div className="card p-4">
          <div className="h2 mb-2">Recent checks</div>
          <ul className="divide-y divide-line text-sm">
            {history.map((h) => (
              <li key={h.id} className="flex items-center justify-between py-1.5">
                <span className="truncate">{h.label}</span>
                <span className="shrink-0 text-xs text-muted"><b className="text-ink">{h.result.result.score}</b> · {h.result.result.verdict} · {timeAgo(h.created_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
