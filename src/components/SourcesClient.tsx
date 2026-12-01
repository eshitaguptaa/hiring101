"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { timeAgo } from "@/lib/text";
import { Empty, Icon, Loading, Monogram, PageHeader, Segmented } from "./ui";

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
  if (c.tier === "nonindia") return "Daily";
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
    setImportMsg(`Added ${d.added} ${d.added === 1 ? "board" : "boards"}. ${d.queued} ${d.queued === 1 ? "name" : "names"} queued for auto-discovery.${d.unknown.length ? ` Couldn't recognise: ${d.unknown.slice(0, 3).join(", ")}.` : ""}`);
    setImportText("");
    void load();
  }

  if (!data) return <div className="mx-auto max-w-[1180px]"><Loading /></div>;
  const count = (t: typeof tab) => data.companies.filter((c) =>
    t === "contacts" ? c.is_contact : t === "errors" ? c.tier === "normal" && c.consecutive_failures > 0 : t === "nonindia" ? c.tier === "nonindia" : t === "off" ? c.tier === "disabled" || c.muted : c.tier === "normal").length;
  const tabs = ([["watch", "Watching"], ["contacts", "Contacts"], ["errors", "Failing"], ["nonindia", "No India roles"], ["off", "Muted or off"]] as const).map(([k, l]) => [k, l, count(k)] as const);
  const nc = data.notCovered;

  return (
    <div className="mx-auto max-w-[1180px] space-y-6">
      <PageHeader title="Sources" sub={<>Every careers board the radar watches.{data.discovery.total > 0 && <> Auto-discovery has tried {data.discovery.probed} of {data.discovery.total} company names and found {data.discovery.found} boards.</>}</>} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Which boards" value={tab} options={tabs} onChange={setTab} />
        <div className="relative w-full sm:w-64">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
          <input className="input !pl-9" placeholder="Search companies" aria-label="Search companies" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {rows.length === 0 ? <Empty icon="sources" title={q ? "No company by that name here" : "Nothing in this list"} /> : (
      <div className="card overflow-hidden">
        <div className="max-h-[70vh] overflow-auto">
        <table className="w-full min-w-[860px] text-[13px]">
          <thead className="sticky top-0 z-[1] bg-sunk text-left text-[12px] font-medium text-muted shadow-[0_1px_0_var(--color-line)]">
            <tr>
              <th className="px-4 py-2.5 font-medium">Company</th><th className="px-3 py-2.5 font-medium">Status</th>
              <th className="px-3 py-2.5 font-medium">Last checked</th><th className="px-3 py-2.5 text-right font-medium">India jobs</th><th className="px-3 py-2.5 text-right font-medium">Matches</th>
              <th className="px-3 py-2.5 font-medium">Checked every</th><th className="px-3 py-2.5 font-medium">Contact</th><th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.slice(0, 400).map((c) => (
              <tr key={c.id} className={`group hover:bg-sunk/70 ${c.muted ? "opacity-55" : ""}`}>
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Monogram name={c.name} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{c.name}</div>
                      <div className="text-[11.5px] text-muted">{c.ats}{c.source === "discovered" ? ", found automatically" : ""}</div>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2.5"><Status c={c} /></td>
                <td className="px-3 py-2.5 text-muted">{timeAgo(c.last_checked_at)}</td>
                <td className="num px-3 py-2.5 text-right text-ink-2">{c.india_jobs}</td>
                <td className="num px-3 py-2.5 text-right font-semibold text-ink">{c.matches || <span className="font-normal text-faint">0</span>}</td>
                <td className="px-3 py-2.5 text-muted">{c.tier === "disabled" ? "Never" : cadence(c)}</td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <input type="checkbox" className="h-4 w-4 accent-[#0e7c70]" aria-label={`${c.name} is a contact company`} checked={!!c.is_contact} onChange={(e) => patch(c.id, { is_contact: e.target.checked })} />
                    {!!c.is_contact && (
                      <input className="h-7 w-28 rounded-[7px] border border-line px-2 text-[12px] outline-none focus:border-brand" defaultValue={c.contact_name || ""} placeholder="Their name" aria-label="Contact name"
                        onBlur={(e) => e.target.value !== (c.contact_name || "") && patch(c.id, { contact_name: e.target.value })} />
                    )}
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                  <div className="flex justify-end gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                    {c.ats !== "unsupported" && c.tier !== "disabled" && <button className="btn-quiet !h-7 !px-2 text-[12px] !text-brand" onClick={() => patch(c.id, { checkNow: true })}>Check now</button>}
                    <button className="btn-quiet !h-7 !px-2 text-[12px]" onClick={() => patch(c.id, { muted: !c.muted })}>{c.muted ? "Unmute" : "Mute"}</button>
                    {c.ats !== "unsupported" && (
                      <button className="btn-quiet !h-7 !px-2 text-[12px]" onClick={() => patch(c.id, { tier: c.tier === "disabled" ? "normal" : "disabled" })}>{c.tier === "disabled" ? "Turn on" : "Turn off"}</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {rows.length > 400 && <div className="border-t border-line px-4 py-2.5 text-[12.5px] text-muted">Showing 400 of {rows.length}. Search to narrow it down.</div>}
      </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <section className="card" id="not-covered">
          <div className="panel-head">
            <div>
              <h2 className="h2">Not covered: check these yourself</h2>
              <p className="text-[12.5px] text-muted">The radar can&apos;t alert you about these. Open their careers pages about once a day.</p>
            </div>
          </div>
          <div className="space-y-5 p-5">
            <div>
              <h3 className="mb-2 text-[13px] font-semibold text-ink">No readable job feed <span className="num font-normal text-muted">{nc.manual.length}</span></h3>
              {nc.manual.length === 0 && <p className="text-[13px] text-muted">None.</p>}
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {nc.manual.map((m) => (
                  <li key={m.id}>
                    <a className={`flex items-center gap-2.5 rounded-[10px] border border-line px-3 py-2 ${m.url ? "hover:border-line-strong hover:bg-sunk" : ""}`} href={m.url || undefined} target="_blank" rel="noreferrer">
                      <Monogram name={m.name} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-ink">{m.name}{m.is_contact ? <span className="ml-1.5 text-[11.5px] font-normal text-[#2f4f9e]">contact</span> : null}</span>
                        {m.note && <span className="block truncate text-[11.5px] text-muted">{m.note}</span>}
                      </span>
                      {m.url && <Icon name="external" className="h-3.5 w-3.5 text-faint" />}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            {nc.failing.length > 0 && (
              <div>
                <h3 className="mb-2 text-[13px] font-semibold text-red-700">Feed failing right now <span className="num font-normal">{nc.failing.length}</span></h3>
                <ul className="space-y-1 text-[13px]">
                  {nc.failing.map((f) => <li key={f.id}><span className="font-medium">{f.name}</span> <span className="text-muted">failed {f.consecutive_failures} times: {f.last_error?.slice(0, 120)}</span></li>)}
                </ul>
              </div>
            )}
            <div>
              <h3 className="mb-1.5 text-[13px] font-semibold text-ink">Board not found yet <span className="num font-normal text-muted">{nc.notFound.length}{nc.pending ? `, ${nc.pending} still being checked` : ""}</span></h3>
              {nc.notFound.length
                ? <div className="flex flex-wrap gap-1.5">{nc.notFound.map((n) => <span key={n} className="chip border-line bg-sunk text-ink-2">{n}</span>)}</div>
                : <p className="text-[13px] text-muted">None yet.</p>}
              <p className="mt-2 text-[12.5px] text-muted">If you know one of these uses Greenhouse, Lever, Ashby, SmartRecruiters or Workday, add its careers link and it joins the radar.</p>
            </div>
          </div>
        </section>

        <section className="card lg:sticky lg:top-6">
          <div className="panel-head"><h2 className="h2">Add companies</h2></div>
          <div className="space-y-3 p-5">
            <p className="text-[13px] leading-relaxed text-muted">
              One per line, hundreds at once if you like. Paste a careers link (Greenhouse, Lever, Ashby, SmartRecruiters and Workday are recognised), or just a company name to have the radar look for its board.
            </p>
            <textarea className="textarea min-h-36 font-mono !text-[12.5px] leading-relaxed" value={importText} onChange={(e) => setImportText(e.target.value)} placeholder={"Razorpay\nhttps://jobs.lever.co/cred\nhttps://adobe.wd5.myworkdayjobs.com/external_university"} />
            <div className="flex items-center gap-3">
              <button className="btn-primary" disabled={!importText.trim()} onClick={doImport}><Icon name="plus" className="h-4 w-4" />Add to the radar</button>
            </div>
            {importMsg && <p className="text-[13px] text-emerald-700">{importMsg}</p>}
          </div>
        </section>
      </div>
    </div>
  );
}

function Status({ c }: { c: Company }) {
  const [label, cls, title] = c.ats === "unsupported" ? ["No public feed", "border-amber-100 bg-amber-50 text-amber-800", c.last_error]
    : c.tier === "disabled" ? ["Off", "border-line bg-sunk text-muted", null]
    : c.consecutive_failures > 0 ? [`Failing, ${c.consecutive_failures}×`, "border-red-100 bg-red-50 text-red-700", c.last_error]
    : c.last_ok_at ? ["Healthy", "border-emerald-100 bg-emerald-50 text-emerald-700", null] : ["Waiting", "border-line bg-sunk text-muted", null];
  return <span className={`chip ${cls}`} title={title || undefined}>{label}</span>;
}
