"use client";
import { useEffect, useState } from "react";
import type { AlertSettings, Profile } from "@/lib/settings";
import { ResumeUploader } from "./AtsClient";
import { Diagnostics } from "./Diagnostics";

type Status = {
  telegramToken: boolean; telegramChat: boolean; gemini: boolean; models: { fit?: string; ats?: string };
  usage: { fit: number; fitCap: number; ats: number; atsCap: number }; watchdog: boolean; appUrl: string | null; auth: boolean;
};
type Data = { profile: Profile; alerts: AlertSettings; status: Status; defaults: { profile: Profile; alerts: AlertSettings } };

const parseList = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

export function SettingsClient() {
  const [d, setD] = useState<Data | null>(null);
  const [p, setP] = useState<Profile | null>(null);
  const [a, setA] = useState<AlertSettings | null>(null);
  const [msg, setMsg] = useState("");
  const [tgMsg, setTgMsg] = useState("");
  const [lists, setLists] = useState({ cities: "", roleKeywords: "", excludeKeywords: "" });
  const fillLists = (pr: Profile) => setLists({ cities: pr.cities.join(", "), roleKeywords: pr.roleKeywords.join(", "), excludeKeywords: pr.excludeKeywords.join(", ") });
  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then((x: Data) => { setD(x); setP(x.profile); setA(x.alerts); fillLists(x.profile); });
  }, []);
  if (!d || !p || !a) return <div className="text-sm text-muted">Loading…</div>;
  const s = d.status;

  async function save() {
    setMsg("Saving…");
    const r = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: { ...p, cities: parseList(lists.cities), roleKeywords: parseList(lists.roleKeywords), excludeKeywords: parseList(lists.excludeKeywords) }, alerts: a }) });
    const x = await r.json();
    setMsg(r.ok ? `Saved · re-checked ${x.reevaluated} open jobs against your new rules` : "Failed to save");
  }
  async function testTelegram() {
    setTgMsg("Sending…");
    const r = await fetch("/api/telegram/test", { method: "POST" });
    setTgMsg(r.ok ? "Sent — did your phone ring?" : (await r.json()).error);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <h1 className="h1">Settings</h1>

      <section className="card p-5">
        <div className="h2 mb-3">Connections</div>
        <div className="grid gap-3 text-sm md:grid-cols-2">
          <Row ok={s.telegramToken && s.telegramChat} title="Telegram alerts (always with sound)">
            {!s.telegramToken ? <>Create a bot with <b>@BotFather</b>, put the token in <code>TELEGRAM_BOT_TOKEN</code> in <code>.env</code>, restart.</>
              : !s.telegramChat ? <>Open your bot in Telegram and send <b>/start</b> (the worker must be running).</>
              : <span className="flex items-center gap-2">Linked. <button className="btn-ghost !py-0.5 text-xs" onClick={testTelegram}>Send test alert</button> <span className="text-xs text-muted">{tgMsg}</span></span>}
          </Row>
          <Row ok={s.gemini} title="Gemini (fit scoring + keyword fixes)">
            {s.gemini ? <>Fit: <code>{s.models.fit || "auto"}</code> · {s.usage.fit}/{s.usage.fitCap} today<br />Fixes: <code>{s.models.ats || "auto"}</code> · {s.usage.ats}/{s.usage.atsCap} today</>
              : <>Get a free key at aistudio.google.com and set <code>GEMINI_API_KEY</code>. Without it, alerts still work — just no fit score.</>}
          </Row>
          <Row ok={s.watchdog} title="Watchdog">
            {s.watchdog ? "Pinging healthchecks.io every minute. If the Radar stops, you get a Telegram alert." : <>Set <code>HEALTHCHECK_URL</code> (healthchecks.io, free) so you&apos;re told if the Radar goes down.</>}
          </Row>
          <Row ok={s.auth} title="Password protection">
            {s.auth ? "On." : <>Set <code>APP_PASSWORD</code> before putting this on the internet.</>}
          </Row>
        </div>
      </section>

      <Diagnostics />

      <ResumeUploader />

      <section className="card space-y-4 p-5">
        <div className="h2">Your eligibility</div>
        <p className="text-xs text-muted">Used to flag knock-out filters (CGPA cutoffs, batch years, backlogs) before you open a posting.</p>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Graduation batch"><input className="input" type="number" value={p.batchYear} onChange={(e) => setP({ ...p, batchYear: Number(e.target.value) })} /></Field>
          <Field label="CGPA (out of 10)"><input className="input" type="number" step="0.01" value={p.cgpa ?? ""} onChange={(e) => setP({ ...p, cgpa: e.target.value ? Number(e.target.value) : null })} /></Field>
          <Field label="Lowest % (10th/12th/UG)"><input className="input" type="number" value={p.percentage ?? ""} onChange={(e) => setP({ ...p, percentage: e.target.value ? Number(e.target.value) : null })} /></Field>
          <Field label="Preferred cities (empty = all)"><input className="input" value={lists.cities} onChange={(e) => setLists({ ...lists, cities: e.target.value })} placeholder="Bengaluru, Hyderabad" /></Field>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Check v={p.hasActiveBacklogs} on={(v) => setP({ ...p, hasActiveBacklogs: v })} label="I have active backlogs" />
          <Check v={p.acceptBond} on={(v) => setP({ ...p, acceptBond: v })} label="OK with service bonds" />
          <Check v={p.acceptRemote} on={(v) => setP({ ...p, acceptRemote: v })} label="Include remote roles" />
          <Check v={p.includeInternships} on={(v) => setP({ ...p, includeInternships: v })} label="Include internships" />
        </div>
        <Field label="About you (sent to the fit scorer — keep it factual)">
          <textarea className="input min-h-20" value={p.aboutMe} onChange={(e) => setP({ ...p, aboutMe: e.target.value })} />
        </Field>
        <Field label="One line about you for referral requests (e.g. your degree, college and internships)">
          <input className="input" value={p.referralIntro} onChange={(e) => setP({ ...p, referralIntro: e.target.value })} />
        </Field>
        <Field label="Role keywords that count as a match (comma separated)">
          <textarea className="input min-h-20 font-mono text-xs" value={lists.roleKeywords} onChange={(e) => setLists({ ...lists, roleKeywords: e.target.value })} />
        </Field>
        <Field label="Title words to always ignore">
          <textarea className="input min-h-16 font-mono text-xs" value={lists.excludeKeywords} onChange={(e) => setLists({ ...lists, excludeKeywords: e.target.value })} />
        </Field>
      </section>

      <section className="card space-y-4 p-5">
        <div className="h2">Alerts</div>
        <p className="text-xs text-muted">Every match rings. These only set the label: 🔴 dream match (contact company or new-grad drive), 🟡 good match, ⚪ worth a look. Too many pings? Raise the yellow threshold.</p>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="🔴 needs fit ≥"><input className="input" type="number" value={a.redMinFit} onChange={(e) => setA({ ...a, redMinFit: Number(e.target.value) })} /></Field>
          <Field label="🟡 needs fit ≥"><input className="input" type="number" value={a.yellowMinFit} onChange={(e) => setA({ ...a, yellowMinFit: Number(e.target.value) })} /></Field>
          <Field label="Apply Now window (hours)"><input className="input" type="number" value={a.applyNowHours} onChange={(e) => setA({ ...a, applyNowHours: Number(e.target.value) })} /></Field>
          <Field label="Apply Now min fit"><input className="input" type="number" value={a.applyNowMinFit} onChange={(e) => setA({ ...a, applyNowMinFit: Number(e.target.value) })} /></Field>
        </div>
      </section>

      <div className="sticky bottom-16 flex items-center gap-3 rounded-xl border border-line bg-white/90 p-3 backdrop-blur md:bottom-4">
        <button className="btn-primary" onClick={save}>Save settings</button>
        <button className="btn-ghost" onClick={() => { setP(d.defaults.profile); setA(d.defaults.alerts); fillLists(d.defaults.profile); }}>Reset to defaults</button>
        <span className="text-sm text-muted">{msg}</span>
      </div>
    </div>
  );
}

function Row({ ok, title, children }: { ok: boolean; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="mb-1 flex items-center gap-2 font-medium"><span>{ok ? "✅" : "⚠️"}</span>{title}</div>
      <div className="text-xs leading-relaxed text-slate-600">{children}</div>
    </div>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="label">{label}</label>{children}</div>;
}
function Check({ v, on, label }: { v: boolean; on: (v: boolean) => void; label: string }) {
  return <label className="flex items-center gap-2"><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} />{label}</label>;
}
