"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { timeAgo } from "@/lib/text";

type Company = {
  id: number; name: string; ats: string; slug: string; tier: string; is_contact: number; contact_name: string | null; muted: number;
  last_checked_at: number | null; last_ok_at: number | null; consecutive_failures: number; last_error: string | null;
  open_jobs: number; india_jobs: number; last_fresher_post_at: number | null; source: string; next_check_at: number; matches: number;
};
type NotCovered = {
  manual: { id: number; name: string; is_contact: number; url: string | null; note: string | null }[];
  failing: { id: number; name: string; is_contact: number; consecutive_failures: number; last_error: string | null }[];
  notFound: string[]; pending: number;
};
type Data = { companies: Company[]; discovery: { total: number; probed: number; found: number }; notCovered: NotCovered };

function cadence(c: Company) {
  if (c.tier === "nonindia") return "daily";
  if (c.is_contact) return "1 min";
  if (c.last_fresher_post_at && Date.now() - c.last_fresher_post_at < 30 * 86400_000) return "3 min";
  return "5 min";
}

export function SourcesClient() {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<"watch" | "contacts" | "errors" | "nonindia" | "off">("watch");
  const [q, setQ] = useState("");
  const [importText, setImportText] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const load = useCallback(async () => setData(await (await fetch("/api/sources", { cache: "no-store" })).json()), []);
  useEffect(() => { void load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    return data.companies.filter((c) => {
      if (q && !c.name.toLowerCase().includes(q.toLowerCase())) return false;
      if (tab === "contacts") return !!c.is_contact;
      if (tab === "errors") return c.tier === "normal" && c.consecutive_failures > 0;
      if (tab === "nonindia") return c.tier === "nonindia";
      if (tab === "off") return c.tier === "disabled" || !!c.muted;
      return c.tier === "normal";
    });
  }, [data, tab, q]);

  async function patch(id: number, body: Record<string, unknown>) {
    await fetch(`/api/sources/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    void load();
  }
  async function doImport() {
    const r = await fetch("/api/sources", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines: importText }) });
    const d = await r.json();
    setImportMsg(`${d.added} board(s) added · ${d.queued} name(s) queued for auto-discovery${d.unknown.length ? ` · couldn't recognise: ${d.unknown.slice(0, 3).join(", ")}` : ""}`);
    setImportText("");
    void load();
  }

  if (!data) return <div className="text-sm text-muted">Loading…</div>;
  const count = (t: typeof tab) => data.companies.filter((c) =>
    t === "contacts" ? c.is_contact : t === "errors" ? c.tier === "normal" && c.consecutive_failures > 0 : t === "nonindia" ? c.tier === "nonindia" : t === "off" ? c.tier === "disabled" || c.muted : c.tier === "normal").length;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="h1">Sources</h1>
        <p className="text-sm text-muted">
          Every career board the Radar watches. Contacts are checked every minute, companies that hired freshers in the last 30 days every 3 min, the rest every 5 min.
          Auto-discovery has probed {data.discovery.probed}/{data.discovery.total} company names and found {data.discovery.found} boards.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap rounded-lg border border-line bg-white p-0.5 text-sm">
          {([["watch", "Watching"], ["contacts", "Contacts"], ["errors", "Erroring"], ["nonindia", "No India roles"], ["off", "Muted / off"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`rounded-md px-3 py-1 ${tab === k ? "bg-brand text-white" : "text-slate-600"}`}>{l} <span className="opacity-70">{count(k)}</span></button>
          ))}
        </div>
        <input className="input !w-56 !py-1.5" placeholder="Search company" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2">Company</th><th className="px-3 py-2">Platform</th><th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Checked</th><th className="px-3 py-2 text-right">India jobs</th><th className="px-3 py-2 text-right">Matches</th>
              <th className="px-3 py-2">Every</th><th className="px-3 py-2">Contact</th><th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.slice(0, 400).map((c) => (
              <tr key={c.id} className={c.muted ? "opacity-50" : ""}>
                <td className="px-3 py-2 font-medium">{c.name}{c.source === "discovered" && <span className="ml-1 text-[10px] text-muted">auto</span>}</td>
                <td className="px-3 py-2 text-xs text-muted">{c.ats}</td>
                <td className="px-3 py-2 text-xs">
                  {c.ats === "unsupported" ? <span className="text-amber-700" title={c.last_error || ""}>No public feed</span>
                    : c.tier === "disabled" ? <span className="text-muted">Off</span>
                    : c.consecutive_failures > 0 ? <span className="text-red-600" title={c.last_error || ""}>Error ×{c.consecutive_failures}</span>
                    : c.last_ok_at ? <span className="text-emerald-700">OK</span> : <span className="text-muted">Waiting</span>}
                </td>
                <td className="px-3 py-2 text-xs text-muted">{timeAgo(c.last_checked_at)}</td>
                <td className="px-3 py-2 text-right">{c.india_jobs}</td>
                <td className="px-3 py-2 text-right font-semibold">{c.matches || ""}</td>
                <td className="px-3 py-2 text-xs text-muted">{c.tier === "disabled" ? "—" : cadence(c)}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1">
                    <input type="checkbox" checked={!!c.is_contact} onChange={(e) => patch(c.id, { is_contact: e.target.checked })} />
                    {!!c.is_contact && (
                      <input className="w-28 rounded border border-line px-1.5 py-0.5 text-xs" defaultValue={c.contact_name || ""} placeholder="Name"
                        onBlur={(e) => e.target.value !== (c.contact_name || "") && patch(c.id, { contact_name: e.target.value })} />
                    )}
                  </div>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-xs">
                  {c.ats !== "unsupported" && c.tier !== "disabled" && <button className="text-brand hover:underline" onClick={() => patch(c.id, { checkNow: true })}>Check now</button>}
                  <button className="ml-3 text-muted hover:text-ink" onClick={() => patch(c.id, { muted: !c.muted })}>{c.muted ? "Unmute" : "Mute"}</button>
                  {c.ats !== "unsupported" && (
                    <button className="ml-3 text-muted hover:text-ink" onClick={() => patch(c.id, { tier: c.tier === "disabled" ? "normal" : "disabled" })}>{c.tier === "disabled" ? "Enable" : "Disable"}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <div className="px-4 py-8 text-center text-sm text-muted">Nothing here.</div>}
        {rows.length > 400 && <div className="px-4 py-2 text-xs text-muted">Showing 400 of {rows.length}. Use search to narrow.</div>}
      </div>

      <div className="card space-y-4 p-4" id="not-covered">
        <div>
          <div className="font-semibold">Not covered — check these by hand</div>
          <p className="text-xs text-muted">The Radar can&apos;t alert you about these. Open their careers pages yourself, ideally once a day.</p>
        </div>
        <div>
          <div className="mb-1 text-[13px] font-semibold text-ink">No readable job feed ({data.notCovered.manual.length})</div>
          <ul className="divide-y divide-line text-sm">
            {data.notCovered.manual.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span><span className="font-medium">{m.name}</span>{m.is_contact ? <span className="ml-1 text-[10px] text-muted">contact</span> : null}{m.note && <span className="ml-2 text-xs text-muted">{m.note}</span>}</span>
                {m.url && <a className="text-brand hover:underline" href={m.url} target="_blank" rel="noreferrer">Open careers page ↗</a>}
              </li>
            ))}
          </ul>
        </div>
        {data.notCovered.failing.length > 0 && (
          <div>
            <div className="mb-1 text-[13px] font-semibold text-red-700">Feed failing right now ({data.notCovered.failing.length})</div>
            <ul className="text-sm">
              {data.notCovered.failing.map((f) => <li key={f.id} className="py-0.5"><span className="font-medium">{f.name}</span> <span className="text-xs text-muted">failed {f.consecutive_failures}× — {f.last_error?.slice(0, 120)}</span></li>)}
            </ul>
          </div>
        )}
        <div>
          <div className="mb-1 text-[13px] font-semibold text-ink">Board not found by auto-discovery ({data.notCovered.notFound.length}{data.notCovered.pending ? `, ${data.notCovered.pending} still being checked` : ""})</div>
          {data.notCovered.notFound.length
            ? <p className="text-xs leading-relaxed text-muted">{data.notCovered.notFound.join(" · ")}</p>
            : <p className="text-xs text-muted">None yet.</p>}
          <p className="mt-1 text-xs text-muted">If you know one of these uses Greenhouse, Lever, Ashby, SmartRecruiters or Workday, paste its careers link below and it joins the Radar.</p>
        </div>
      </div>

      <div className="card space-y-3 p-4">
        <div className="font-semibold">Add companies</div>
        <p className="text-xs text-muted">
          One per line. Paste a careers URL (Greenhouse, Lever, Ashby, SmartRecruiters or Workday — detected automatically), e.g.
          <code className="mx-1 rounded bg-slate-100 px-1">https://jobs.lever.co/cred</code>, or just a company name to queue it for auto-discovery.
          You can paste hundreds at once.
        </p>
        <textarea className="input min-h-28 font-mono text-xs" value={importText} onChange={(e) => setImportText(e.target.value)} placeholder={"Razorpay\nhttps://boards.greenhouse.io/phonepe\nAdobe University, https://adobe.wd5.myworkdayjobs.com/external_university"} />
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={!importText.trim()} onClick={doImport}>Add</button>
          {importMsg && <span className="text-sm text-emerald-700">{importMsg}</span>}
        </div>
      </div>
    </div>
  );
}
