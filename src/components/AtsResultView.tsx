"use client";
import type { AtsResult, ParseReport } from "@/lib/ats";
import type { AtsSuggestion } from "@/lib/gemini";

export type AtsResponse = { label: string; result: AtsResult; suggestions: AtsSuggestion[]; parse: ParseReport; warnings?: string[] };

const VERDICT_STYLE: Record<string, string> = {
  Pass: "bg-emerald-600 text-white",
  Borderline: "bg-amber-400 text-amber-950",
  "Likely filtered": "bg-red-600 text-white",
};

export function AtsResultView({ data }: { data: AtsResponse }) {
  const r = data.result;
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-5 p-5">
        <div className="relative h-24 w-24">
          <svg viewBox="0 0 36 36" className="h-24 w-24 -rotate-90">
            <circle cx="18" cy="18" r="15.9" fill="none" stroke="#e2e8f0" strokeWidth="3" />
            <circle cx="18" cy="18" r="15.9" fill="none" strokeWidth="3" strokeLinecap="round"
              stroke={r.verdict === "Pass" ? "#059669" : r.verdict === "Borderline" ? "#f59e0b" : "#dc2626"}
              strokeDasharray={`${r.score} 100`} />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="text-2xl font-bold">{r.score}</div>
            <div className="text-[10px] text-muted">/ 100</div>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted">{data.label}</div>
          <div className={`mt-1 inline-block rounded-lg px-3 py-1 text-sm font-bold ${VERDICT_STYLE[r.verdict]}`}>{r.verdict}</div>
          <div className="mt-2 grid grid-cols-3 gap-3 text-xs">
            <Meter label="Must-have keywords" v={r.mustCoverage} weight="60%" />
            <Meter label="Nice-to-have" v={r.niceCoverage} weight="20%" />
            <Meter label="Parseability" v={r.parse} weight="20%" />
          </div>
        </div>
      </div>

      {r.blockers.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <b>Knock-out filter:</b> {r.blockers.join(" · ")}. ATS screens reject on these before anyone reads your resume, whatever the score.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <KeywordList title="Must-have" matched={r.mustMatched} missing={r.mustMissing} />
        <KeywordList title="Nice-to-have" matched={r.niceMatched} missing={r.niceMissing} />
      </div>

      {data.suggestions.length > 0 && (
        <div className="card p-4">
          <div className="h2 mb-3">Where to add the missing keywords</div>
          <ul className="space-y-3">
            {data.suggestions.map((s) => (
              <li key={s.keyword} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="chip bg-red-50 text-red-700">{s.keyword}</span>
                  <span className="text-xs text-muted">→ {s.section}</span>
                  {s.evidence === "none" && <span className="chip bg-slate-100 text-slate-600">no evidence in resume</span>}
                </div>
                <div className={`mt-1 ${s.evidence === "none" ? "text-muted" : ""}`}>{s.how}</div>
              </li>
            ))}
          </ul>
          <div className="mt-3 text-xs text-muted">Edit these in Overleaf, re-export the PDF and upload it again to re-score. Only add what you have really done.</div>
        </div>
      )}

      {r.notes.length > 0 && <ul className="list-disc pl-5 text-sm text-slate-600">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {data.warnings?.map((w) => <div key={w} className="text-xs text-amber-700">{w}</div>)}

      <div className="card p-4">
        <div className="h2 mb-2">How an ATS reads your PDF</div>
        <ul className="grid gap-1.5 text-sm md:grid-cols-2">
          {data.parse.checks.map((c) => (
            <li key={c.label} className="flex gap-2">
              <span>{c.ok ? "✅" : "⚠️"}</span>
              <span><b className="font-medium">{c.label}</b> <span className="text-muted">— {c.detail}</span></span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Meter({ label, v, weight }: { label: string; v: number; weight: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between"><span className="text-muted">{label}</span><b>{v}%</b></div>
      <div className="h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${v}%` }} /></div>
      <div className="mt-0.5 text-[10px] text-slate-400">weight {weight}</div>
    </div>
  );
}

function KeywordList({ title, matched, missing }: { title: string; matched: string[]; missing: string[] }) {
  return (
    <div className="card p-4">
      <div className="h2 mb-2">{title}</div>
      {matched.length + missing.length === 0 ? <div className="text-sm text-muted">None listed in the posting.</div> : (
        <div className="flex flex-wrap gap-1.5">
          {missing.map((k) => <span key={k} className="chip bg-red-50 text-red-700">✗ {k}</span>)}
          {matched.map((k) => <span key={k} className="chip bg-emerald-50 text-emerald-700">✓ {k}</span>)}
        </div>
      )}
    </div>
  );
}
