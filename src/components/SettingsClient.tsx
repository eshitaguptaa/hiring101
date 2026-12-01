"use client";
import { useEffect, useState } from "react";
import type { AlertSettings, Profile } from "@/lib/settings";
import { ResumeUploader } from "./AtsClient";
import { Diagnostics } from "./Diagnostics";
import { Icon, Loading, PageHeader, Toggle } from "./ui";

type Status = {
  telegramToken: boolean; telegramChat: boolean; gemini: boolean; models: { fit?: string; ats?: string };
  usage: { fit: number; fitCap: number; ats: number; atsCap: number }; watchdog: boolean; appUrl: string | null; mode: "always" | "actions";
};
type Data = { profile: Profile; alerts: AlertSettings; status: Status; defaults: { profile: Profile; alerts: AlertSettings } };

const parseList = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

export function SettingsClient() {
  const [d, setD] = useState<Data | null>(null);
  const [p, setP] = useState<Profile | null>(null);
  const [a, setA] = useState<AlertSettings | null>(null);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tgMsg, setTgMsg] = useState("");
  const [lists, setLists] = useState({ cities: "", roleKeywords: "", excludeKeywords: "" });
  const fillLists = (pr: Profile) => setLists({ cities: pr.cities.join(", "), roleKeywords: pr.roleKeywords.join(", "), excludeKeywords: pr.excludeKeywords.join(", ") });
  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then((x: Data) => { setD(x); setP(x.profile); setA(x.alerts); fillLists(x.profile); });
  }, []);
  if (!d || !p || !a) return <div className="mx-auto max-w-[1000px]"><Loading /></div>;
  const s = d.status;
  const gh = s.mode === "actions";
  const upP = (x: Partial<Profile>) => { setP({ ...p, ...x }); setDirty(true); };
  const upA = (x: Partial<AlertSettings>) => { setA({ ...a, ...x }); setDirty(true); };
  const upL = (x: Partial<typeof lists>) => { setLists({ ...lists, ...x }); setDirty(true); };

  async function save() {
    setMsg({ t: "Saving…", ok: true });
    const r = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: { ...p, cities: parseList(lists.cities), roleKeywords: parseList(lists.roleKeywords), excludeKeywords: parseList(lists.excludeKeywords) }, alerts: a }) });
    const x = await r.json();
    setMsg(r.ok ? { t: `Saved. ${x.reevaluated} open jobs re-checked against your rules${gh ? "; the radar picks this up on its next run" : ""}.`, ok: true } : { t: "Couldn't save. Try again.", ok: false });
    if (r.ok) setDirty(false);
  }
  async function testTelegram() {
    setTgMsg("Sending…");
    const r = await fetch("/api/telegram/test", { method: "POST" });
    setTgMsg(r.ok ? "Sent. Did your phone ring?" : (await r.json()).error);
  }

  return (
    <div className="mx-auto max-w-[1000px] space-y-6">
      <PageHeader title="Settings" sub="Who you are, what counts as a match, and how loudly the radar should tell you." />

      <Section title="Connections" desc={gh ? "The radar runs on GitHub, so these keys live there as repository secrets." : "Keys live in the .env file next to the app."}>
        <div className="divide-y divide-line">
          <Conn ok={s.telegramChat && (gh || s.telegramToken)} title="Telegram alerts">
            {gh
              ? s.telegramChat ? "Linked. Every match rings your phone with sound." : <>Not linked yet. With <code>TELEGRAM_BOT_TOKEN</code> set as a GitHub secret, send <b>/start</b> to your bot. The radar links it on its next run and sends you a welcome message. This page shows it after the dashboard&apos;s next sync, within 5 minutes.</>
              : !s.telegramToken ? <>Create a bot with <b>@BotFather</b>, put its token in <code>TELEGRAM_BOT_TOKEN</code> in <code>.env</code> and restart.</>
              : !s.telegramChat ? <>Open your bot in Telegram and send <b>/start</b>.</>
              : <span className="flex flex-wrap items-center gap-2">Linked. Every match rings your phone. <button className="btn-ghost !h-7 text-[12.5px]" onClick={testTelegram}>Send a test alert</button><span className="text-muted">{tgMsg}</span></span>}
          </Conn>
          <Conn ok={s.gemini || gh} title="Gemini fit scores and keyword fixes" warn={!s.gemini && gh}>
            {s.gemini ? <>Fit scoring with <code>{s.models.fit || "auto"}</code>, {s.usage.fit} of {s.usage.fitCap} calls today. Keyword fixes with <code>{s.models.ats || "auto"}</code>, {s.usage.ats} of {s.usage.atsCap} today.</>
              : gh ? <>Fit scores come from the <code>GEMINI_API_KEY</code> secret on GitHub. Add the same key to <code>.env</code> on this PC to get keyword fixes on the ATS Check page.</>
              : <>Get a free key at aistudio.google.com and set <code>GEMINI_API_KEY</code>. Alerts still work without it, just without fit scores.</>}
          </Conn>
          <Conn ok={s.watchdog || gh} warn={gh} title="Watchdog">
            {gh ? <>Set the <code>HEALTHCHECK_URL</code> secret on GitHub (healthchecks.io, free) so Telegram tells you if runs stop.</>
              : s.watchdog ? "Pinging healthchecks.io. If the radar stops, Telegram tells you." : <>Set <code>HEALTHCHECK_URL</code> (healthchecks.io, free) so you hear about it if the radar goes down.</>}
          </Conn>
        </div>
      </Section>

      <Section title="Resume" desc="Used for ATS scores on every match. Upload a new PDF whenever you change it.">
        <ResumeUploader />
      </Section>

      <Section title="Eligibility" desc="Flags knock-out filters such as CGPA cutoffs, batch years and backlogs before you open a posting.">
        <div className="card space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Graduation batch"><input className="input num" type="number" value={p.batchYear} onChange={(e) => upP({ batchYear: Number(e.target.value) })} /></Field>
            <Field label="CGPA (out of 10)"><input className="input num" type="number" step="0.01" value={p.cgpa ?? ""} onChange={(e) => upP({ cgpa: e.target.value ? Number(e.target.value) : null })} /></Field>
            <Field label="Lowest % (10th, 12th or UG)"><input className="input num" type="number" value={p.percentage ?? ""} onChange={(e) => upP({ percentage: e.target.value ? Number(e.target.value) : null })} /></Field>
          </div>
          <Field label="Experience that still counts as eligible" hint={`A posting asking for more than this is marked “not eligible” and left out of your matches and alerts. Most fresher roles ask for 0 to 1 year.`}>
            <select className="input sm:max-w-[320px]" value={String(p.maxExperienceYears ?? 1)} onChange={(e) => upP({ maxExperienceYears: Number(e.target.value) })}>
              <option value="0">None: only roles for freshers (0 years)</option>
              <option value="1">Up to 1 year</option>
              <option value="2">Up to 2 years</option>
              <option value="3">Up to 3 years</option>
              <option value="4">Up to 4 years</option>
              <option value="5">Up to 5 years</option>
            </select>
          </Field>
          <Field label="Preferred cities" hint="Comma separated. Leave empty for all of India.">
            <input className="input" value={lists.cities} onChange={(e) => upL({ cities: e.target.value })} placeholder="Bengaluru, Hyderabad, Chennai" />
          </Field>
          <div className="divide-y divide-line border-t border-line">
            <Toggle checked={p.hasActiveBacklogs} onChange={(v) => upP({ hasActiveBacklogs: v })} label="I have active backlogs" hint="Flags postings that require none." />
            <Toggle checked={p.acceptBond} onChange={(v) => upP({ acceptBond: v })} label="Service bonds are fine" hint="Off: postings with a bond or service agreement are flagged." />
            <Toggle checked={p.acceptRemote} onChange={(v) => upP({ acceptRemote: v })} label="Include remote roles" />
            <Toggle checked={p.includeInternships} onChange={(v) => upP({ includeInternships: v })} label="Include internships" />
          </div>
        </div>
      </Section>

      <Section title="About you" desc="Kept private, in your encrypted data. Never in the public code.">
        <div className="card space-y-4 p-5">
          <Field label="About you" hint="Sent to the fit scorer. Keep it factual: degree, skills, internships, projects.">
            <textarea className="textarea min-h-28" value={p.aboutMe} onChange={(e) => upP({ aboutMe: e.target.value })} />
          </Field>
          <Field label="One line for referral requests" hint="Goes into the message copied by “Copy referral ask”.">
            <input className="input" value={p.referralIntro} onChange={(e) => upP({ referralIntro: e.target.value })} placeholder="I'm a 2027 CSE graduate from VIT Chennai with internships at…" />
          </Field>
        </div>
      </Section>

      <Section title="What counts as a match" desc="A posting matches when its title contains one of your role keywords and none of the ignored words.">
        <div className="card space-y-4 p-5">
          <Field label="Role keywords" hint="Comma separated.">
            <textarea className="textarea min-h-24 font-mono !text-[12.5px] leading-relaxed" value={lists.roleKeywords} onChange={(e) => upL({ roleKeywords: e.target.value })} />
          </Field>
          <Field label="Title words to always ignore">
            <textarea className="textarea min-h-20 font-mono !text-[12.5px] leading-relaxed" value={lists.excludeKeywords} onChange={(e) => upL({ excludeKeywords: e.target.value })} />
          </Field>
        </div>
      </Section>

      <Section title="Alerts" desc="Every match rings. These only set its label. Getting too many pings? Raise the good-match threshold.">
        <div className="card grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Dream match needs fit of at least" hint="Also needs a contact at the company or a new-grad drive."><input className="input num" type="number" value={a.redMinFit} onChange={(e) => upA({ redMinFit: Number(e.target.value) })} /></Field>
          <Field label="Good match needs fit of at least"><input className="input num" type="number" value={a.yellowMinFit} onChange={(e) => upA({ yellowMinFit: Number(e.target.value) })} /></Field>
          <Field label="Apply now: postings younger than (hours)"><input className="input num" type="number" value={a.applyNowHours} onChange={(e) => upA({ applyNowHours: Number(e.target.value) })} /></Field>
          <Field label="Apply now: fit of at least"><input className="input num" type="number" value={a.applyNowMinFit} onChange={(e) => upA({ applyNowMinFit: Number(e.target.value) })} /></Field>
        </div>
      </Section>

      <Section title="Self-check" desc="A live test of the job feeds you depend on, Telegram, Gemini and the radar. Run it after setup or when something feels off.">
        <Diagnostics />
      </Section>

      <div className={`sticky bottom-20 z-10 flex flex-wrap items-center gap-3 rounded-[14px] border p-3 pl-4 shadow-lift backdrop-blur transition-colors md:bottom-5 ${dirty ? "border-brand/30 bg-white/95" : "border-line bg-white/85"}`}>
        <span className={`text-[13px] ${msg && !msg.ok ? "text-red-700" : "text-muted"}`}>{dirty ? "You have unsaved changes." : msg?.t || "All changes saved."}</span>
        <div className="ml-auto flex gap-2">
          <button className="btn-quiet" onClick={() => { setP(d.defaults.profile); setA(d.defaults.alerts); fillLists(d.defaults.profile); setDirty(true); }}>Reset to defaults</button>
          <button className="btn-primary" onClick={save} disabled={!dirty}>Save settings</button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-line pt-6 md:grid-cols-[240px_1fr] md:gap-8">
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">{desc}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
function Conn({ ok, warn, title, children }: { ok: boolean; warn?: boolean; title: string; children: React.ReactNode }) {
  const state = ok && !warn ? "ok" : ok ? "info" : "todo";
  return (
    <div className="card mb-2 flex gap-3.5 p-4 last:mb-0">
      <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full ${state === "ok" ? "bg-emerald-50 text-emerald-700" : state === "info" ? "bg-sunk text-muted ring-1 ring-line" : "bg-amber-50 text-amber-700"}`}>
        <Icon name={state === "ok" ? "check" : state === "info" ? "github" : "alert"} className="h-3.5 w-3.5" strokeWidth={state === "ok" ? 2.4 : 1.8} />
      </span>
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-ink">{title}</div>
        <div className="mt-0.5 text-[13px] leading-relaxed text-muted">{children}</div>
      </div>
    </div>
  );
}
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <div><label className="label">{label}</label>{children}{hint && <p className="mt-1 text-[12px] text-muted">{hint}</p>}</div>;
}
