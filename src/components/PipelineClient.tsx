"use client";
import { useCallback, useEffect, useState } from "react";
import { STAGES, type Application } from "@/lib/pipelineTypes";
import { timeAgo } from "@/lib/text";

type Data = {
  apps: Application[];
  stats: { byChannel: Record<string, { sent: number; responded: number }>; funnel: { key: string; label: string; count: number }[]; total: number };
  speed: { medianMin: number | null; samples: number; under2h: number };
};

const STAGE_TIPS: Record<string, string> = {
  oa: "OA links usually expire in 3–5 days.",
  technical: "Revise DSA + CS fundamentals (OS, DBMS, CN, OOP).",
  hr: "Prepare: why this company, relocation, notice period / joining date.",
};
const STAGE_COLOR: Record<string, string> = {
  saved: "border-t-slate-300", applied: "border-t-indigo-400", oa: "border-t-violet-400", technical: "border-t-sky-400",
  hr: "border-t-teal-400", offer: "border-t-emerald-500", rejected: "border-t-red-300", ghosted: "border-t-slate-200",
};

export function PipelineClient() {
  const [data, setData] = useState<Data | null>(null);
  const [editing, setEditing] = useState<Application | null>(null);
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<number | null>(null);
  const load = useCallback(async () => setData(await (await fetch("/api/applications", { cache: "no-store" })).json()), []);
  useEffect(() => { void load(); }, [load]);

  async function patch(id: number, body: Partial<Application>) {
    setData((d) => d && { ...d, apps: d.apps.map((a) => (a.id === id ? { ...a, ...body } : a)) });
    await fetch(`/api/applications/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    void load();
  }

  if (!data) return <div className="text-sm text-muted">Loading…</div>;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="h1">Pipeline</h1>
          <p className="text-sm text-muted">Every application, its stage, and what&apos;s next. Drag cards between columns.</p>
        </div>
        <button className="btn-primary" onClick={() => setAdding(true)}>+ Add application</button>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-3">
          <div className="text-xs text-muted">Apply speed (posting → applied)</div>
          <div className="text-lg font-semibold">{data.speed.medianMin == null ? "—" : data.speed.medianMin < 60 ? `${data.speed.medianMin} min` : `${(data.speed.medianMin / 60).toFixed(1)} h`}</div>
          <div className="text-xs text-muted">{data.speed.samples ? `${data.speed.under2h}/${data.speed.samples} within 2 h` : "Tracked when you mark jobs as applied"}</div>
        </div>
        <div className="card p-3">
          <div className="text-xs text-muted">Response rate by channel</div>
          <div className="mt-1 space-y-0.5 text-sm">
            {Object.keys(data.stats.byChannel).length === 0 && <div className="text-muted">No applications yet</div>}
            {Object.entries(data.stats.byChannel).map(([ch, v]) => (
              <div key={ch} className="flex justify-between"><span className="capitalize">{ch}</span><span><b>{v.sent ? Math.round((v.responded / v.sent) * 100) : 0}%</b> <span className="text-muted">({v.responded}/{v.sent})</span></span></div>
            ))}
          </div>
        </div>
        <div className="card p-3">
          <div className="text-xs text-muted">Funnel</div>
          <div className="mt-1 flex items-end gap-1">
            {data.stats.funnel.slice(1, 6).map((s) => (
              <div key={s.key} className="flex-1 text-center">
                <div className="mx-auto rounded-t bg-indigo-200" style={{ height: `${Math.max(4, Math.min(48, s.count * 6))}px` }} />
                <div className="text-[10px] text-muted">{s.label.split(" ")[0]}</div>
                <div className="text-xs font-semibold">{s.count}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-4">
        {STAGES.map((s) => {
          const apps = data.apps.filter((a) => a.stage === s.key);
          return (
            <div key={s.key} className={`w-64 shrink-0 rounded-xl border border-t-4 border-line ${STAGE_COLOR[s.key]} bg-slate-50/70`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragId != null) void patch(dragId, { stage: s.key }); setDragId(null); }}>
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-sm font-semibold">{s.label}</span>
                <span className="text-xs text-muted">{apps.length}</span>
              </div>
              {STAGE_TIPS[s.key] && apps.length > 0 && <div className="px-3 pb-1 text-[11px] text-muted">{STAGE_TIPS[s.key]}</div>}
              <div className="min-h-24 space-y-2 p-2">
                {apps.map((a) => {
                  const due = a.next_date && a.next_date <= today;
                  return (
                    <div key={a.id} draggable onDragStart={() => setDragId(a.id)} onClick={() => setEditing(a)}
                      className="cursor-grab rounded-lg border border-line bg-white p-2.5 text-sm shadow-sm hover:border-slate-300 active:cursor-grabbing">
                      <div className="font-semibold">{a.company}</div>
                      <div className="truncate text-xs text-slate-600">{a.role}</div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                        <span className="chip bg-slate-100 capitalize text-slate-600">{a.channel}</span>
                        {a.job_closed_at && (
                          <span className={`chip ${a.stage === "saved" ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-500"}`}>
                            {a.stage === "saved" ? "❌ Posting closed" : "posting closed"}
                          </span>
                        )}
                        <span className="text-muted">{a.applied_at ? `applied ${timeAgo(a.applied_at)}` : `saved ${timeAgo(a.created_at)}`}</span>
                      </div>
                      {a.next_step && (
                        <div className={`mt-1.5 rounded px-1.5 py-1 text-[11px] ${due ? "bg-amber-100 text-amber-900" : "bg-slate-50 text-slate-600"}`}>
                          ⏭ {a.next_step}{a.next_date ? ` · ${a.next_date}` : ""}
                        </div>
                      )}
                      <select className="mt-2 w-full rounded border border-line bg-white px-1 py-0.5 text-[11px] md:hidden" value={a.stage}
                        onClick={(e) => e.stopPropagation()} onChange={(e) => patch(a.id, { stage: e.target.value as Application["stage"] })}>
                        {STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                      </select>
                    </div>
                  );
                })}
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
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="card w-full max-w-lg space-y-3 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="text-lg font-semibold">{app ? "Edit application" : "Add application"}</div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Company</label><input className="input" value={f.company} onChange={set("company")} /></div>
          <div><label className="label">Role</label><input className="input" value={f.role} onChange={set("role")} /></div>
          <div className="col-span-2"><label className="label">Link</label><input className="input" value={f.url} onChange={set("url")} placeholder="https://…" /></div>
          <div><label className="label">Stage</label>
            <select className="input" value={f.stage} onChange={set("stage")}>{STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
          </div>
          <div><label className="label">How you applied</label>
            <select className="input" value={f.channel} onChange={set("channel")}>
              <option value="direct">Direct</option><option value="referral">Referral</option><option value="cold">Cold message</option>
            </select>
          </div>
          <div><label className="label">Next step</label><input className="input" value={f.next_step} onChange={set("next_step")} placeholder="e.g. HackerRank OA" /></div>
          <div><label className="label">Due date (reminder on Telegram)</label><input className="input" type="date" value={f.next_date} onChange={set("next_date")} /></div>
          <div className="col-span-2"><label className="label">Notes</label><textarea className="input min-h-20" value={f.notes} onChange={set("notes")} /></div>
        </div>
        {err && <div className="text-sm text-red-600">{err}</div>}
        <div className="flex items-center gap-2">
          <button className="btn-primary" onClick={save}>Save</button>
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          {app?.url && <a className="btn-ghost" href={app.url} target="_blank" rel="noreferrer">Open link</a>}
          {app && <button className="btn-danger ml-auto" onClick={remove}>Remove</button>}
        </div>
      </div>
    </div>
  );
}
