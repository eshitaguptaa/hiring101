"use client";
import { useCallback, useEffect, useState } from "react";
import { STAGES, type Application } from "@/lib/pipelineTypes";
import { timeAgo } from "@/lib/text";
import { Icon, Loading, Monogram, PageHeader } from "./ui";

type Data = {
  apps: Application[];
  stats: { byChannel: Record<string, { sent: number; responded: number }>; funnel: { key: string; label: string; count: number }[]; total: number };
  speed: { medianMin: number | null; samples: number; under2h: number };
};

const STAGE_TIPS: Record<string, string> = {
  oa: "OA links usually expire in 3 to 5 days.",
  technical: "Revise DSA and CS fundamentals: OS, DBMS, networks, OOP.",
  hr: "Prepare: why this company, relocation, joining date.",
};
const STAGE_DOT: Record<string, string> = {
  saved: "bg-look", applied: "bg-[#4f7cd9]", oa: "bg-[#8b6ad9]", technical: "bg-[#2f9bd0]",
  hr: "bg-brand", offer: "bg-fresh", rejected: "bg-dream", ghosted: "bg-[#c5ccd6]",
};
const SHORT: Record<string, string> = { applied: "Applied", oa: "OA", technical: "Technical", hr: "HR", offer: "Offer" };
function dueText(date: string, today: string) {
  if (date === today) return "due today";
  const d = new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return date < today ? `overdue since ${d}` : d;
}
const CHANNEL: Record<string, string> = { direct: "Direct", referral: "Referral", cold: "Cold message" };

