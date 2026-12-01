"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RadarData } from "@/lib/radarData";
import { JobCard } from "./JobCard";
import { timeAgo } from "@/lib/text";

type Filters = { view: "matches" | "all" | "dismissed" | "closed"; q: string; company: string; city: string; minFit: string; hours: string };
const INIT: Filters = { view: "matches", q: "", company: "", city: "", minFit: "", hours: "" };

export function RadarClient({ initial }: { initial: RadarData }) {
  const [data, setData] = useState(initial);
  const [f, setF] = useState<Filters>(INIT);
  const [now, setNow] = useState(initial.serverNow);
  const [loading, setLoading] = useState(false);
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

  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const h = data.health;
  const workerOk = h.workerHeartbeat != null && now - h.workerHeartbeat < (h.staleAfterMs ?? 3 * 60_000);
  const lastCheckAgo = h.lastCheck ? Math.round((now - h.lastCheck) / 1000) : null;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="h1">Job Radar</h1>
          <p className="mt-0.5 text-sm text-muted">New fresher roles in India, minutes after they go live.</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center sm:flex">
          <Stat label="New matches today" value={data.today.matches} />
          <Stat label="Alerts sent today" value={data.today.alerts} hint={data.today.alerts > 30 ? "Busy day — raise min fit in Settings" : undefined} />
          <Stat label="Your apply speed" value={data.speed.medianMin == null ? "—" : fmtMin(data.speed.medianMin)} hint={data.speed.samples ? `median of ${data.speed.samples} · goal < 2 h` : "Tap “I applied” to track"} good={data.speed.medianMin != null && data.speed.medianMin <= 120} />
        </div>
      </header>

      <SetupBanner setup={data.setup} />

      {/* Source health strip */}
      <Link href="/sources" className="card flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-xs transition-colors hover:border-slate-300">
        <span className="flex items-center gap-1.5 font-medium">
          <span className={`h-2 w-2 rounded-full ${workerOk ? "bg-emerald-500" : "bg-red-500"}`} />
          {workerOk ? "Radar live" : "Radar worker offline"}
        </span>
        <span className="text-muted">Last check: <b className="text-ink">{lastCheckAgo == null ? "—" : lastCheckAgo < 60 ? `${lastCheckAgo}s ago` : timeAgo(h.lastCheck, now)}</b></span>
        <span className="text-emerald-700">{h.ok} sources healthy</span>
        {h.erroring > 0 && <span className="text-red-600">{h.erroring} erroring</span>}
        <span className="text-muted">{h.nonIndia} without India roles</span>
        {h.contactsDown.length > 0 && <span className="font-semibold text-red-600">⚠️ Contact feed down: {h.contactsDown.join(", ")}</span>}
        {data.setup.fitLeft != null && <span className="ml-auto text-muted">Gemini fit calls left today: {data.setup.fitLeft}</span>}
      </Link>

      {/* Apply Now lane */}
      <section>
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <h2 className="h2 flex shrink-0 items-center gap-2 whitespace-nowrap"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Apply now</h2>
          <span className="text-xs text-muted">under {data.applyNowHours} h old · eligible · good fit — your first-hour advantage</span>
        </div>
        {data.applyNow.length === 0 ? (
          <div className="card px-4 py-5 text-sm text-muted">Nothing fresh right now. The Radar will ring on Telegram the moment something lands.</div>
        ) : (
          <div className="grid gap-2 md:grid-cols-2">
            {data.applyNow.map((j) => (
              <div key={j.id} className="rounded-2xl ring-1 ring-emerald-400/50 [&>.card]:h-full [&>.card]:border-transparent"><JobCard j={j} now={now} onChange={() => load(f)} compact /></div>
            ))}
          </div>
        )}
      </section>

      {data.events.length > 0 && (
        <section className="card divide-y divide-line">
          {data.events.slice(0, 3).map((e) => (
            <div key={e.id} className="flex items-start gap-2 px-4 py-2 text-sm">
              <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${e.type === "source_down" ? "bg-red-500" : e.type === "surge" ? "bg-emerald-500" : "bg-slate-300"}`} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{e.message}</span>
              <span className="text-xs text-muted">{timeAgo(e.created_at, now)}</span>
            </div>
          ))}
        </section>
      )}

      {/* Filters */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-line bg-white p-1 text-sm shadow-card">
            {(["matches", "all", "dismissed", "closed"] as const).map((v) => (
              <button key={v} onClick={() => setF({ ...f, view: v })}
                className={`rounded-lg px-3 py-1 font-medium transition-colors ${f.view === v ? "bg-harbour text-white" : "text-slate-600 hover:text-ink"}`}>
                {v === "matches" ? "Your matches" : v === "all" ? "All India jobs" : v === "dismissed" ? "Dismissed" : "Closed history"}
              </button>
            ))}
          </div>
          <input className="input !w-44 !py-1.5" placeholder="Role / team" value={f.q} onChange={set("q")} />
          <input className="input !w-36 !py-1.5" placeholder="Company" value={f.company} onChange={set("company")} />
          <input className="input !w-32 !py-1.5" placeholder="City" value={f.city} onChange={set("city")} />
          <select className="input !w-auto !py-1.5" value={f.minFit} onChange={set("minFit")}>
            <option value="">Any fit</option>
            <option value="50">Fit ≥ 50</option>
            <option value="60">Fit ≥ 60</option>
            <option value="70">Fit ≥ 70</option>
            <option value="80">Fit ≥ 80</option>
          </select>
          <select className="input !w-auto !py-1.5" value={f.hours} onChange={set("hours")}>
            <option value="">Any time</option>
            <option value="2">Last 2 h</option>
            <option value="24">Last 24 h</option>
            <option value="72">Last 3 days</option>
            <option value="168">Last 7 days</option>
          </select>
          {loading && <span className="text-xs text-muted">Refreshing…</span>}
        </div>

        <div className="space-y-2">
          {data.jobs.length === 0 && (
            <div className="card px-4 py-10 text-center text-sm text-muted">
              {h.ok === 0 ? "The worker hasn't checked any sources yet. Start it with “npm run worker”." : (f.view === "closed" ? "Nothing has closed yet. Every posting a company takes down is kept here permanently." : "No jobs match these filters yet.")}
            </div>
          )}
          {data.jobs.map((j) => (
            <div key={j.id} className={newIds.has(j.id) ? "animate-[pulse_1s_ease-in-out_2]" : ""}>
              <JobCard j={j} now={now} onChange={() => load(f)} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function fmtMin(m: number) {
  return m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} d`;
}

function Stat({ label, value, hint, good }: { label: string; value: React.ReactNode; hint?: string; good?: boolean }) {
  return (
    <div className="card min-w-32 px-4 py-2.5 text-left">
      <div className={`display text-[22px] font-semibold leading-tight ${good ? "text-emerald-600" : ""}`}>{value}</div>
      <div className="text-[11px] leading-tight text-muted">{label}</div>
      {hint && <div className="text-[10px] leading-tight text-slate-400">{hint}</div>}
    </div>
  );
}

function SetupBanner({ setup }: { setup: RadarData["setup"] }) {
  const todo = [
    !setup.telegram && { t: "Connect Telegram so alerts ring on your phone", href: "/settings" },
    !setup.resume && { t: "Upload your resume PDF for ATS scores", href: "/ats" },
    !setup.gemini && { t: "Add GEMINI_API_KEY to .env for fit scores", href: "/settings" },
  ].filter(Boolean) as { t: string; href: string }[];
  if (!todo.length) return null;
  return (
    <div className="card border-l-4 border-l-amber-400 px-4 py-3 text-sm">
      <div className="mb-1 font-semibold">Finish setup</div>
      <ul className="space-y-0.5">
        {todo.map((x) => <li key={x.t}><Link className="text-brand underline-offset-2 hover:underline" href={x.href}>{x.t}</Link></li>)}
      </ul>
    </div>
  );
}
