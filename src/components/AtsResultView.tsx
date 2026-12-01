"use client";
import type { AtsResult, ParseReport } from "@/lib/ats";
import type { AtsSuggestion } from "@/lib/gemini";
import { Icon } from "./ui";

export type AtsResponse = { label: string; result: AtsResult; suggestions: AtsSuggestion[]; parse: ParseReport; warnings?: string[] };

const VERDICT: Record<string, { ring: string; chip: string; line: string }> = {
  Pass: { ring: "#0e7c70", chip: "bg-emerald-50 text-emerald-800 border-emerald-100", line: "Likely to reach a recruiter." },
  Borderline: { ring: "#f59e0b", chip: "bg-amber-50 text-amber-900 border-amber-100", line: "Could go either way. Add the missing must-haves below." },
  "Likely filtered": { ring: "#e5484d", chip: "bg-red-50 text-red-800 border-red-100", line: "Probably filtered out before a person reads it." },
};

export function AtsResultView({ data }: { data: AtsResponse }) {
  const r = data.result;
  const v = VERDICT[r.verdict] || VERDICT.Borderline;
  const C = 2 * Math.PI * 15.5;
  return (
    <div className="animate-rise space-y-4">
      <section className="card grid gap-6 p-6 md:grid-cols-[auto_1fr] md:items-center">
        <div className="relative mx-auto h-[120px] w-[120px]">
          <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90">
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="#eef0f3" strokeWidth="2.6" />
            <circle cx="18" cy="18" r="15.5" fill="none" strokeWidth="2.6" strokeLinecap="round" stroke={v.ring} strokeDasharray={`${(r.score / 100) * C} ${C}`} />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="display num text-[38px] font-semibold leading-none">{r.score}</div>
            <div className="mt-1 text-[11.5px] text-muted">out of 100</div>
          </div>
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`chip !h-6 !px-2.5 !text-[12.5px] font-semibold ${v.chip}`}>{r.verdict}</span>
            <span className="truncate text-[13px] text-muted">{data.label}</span>
          </div>
          <p className="mt-2 text-[14px] text-ink-2">{v.line}</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Meter label="Must-have keywords" v={r.mustCoverage} weight="60%" />
            <Meter label="Nice to have" v={r.niceCoverage} weight="20%" />
            <Meter label="Readable by an ATS" v={r.parse} weight="20%" />
          </div>
        </div>
      </section>

      {r.blockers.length > 0 && (
        <div className="flex gap-3 rounded-[12px] border border-red-200 bg-red-50 p-4 text-[13.5px] text-red-800">
          <Icon name="alert" className="mt-0.5 h-4 w-4" />
          <div><b>Knock-out filter: {r.blockers.join("; ")}.</b> ATS screens reject on these before anyone reads your resume, whatever the score.</div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <KeywordList title="Must-have keywords" matched={r.mustMatched} missing={r.mustMissing} />
        <KeywordList title="Nice-to-have keywords" matched={r.niceMatched} missing={r.niceMissing} />
      </div>

      {data.suggestions.length > 0 && (
        <section className="card">
          <div className="panel-head"><h2 className="h2">Where to add the missing keywords</h2><span className="text-[12.5px] text-muted">Only add what you&apos;ve really done</span></div>
          <ul className="divide-y divide-line">
            {data.suggestions.map((s) => (
              <li key={s.keyword} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[180px_1fr] sm:gap-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-ink">{s.keyword}</div>
                  <div className="text-[12.5px] text-muted">{s.section}</div>
                </div>
                <div className={`text-[13.5px] leading-relaxed ${s.evidence === "none" ? "text-muted" : "text-ink-2"}`}>
                  {s.evidence === "none" && <span className="chip mr-1.5 border-line bg-sunk text-muted">No evidence in your resume</span>}{s.how}
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-5 py-3 text-[12.5px] text-muted">Edit in Overleaf, export the PDF again and upload it on the ATS Check page to re-score.</div>
        </section>
      )}

      {(r.notes.length > 0 || (data.warnings?.length ?? 0) > 0) && (
        <ul className="space-y-1 text-[13px] text-ink-2">
          {r.notes.map((n) => <li key={n} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-faint" />{n}</li>)}
          {data.warnings?.map((w) => <li key={w} className="flex gap-2 text-amber-800"><Icon name="alert" className="mt-0.5 h-3.5 w-3.5" />{w}</li>)}
        </ul>
      )}

      <section className="card">
        <div className="panel-head"><h2 className="h2">How an ATS reads your PDF</h2></div>
        <ul className="grid gap-x-6 gap-y-3 p-5 md:grid-cols-2">
          {data.parse.checks.map((c) => (
            <li key={c.label} className="flex gap-2.5 text-[13.5px]">
              <span className={`mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full ${c.ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                <Icon name={c.ok ? "check" : "alert"} className="h-3 w-3" strokeWidth={2.4} />
              </span>
              <span><span className="font-medium text-ink">{c.label}</span><span className="block text-[12.5px] text-muted">{c.detail}</span></span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Meter({ label, v, weight }: { label: string; v: number; weight: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12.5px]"><span className="text-muted">{label}</span><b className="num text-ink">{v}%</b></div>
      <div className="mt-1.5 h-1.5 rounded-full bg-[#eef0f3]"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${v}%` }} /></div>
      <div className="mt-1 text-[11.5px] text-faint">{weight} of the score</div>
    </div>
  );
}

function KeywordList({ title, matched, missing }: { title: string; matched: string[]; missing: string[] }) {
  const total = matched.length + missing.length;
  return (
    <section className="card">
      <div className="panel-head"><h2 className="h2">{title}</h2>{total > 0 && <span className="num text-[12.5px] text-muted">{matched.length} of {total} found</span>}</div>
      <div className="p-5">
        {total === 0 ? <div className="text-[13.5px] text-muted">None listed in the posting.</div> : (
          <div className="flex flex-wrap gap-1.5">
            {missing.map((k) => <span key={k} className="chip border-red-100 bg-red-50 text-red-700"><Icon name="x" className="h-3 w-3" strokeWidth={2.4} />{k}</span>)}
            {matched.map((k) => <span key={k} className="chip border-emerald-100 bg-emerald-50 text-emerald-700"><Icon name="check" className="h-3 w-3" strokeWidth={2.4} />{k}</span>)}
          </div>
        )}
      </div>
    </section>
  );
}