export function PipelineClient() {
  const [data, setData] = useState<Data | null>(null);
  const [editing, setEditing] = useState<Application | null>(null);
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const load = useCallback(async () => setData(await (await fetch("/api/applications", { cache: "no-store" })).json()), []);
  useEffect(() => { void load(); }, [load]);

  async function patch(id: number, body: Partial<Application>) {
    setData((d) => d && { ...d, apps: d.apps.map((a) => (a.id === id ? { ...a, ...body } : a)) });
    await fetch(`/api/applications/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    void load();
  }

  if (!data) return <div className="mx-auto max-w-[1120px]"><Loading /></div>;
  const today = new Date().toISOString().slice(0, 10);
  const funnel = data.stats.funnel.slice(1, 6);
  const fmax = Math.max(1, ...funnel.map((s) => s.count));
  const channels = Object.entries(data.stats.byChannel);

  return (
    <div className="space-y-6">
      <div className="mx-auto max-w-[1120px] space-y-6">
        <PageHeader title="Pipeline" sub="Every application, its stage and what's next. Drag cards between columns.">
          <button className="btn-primary" onClick={() => setAdding(true)}><Icon name="plus" className="h-4 w-4" />Add application</button>
        </PageHeader>

        <section className="card grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="p-5">
            <div className="text-[12.5px] text-muted">Apply speed, posting to applied</div>
            <div className="display num mt-1 text-[28px] font-semibold leading-none">{data.speed.medianMin == null ? "–" : data.speed.medianMin < 60 ? `${data.speed.medianMin} min` : `${(data.speed.medianMin / 60).toFixed(1)} h`}</div>
            <div className="mt-1.5 text-[12.5px] text-muted">{data.speed.samples ? `${data.speed.under2h} of ${data.speed.samples} sent within 2 hours` : "Tracked when you mark radar jobs as applied"}</div>
          </div>
          <div className="p-5">
            <div className="text-[12.5px] text-muted">Response rate by channel</div>
            {channels.length === 0 ? <div className="mt-2 text-[13px] text-muted">No applications yet</div> : (
              <ul className="mt-2.5 space-y-2">
                {channels.map(([ch, v]) => {
                  const pct = v.sent ? Math.round((v.responded / v.sent) * 100) : 0;
                  return (
                    <li key={ch} className="grid grid-cols-[88px_1fr_auto] items-center gap-3 text-[13px]">
                      <span className="text-ink-2">{CHANNEL[ch] || ch}</span>
                      <span className="h-1.5 rounded-full bg-[#eef0f3]"><span className="block h-1.5 rounded-full bg-brand" style={{ width: `${pct}%` }} /></span>
                      <span className="num w-20 text-right"><b>{pct}%</b> <span className="text-muted">{v.responded}/{v.sent}</span></span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="p-5">
            <div className="text-[12.5px] text-muted">How far applications get</div>
            <div className="mt-2.5 flex h-[64px] items-end gap-2">
              {funnel.map((s) => (
                <div key={s.key} className="flex flex-1 flex-col items-center gap-1" title={`${s.label}: ${s.count}`}>
                  <span className="num text-[12px] font-semibold">{s.count}</span>
                  <span className="w-full rounded-[4px] bg-brand/80" style={{ height: `${Math.max(3, (s.count / fmax) * 36)}px`, opacity: s.count ? 1 : 0.25 }} />
                </div>
              ))}
            </div>
            <div className="mt-1 flex gap-2">{funnel.map((s) => <span key={s.key} className="flex-1 truncate text-center text-[11px] text-muted">{SHORT[s.key] || s.label}</span>)}</div>
          </div>
        </section>
      </div>

      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 md:-mx-10 md:px-10">
        {STAGES.map((s) => {
          const apps = data.apps.filter((a) => a.stage === s.key);
          const dim = s.key === "rejected" || s.key === "ghosted";
          return (
            <div key={s.key}
              className={`flex w-[248px] shrink-0 flex-col rounded-[14px] p-1.5 transition-colors ${over === s.key ? "bg-brand-soft ring-2 ring-brand/30" : "bg-[#e9ebef]/70"}`}
              onDragOver={(e) => { e.preventDefault(); setOver(s.key); }} onDragLeave={() => setOver(null)}
              onDrop={() => { if (dragId != null) void patch(dragId, { stage: s.key }); setDragId(null); setOver(null); }}>
              <div className="flex items-center gap-2 px-2.5 pb-2 pt-1.5">
                <span className={`h-2 w-2 rounded-full ${STAGE_DOT[s.key]}`} />
                <span className="text-[13px] font-semibold text-ink">{s.label}</span>
                <span className="num ml-auto text-[12px] text-muted">{apps.length}</span>
              </div>
              {STAGE_TIPS[s.key] && apps.length > 0 && <div className="px-2.5 pb-2 text-[12px] leading-snug text-muted">{STAGE_TIPS[s.key]}</div>}
              <div className="min-h-28 flex-1 space-y-1.5">
                {apps.map((a) => {
                  const due = a.next_date && a.next_date <= today;
                  return (
                    <div key={a.id} draggable onDragStart={() => setDragId(a.id)} onDragEnd={() => { setDragId(null); setOver(null); }}
                      onClick={() => setEditing(a)} onKeyDown={(e) => e.key === "Enter" && setEditing(a)} tabIndex={0} role="button"
                      className={`cursor-grab rounded-[11px] border border-line bg-white p-3 shadow-card transition-shadow hover:shadow-lift active:cursor-grabbing ${dragId === a.id ? "opacity-50" : ""} ${dim ? "opacity-75" : ""}`}>
                      <div className="flex items-start gap-2.5">
                        <Monogram name={a.company} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-semibold text-ink">{a.company}</div>
                          <div className="truncate text-[12.5px] text-ink-2">{a.role}</div>
                        </div>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                        <span className="chip border-line bg-sunk text-ink-2">{CHANNEL[a.channel] || a.channel}</span>
                        {a.job_closed_at && <span className={`chip ${a.stage === "saved" ? "border-red-100 bg-red-50 text-red-700" : "border-line bg-sunk text-muted"}`}>Posting closed</span>}
                        <span>{a.applied_at ? `Applied ${timeAgo(a.applied_at)}` : `Saved ${timeAgo(a.created_at)}`}</span>
                      </div>
                      {a.next_step && (
                        <div className={`mt-2.5 flex items-start gap-1.5 rounded-[8px] px-2 py-1.5 text-[12px] ${due ? "bg-amber-50 text-amber-900 ring-1 ring-amber-200" : "bg-sunk text-ink-2"}`}>
                          <Icon name="calendar" className="mt-px h-3.5 w-3.5" />
                          <span className="min-w-0">{a.next_step}{a.next_date ? <span className={due ? "font-medium" : "text-muted"}>, {dueText(a.next_date, today)}</span> : null}</span>
                        </div>
                      )}
                      <select className="mt-2 h-8 w-full rounded-[8px] border border-line bg-white px-2 text-[12px] md:hidden" value={a.stage} aria-label="Move to stage"
                        onClick={(e) => e.stopPropagation()} onChange={(e) => patch(a.id, { stage: e.target.value as Application["stage"] })}>
                        {STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                      </select>
                    </div>
                  );
                })}
                {apps.length === 0 && <div className="grid h-24 place-items-center rounded-[11px] border border-dashed border-line-strong/70 text-[12px] text-faint">Drop here</div>}
              </div>
            </div>
          );
        })}
      </div>

      {(editing || adding) && (
        <EditDialog app={editing} onClose={() => { setEditing(null); setAdding(false); }} onSaved={() => { setEditing(null); setAdding(false); void load(); }} />
      )}
    </div>
  );
}

function EditDialog({ app, onClose, onSaved }: { app: Application | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    company: app?.company || "", role: app?.role || "", url: app?.url || "", stage: app?.stage || "applied", channel: app?.channel || "direct",
    next_step: app?.next_step || "", next_date: app?.next_date || "", notes: app?.notes || "",
  });
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);

  async function save() {
    const r = app
      ? await fetch(`/api/applications/${app.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) })
      : await fetch(`/api/applications`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    if (!r.ok) return setErr((await r.json()).error);
    onSaved();
  }
  async function remove() {
    if (!app || !confirm(`Remove ${app.company} from your pipeline?`)) return;
    await fetch(`/api/applications/${app.id}`, { method: "DELETE" });
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-night/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal aria-labelledby="dlg-title" className="w-full max-w-lg animate-rise rounded-t-[18px] bg-white shadow-pop sm:rounded-[18px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 id="dlg-title" className="display text-[20px] font-semibold">{app ? "Edit application" : "Add an application"}</h2>
          <button className="btn-quiet !px-2" aria-label="Close" onClick={onClose}><Icon name="x" className="h-4 w-4" /></button>
        </div>
        <div className="grid max-h-[65vh] grid-cols-2 gap-4 overflow-y-auto px-6 py-5">
          <div><label className="label">Company</label><input className="input" value={f.company} onChange={set("company")} autoFocus={!app} /></div>
          <div><label className="label">Role</label><input className="input" value={f.role} onChange={set("role")} /></div>
          <div className="col-span-2"><label className="label">Link</label><input className="input" value={f.url} onChange={set("url")} placeholder="https://" /></div>
          <div><label className="label">Stage</label>
            <select className="input" value={f.stage} onChange={set("stage")}>{STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
          </div>
          <div><label className="label">How you applied</label>
            <select className="input" value={f.channel} onChange={set("channel")}>
              <option value="direct">Direct</option><option value="referral">Referral</option><option value="cold">Cold message</option>
            </select>
          </div>
          <div><label className="label">Next step</label><input className="input" value={f.next_step} onChange={set("next_step")} placeholder="e.g. HackerRank OA" /></div>
          <div><label className="label">Due date</label><input className="input" type="date" value={f.next_date} onChange={set("next_date")} /></div>
          <p className="col-span-2 -mt-2 text-[12px] text-muted">You get a Telegram reminder on the due date.</p>
          <div className="col-span-2"><label className="label">Notes</label><textarea className="textarea min-h-24" value={f.notes} onChange={set("notes")} /></div>
          {err && <div className="col-span-2 text-[13px] text-red-700">{err}</div>}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-6 py-4">
          {app && <button className="btn-quiet hover:!text-red-700" onClick={remove}>Remove</button>}
          {app?.url && <a className="btn-quiet" href={app.url} target="_blank" rel="noreferrer">Open link<Icon name="external" className="h-3.5 w-3.5" /></a>}
          <div className="ml-auto flex gap-2">
            <button className="btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={save}>{app ? "Save changes" : "Add application"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
