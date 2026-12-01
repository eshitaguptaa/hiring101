"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FeedJob, RadarData } from "@/lib/radarData";
import { JobCard } from "./JobCard";
import { Scope } from "./Scope";
import { Empty, Icon, Monogram, Segmented } from "./ui";
import { timeAgo } from "@/lib/text";
import { postedTs } from "@/lib/format";

type View = "matches" | "all" | "dismissed" | "closed";
type Filters = {
  view: View; q: string; company: string; city: string; minFit: string; hours: string;
  maxExp: string; expUnknown: string; eligible: string; priority: string; newgrad: string; contacts: string; hideGhost: string;
};
const INIT: Filters = { view: "matches", q: "", company: "", city: "", minFit: "", hours: "", maxExp: "", expUnknown: "", eligible: "", priority: "", newgrad: "", contacts: "", hideGhost: "" };
const STORE = "h101.radar.filters";
const FILTER_KEYS = ["q", "company", "city", "minFit", "hours", "maxExp", "expUnknown", "eligible", "priority", "newgrad", "contacts", "hideGhost"] as const;
const VIEWS = [["matches", "Your matches"], ["all", "All India jobs"], ["dismissed", "Dismissed"], ["closed", "Closed history"]] as const;

export function RadarClient({ initial }: { initial: RadarData }) {
  const [data, setData] = useState(initial);
  const [f, setF] = useState<Filters>(INIT);
  const [now, setNow] = useState(initial.serverNow);
  const [loading, setLoading] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const knownIds = useRef(new Set(initial.jobs.map((j) => j.id)));
  const [newIds, setNewIds] = useState<Set<number>>(new Set());

  const load = useCallback(async (filters: Filters) => {
    setLoading(true);
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    const r = await fetch(`/api/radar?${qs}`, { cache: "no-store" });
    setLoading(false);
    if (!r.ok) return;
    const d = (await r.json()) as RadarData;
    const fresh = d.jobs.filter((j) => !knownIds.current.has(j.id)).map((j) => j.id);
    d.jobs.forEach((j) => knownIds.current.add(j.id));
    if (fresh.length) setNewIds(new Set(fresh));
    setData(d);
    setNow(Date.now());
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load(f), 250);
    return () => clearTimeout(t);
  }, [f, load]);
  useEffect(() => {
    const poll = setInterval(() => load(f), 20_000);
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [f, load]);

  // Remember your filters on this computer between visits.
  useEffect(() => {
    try { const saved = JSON.parse(localStorage.getItem(STORE) || "null"); if (saved) setF({ ...INIT, ...saved }); } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(f)); } catch { /* storage unavailable */ } }, [f]);

  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const h = data.health;
  const workerOk = h.workerHeartbeat != null && now - h.workerHeartbeat < (h.staleAfterMs ?? 3 * 60_000);
  const active = FILTER_KEYS.filter((k) => f[k]).length;
  const filtered = active > 0;
  const flip = (k: keyof Filters) => setF({ ...f, [k]: f[k] ? "" : "1" });
  const fc = data.facets;
  const maxYrs = data.maxExperienceYears;

  return (
    <div className="mx-auto max-w-[1120px] space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="h1">Job Radar</h1>
          <p className="mt-1.5 text-[14px] text-muted">Fresher roles in India, from the moment they go live.</p>
        </div>
        <Link href="/sources" className="flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-[12.5px] text-ink-2 shadow-card hover:border-line-strong">
          <span className={`h-2 w-2 rounded-full ${workerOk ? "bg-fresh" : "bg-dream"}`} />
          {workerOk ? <>Checked {h.lastCheck ? timeAgo(h.lastCheck, now) : "recently"}</> : "Radar offline"}
          <span className="text-faint">|</span>
          <span className="num">{h.ok} boards healthy</span>
          {h.erroring > 0 && <span className="num text-red-600">{h.erroring} failing</span>}
        </Link>
      </header>

      <SetupBanner setup={data.setup} />
      {h.contactsDown.length > 0 && (
        <div className="flex items-center gap-2.5 rounded-[12px] border border-red-200 bg-red-50 px-4 py-3 text-[13.5px] text-red-800">
          <Icon name="alert" className="h-4 w-4" />The job feed for a contact company is failing: <b>{h.contactsDown.join(", ")}</b>. Check their careers page by hand today.
        </div>
      )}

      {/* The scope + Apply now: the first thing you see */}
      <section className="overflow-hidden rounded-[20px] bg-night text-slate-300 shadow-lift">
        <div className="grid lg:grid-cols-[minmax(0,360px)_1fr]">
          <div className="relative border-b border-white/[0.06] px-6 pb-5 pt-6 lg:border-b-0 lg:border-r">
            <Scope blips={data.scope} now={now} active={hover} onHover={setHover} />
            <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1 text-[11.5px] text-slate-400">
              <Legend c="#ff6b70" l="Dream match" /><Legend c="#fbbf24" l="Good match" /><Legend c="#a5b4c8" l="Worth a look" /><Legend c="#a5b4c8" l="Applied" hollow />
            </div>
          </div>
          <div className="flex min-w-0 flex-col">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pb-3 pt-6">
              <div>
                <h2 className="display text-[22px] font-semibold text-white">Apply now</h2>
                <p className="mt-0.5 text-[13px] text-slate-400">Eligible, good fit, and under {data.applyNowHours} hours old. Early applications get read first.</p>
              </div>
              <span className="display num text-[34px] font-semibold leading-none text-phosphor">{data.applyNow.length}</span>
            </div>
            {data.applyNow.length === 0 ? (
              <div className="mx-6 mb-6 flex flex-1 items-center justify-center rounded-[12px] border border-dashed border-white/10 px-6 py-10 text-center text-[13.5px] text-slate-400">
                Nothing fresh right now. Telegram rings the moment something lands.
              </div>
            ) : (
              <ul className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-3 lg:max-h-[300px]">
                {data.applyNow.map((j) => <ApplyRow key={j.id} j={j} now={now} active={hover === j.id} onHover={setHover} />)}
              </ul>
            )}
            <dl className="grid grid-cols-3 border-t border-white/[0.06]">
              <Stat label="New matches today" value={data.today.matches} />
              <Stat label="Alerts sent today" value={data.today.alerts} />
              <Stat label="Your apply speed" value={data.speed.medianMin == null ? "–" : fmtMin(data.speed.medianMin)}
                hint={data.speed.samples ? `median of ${data.speed.samples}, aim for under 2 h` : "Tap “I applied” to track it"}
                good={data.speed.medianMin != null && data.speed.medianMin <= 120} />
            </dl>
          </div>
        </div>
      </section>

      {data.events.length > 0 && (
        <section aria-label="Recent radar events" className="card divide-y divide-line">
          {data.events.slice(0, 3).map((e) => (
            <div key={e.id} className="flex items-start gap-3 px-5 py-2.5 text-[13px]">
              <span className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${e.type === "source_down" ? "bg-dream" : e.type === "surge" ? "bg-fresh" : "bg-look"}`} />
              <span className="min-w-0 flex-1 text-ink-2 [overflow-wrap:anywhere]">{e.message}</span>
              <span className="shrink-0 text-[12px] text-faint">{timeAgo(e.created_at, now)}</span>
            </div>
          ))}
        </section>
      )}

      {/* Feed */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented label="Which jobs" value={f.view} options={VIEWS} onChange={(v) => setF({ ...f, view: v })} />
          <span className="num text-[12.5px] text-muted" aria-live="polite">{loading ? "Refreshing…" : `${data.jobs.length} ${data.jobs.length === 1 ? "job" : "jobs"}`}</span>
        </div>
        <div className="card space-y-3 p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_repeat(5,minmax(0,1fr))]">
            <div className="relative sm:col-span-2 lg:col-span-1">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
              <input className="input !pl-9" placeholder="Search role or team" aria-label="Search role or team" value={f.q} onChange={set("q")} />
            </div>
            <select className={`input ${f.company ? "!border-brand/50 !text-ink" : "!text-muted"}`} aria-label="Company" value={f.company} onChange={set("company")}>
              <option value="">All companies</option>
              {f.company && !fc.companies.some(([n]) => n === f.company) && <option value={f.company}>{f.company}</option>}
              {fc.companies.map(([n, c]) => <option key={n} value={n}>{n} ({c})</option>)}
            </select>
            <select className={`input ${f.city ? "!border-brand/50 !text-ink" : "!text-muted"}`} aria-label="City" value={f.city} onChange={set("city")}>
              <option value="">All cities</option>
              {f.city && !fc.cities.some(([n]) => n === f.city) && <option value={f.city}>{f.city}</option>}
              {fc.cities.map(([n, c]) => <option key={n} value={n}>{n} ({c})</option>)}
            </select>
            <select className={`input ${f.maxExp ? "!border-brand/50 !text-ink" : "!text-muted"}`} aria-label="Experience asked" value={f.maxExp} onChange={(e) => setF({ ...f, maxExp: e.target.value, expUnknown: e.target.value ? f.expUnknown : "" })}>
              <option value="">Any experience</option>
              <option value="0">No experience needed</option>
              {[1, 2, 3, 5].map((y) => <option key={y} value={y}>Up to {y} {y === 1 ? "year" : "years"}</option>)}
            </select>
            <select className={`input ${f.minFit ? "!border-brand/50 !text-ink" : "!text-muted"}`} aria-label="Minimum fit" value={f.minFit} onChange={set("minFit")}>
              <option value="">Any fit score</option><option value="50">Fit 50 or more</option><option value="60">Fit 60 or more</option><option value="70">Fit 70 or more</option><option value="80">Fit 80 or more</option>
            </select>
            <select className={`input ${f.hours ? "!border-brand/50 !text-ink" : "!text-muted"}`} aria-label="Posted within" value={f.hours} onChange={set("hours")}>
              <option value="">Posted any time</option><option value="2">Last 2 hours</option><option value="8">Last 8 hours</option><option value="24">Last 24 hours</option><option value="72">Last 3 days</option><option value="168">Last 7 days</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {f.maxExp && (
              <FilterChip on={!!f.expUnknown} onClick={() => flip("expUnknown")} title="Postings that don't mention experience at all. Check the full posting before applying.">Include jobs that don't state experience</FilterChip>
            )}
            <FilterChip on={f.eligible === "yes"} onClick={() => setF({ ...f, eligible: f.eligible === "yes" ? "" : "yes" })} title={`Batch, experience (up to ${maxYrs} ${maxYrs === 1 ? "year" : "years"}) and cutoffs all fit you`}>Eligible only</FilterChip>
            <FilterChip on={f.eligible === "notno"} onClick={() => setF({ ...f, eligible: f.eligible === "notno" ? "" : "notno" })}>Hide not eligible</FilterChip>
            <FilterChip on={f.priority === "good"} onClick={() => setF({ ...f, priority: f.priority === "good" ? "" : "good" })}>Dream and good matches</FilterChip>
            <FilterChip on={f.priority === "red"} onClick={() => setF({ ...f, priority: f.priority === "red" ? "" : "red" })}>Dream matches</FilterChip>
            <FilterChip on={!!f.newgrad} onClick={() => flip("newgrad")}>New-grad drives</FilterChip>
            <FilterChip on={!!f.contacts} onClick={() => flip("contacts")}>Companies with a contact</FilterChip>
            <FilterChip on={!!f.hideGhost} onClick={() => flip("hideGhost")}>Hide evergreen postings</FilterChip>
            {filtered && (
              <button className="ml-auto inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium text-muted hover:bg-sunk hover:text-ink" onClick={() => setF({ ...INIT, view: f.view })}>
                <Icon name="x" className="h-3.5 w-3.5" />Clear {active} {active === 1 ? "filter" : "filters"}
              </button>
            )}
          </div>
        </div>

        <div className="space-y-3">
          {data.jobs.length === 0 && (
            h.ok === 0 ? <Empty title="The radar hasn't checked any boards yet">Once it runs, every matching posting appears here.</Empty>
              : f.view === "closed" ? <Empty icon="clock" title="Nothing has closed yet">Every posting a company takes down is kept here for good, with how long it stayed open.</Empty>
              : filtered ? <Empty icon="search" title="No jobs match these filters"><button className="font-medium text-brand hover:underline" onClick={() => setF({ ...INIT, view: f.view })}>Clear filters</button></Empty>
              : <Empty title="No jobs here yet">New postings appear as soon as the radar sees them.</Empty>
          )}
          {data.jobs.map((j) => (
            <div key={j.id} className={newIds.has(j.id) ? "animate-rise" : ""}>
              <JobCard j={j} now={now} onChange={() => load(f)} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function ApplyRow({ j, now, active, onHover }: { j: FeedJob; now: number; active: boolean; onHover: (id: number | null) => void }) {
  const mins = Math.round((now - postedTs(j)) / 60000);
  const age = mins < 60 ? `${Math.max(1, mins)} min` : `${(mins / 60).toFixed(mins < 600 ? 1 : 0)} h`;
  return (
    <li onMouseEnter={() => onHover(j.id)} onMouseLeave={() => onHover(null)}
      className={`group flex items-center gap-3 rounded-[12px] px-3 py-2.5 transition-colors ${active ? "bg-white/[0.07]" : "hover:bg-white/[0.04]"}`}>
      <Monogram name={j.company} size="sm" />
      <Link href={`/jobs/${j.id}`} className="min-w-0 flex-1" onFocus={() => onHover(j.id)} onBlur={() => onHover(null)}>
        <div className="truncate text-[14px] font-medium text-white">{j.title}</div>
        <div className="flex items-center gap-2 text-[12.5px] text-slate-400">
          <span className="truncate">{j.company}</span>
          {j.priority === "red" && <span className="shrink-0 text-[#ff8f93]">Dream match</span>}
          {j.fit_score != null && <span className="num shrink-0">Fit {j.fit_score}</span>}
        </div>
      </Link>
      <span className={`num shrink-0 text-[12.5px] ${mins < 120 ? "font-medium text-phosphor" : "text-slate-400"}`}>{age}</span>
      <a href={j.apply_url || j.url} target="_blank" rel="noreferrer" aria-label={`Apply to ${j.title} at ${j.company}`}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[8px] bg-white/10 px-2.5 text-[12.5px] font-medium text-white transition-colors hover:bg-phosphor hover:text-night">
        Apply<Icon name="external" className="h-3 w-3" />
      </a>
    </li>
  );
}

function FilterChip({ on, onClick, title, children }: { on: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} title={title} onClick={onClick}
      className={`inline-flex h-7 items-center gap-1 rounded-full border px-3 text-[12.5px] font-medium transition-colors ${on ? "border-brand bg-brand text-white" : "border-line bg-white text-ink-2 hover:border-line-strong hover:text-ink"}`}>
      {on && <Icon name="check" className="h-3 w-3" strokeWidth={2.6} />}{children}
    </button>
  );
}

function Legend({ c, l, hollow }: { c: string; l: string; hollow?: boolean }) {
  return <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={hollow ? { boxShadow: `inset 0 0 0 1.5px ${c}` } : { background: c }} />{l}</span>;
}

function fmtMin(m: number) {
  return m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} d`;
}

function Stat({ label, value, hint, good }: { label: string; value: React.ReactNode; hint?: string; good?: boolean }) {
  return (
    <div className="border-white/[0.06] px-4 py-4 sm:px-6 [&:not(:first-child)]:border-l">
      <dt className="text-[11.5px] leading-tight text-slate-400 sm:text-[12px]">{label}</dt>
      <dd className={`display num mt-0.5 whitespace-nowrap text-[20px] font-semibold leading-tight sm:text-[24px] ${good ? "text-phosphor" : "text-white"}`}>{value}</dd>
      {hint && <dd className="mt-0.5 hidden text-[11.5px] leading-tight text-slate-500 sm:block">{hint}</dd>}
    </div>
  );
}

function SetupBanner({ setup }: { setup: RadarData["setup"] }) {
  const todo = [
    !setup.telegram && { t: setup.actions ? "Send /start to your bot in Telegram so alerts reach your phone" : "Connect Telegram so alerts ring on your phone", href: "/settings" },
    !setup.resume && { t: "Upload your resume PDF to get ATS scores", href: "/ats" },
    !setup.gemini && { t: setup.actions ? "Add a GEMINI_API_KEY secret on GitHub to get fit scores" : "Add GEMINI_API_KEY to .env to get fit scores", href: "/settings" },
  ].filter(Boolean) as { t: string; href: string }[];
  if (!todo.length) return null;
  return (
    <div className="card flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
      <div className="flex items-center gap-3 sm:w-52 sm:shrink-0">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-amber-50 text-amber-700 ring-1 ring-amber-100"><Icon name="sparkle" className="h-4 w-4" /></span>
        <div>
          <div className="text-[14px] font-semibold">Finish setting up</div>
          <div className="text-[12.5px] text-muted">{todo.length} {todo.length === 1 ? "step" : "steps"} left</div>
        </div>
      </div>
      <ul className="flex flex-1 flex-wrap gap-2">
        {todo.map((x) => (
          <li key={x.t}>
            <Link href={x.href} className="flex items-center gap-1.5 rounded-[9px] border border-line bg-sunk px-3 py-1.5 text-[13px] text-ink-2 hover:border-line-strong hover:text-ink">
              {x.t}<Icon name="arrowRight" className="h-3.5 w-3.5 text-faint" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
