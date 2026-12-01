"use client";
import Link from "next/link";
import { useState } from "react";
import type { FeedJob } from "@/lib/radarData";
import { timeAgo } from "@/lib/text";
import { postedTs } from "@/lib/format";

const BAR: Record<string, string> = { red: "bg-red-500", yellow: "bg-amber-400", white: "bg-slate-300" };
const PRI_LABEL: Record<string, string> = { red: "Dream match", yellow: "Good match", white: "Worth a look" };
const DISMISS_REASONS = ["Too senior", "Wrong stack", "Wrong city", "Not eligible", "Not interested", "Already applied elsewhere"];

/** Clipboard API needs HTTPS; fall back to a prompt the user can copy from. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    window.prompt("Copy this message:", text);
  }
}

function openFor(from: number, to: number): string {
  const m = Math.max(0, Math.round((to - from) / 60000));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} days`;
}

/** Your one-line intro comes from Settings (stored privately), not from the code. */
let introCache: Promise<string> | null = null;
export function referralIntro(): Promise<string> {
  introCache ??= fetch("/api/settings").then((r) => r.json()).then((d: { profile?: { referralIntro?: string } }) => d.profile?.referralIntro || "I think I'm a strong fit").catch(() => "I think I'm a strong fit");
  return introCache;
}

export async function copyReferral(j: FeedJob) {
  await copyText(referralText(j, await referralIntro()));
}

export function referralText(j: FeedJob, intro = "I think I'm a strong fit"): string {
  return `Hi${j.contact_name ? ` ${j.contact_name.split(" ")[0]}` : ""}! Hope you're doing well. ${j.company} just opened "${j.title}"${j.locations[0] ? ` (${j.locations[0]})` : ""} — job ID ${j.ext_id.replace(/^\/job\/.*_/, "")}.\n${j.url}\n\n${intro.replace(/[.\s]+$/, "")}${j.must_skills?.length ? ` (${j.must_skills.slice(0, 3).join(", ")})` : ""}. Would you be open to referring me? I can send my resume right away. Thank you!`;
}

export function Badges({ j, compact = false }: { j: FeedJob; compact?: boolean }) {
  const b: React.ReactNode[] = [];
  if (j.is_newgrad) b.push(<span key="ng" className="chip bg-violet-100 text-violet-800">🎓 New-grad drive</span>);
  if (j.eligible === "yes") b.push(<span key="el" className="chip bg-emerald-50 text-emerald-700">Eligible ✓</span>);
  if (j.eligible === "no") b.push(<span key="el" className="chip bg-red-50 text-red-700">Not eligible</span>);
  if (j.batch_years.length) b.push(<span key="by" className="chip bg-slate-100 text-slate-700">Batch {j.batch_years.join("/")}</span>);
  if (j.exp_min != null) b.push(<span key="ex" className={`chip ${j.exp_min <= 1 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{j.exp_min <= 1 ? `${j.exp_min}–1 yrs` : `${j.exp_min}+ yrs`}</span>);
  if (j.fit_score != null) b.push(<span key="fit" className={`chip ${j.fit_score >= 70 ? "bg-indigo-100 text-indigo-800" : j.fit_score >= 55 ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-600"}`}>Fit {j.fit_score}</span>);
  else if (j.rule_pass) b.push(<span key="fit" className="chip bg-slate-50 text-slate-500">Fit pending</span>);
  if (j.ats_score != null) b.push(<span key="ats" className={`chip ${j.ats_verdict === "Pass" ? "bg-emerald-50 text-emerald-700" : j.ats_verdict === "Borderline" ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700"}`}>ATS {j.ats_score} · {j.ats_verdict}</span>);
  if (j.is_contact) b.push(<span key="ct" className="chip bg-sky-50 text-sky-800">👥 Contact{j.contact_name ? `: ${j.contact_name}` : ""}</span>);
  if (j.repost_count > 0) b.push(<span key="rp" className="chip bg-orange-50 text-orange-800">♻️ Reposted {j.repost_count}×</span>);
  if (j.is_ghost) b.push(<span key="gh" className="chip bg-slate-100 text-slate-500">👻 Likely evergreen</span>);
  if (!compact) for (const d of j.dealbreakers.filter((d) => !["batch", "experience"].includes(d.kind)))
    b.push(<span key={d.label} className={`chip ${d.blocking ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>⚠️ {d.label}</span>);
  return <div className="flex flex-wrap gap-1">{b}</div>;
}

export function JobCard({ j, now, onChange, compact = false }: { j: FeedJob; now: number; onChange: () => void; compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [dismissOpen, setDismissOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ts = postedTs(j);
  const fresh = now - ts < 2 * 3600_000;

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    await fetch(`/api/jobs/${j.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    setBusy(null);
    setDismissOpen(false);
    onChange();
  }

  return (
    <div className={`card relative overflow-hidden p-4 pl-5 ${j.status === "pipeline" ? "opacity-70" : ""}`}>
      <span aria-hidden title={PRI_LABEL[j.priority || "white"]} className={`absolute inset-y-0 left-0 w-1 ${j.closed_at ? "bg-slate-300" : BAR[j.priority || "white"]}`} />
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[13px] font-semibold text-slate-600">{j.company}</span>
            <span className={`text-xs ${fresh ? "font-semibold text-emerald-600" : "text-muted"}`}>{fresh && "● "}{timeAgo(ts, now)}</span>
            {j.baseline ? <span className="text-[11px] text-muted">(before Radar started)</span> : null}
            {j.closed_at ? (
              <span className="chip bg-red-50 text-red-700" title={j.closed_reason || ""}>
                ❌ Closed {timeAgo(j.closed_at, now)} · was open {openFor(ts, j.closed_at)}
              </span>
            ) : null}
            {j.status === "pipeline" && <span className="chip bg-indigo-50 text-indigo-700">In pipeline</span>}
          </div>
          <Link href={`/jobs/${j.id}`} className="block truncate text-[16px] font-semibold leading-snug tracking-tight text-ink hover:text-brand">{j.title}</Link>
          <div className="mb-1.5 truncate text-xs text-muted">
            {j.locations.slice(0, 3).join(" · ") || "India"}{j.dup_count ? ` · +${j.dup_count} more location${j.dup_count > 1 ? "s" : ""}` : ""}
            {j.team ? ` · ${j.team}` : ""}
          </div>
          <Badges j={j} compact={compact} />
          {!compact && j.fit_reason && <div className="mt-1.5 text-xs italic text-slate-500">{j.fit_reason}</div>}
          {!compact && j.ats_missing && j.ats_missing.length > 0 && (
            <div className="mt-1 text-xs text-slate-500">Missing keywords: <span className="text-slate-700">{j.ats_missing.slice(0, 6).join(", ")}</span></div>
          )}
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
        <a href={j.apply_url || j.url} target="_blank" rel="noreferrer" className="btn-primary !py-1 text-xs">Apply form</a>
        <Link href={`/jobs/${j.id}`} className="btn-ghost !py-1 text-xs">Details & ATS</Link>
        {j.status !== "pipeline" && (
          <>
            <button className="btn-ghost !py-1 text-xs" disabled={!!busy} onClick={() => act("pipeline", { stage: "applied" })}>I applied</button>
            <button className="btn-ghost !py-1 text-xs" disabled={!!busy} onClick={() => act("pipeline", { stage: "saved" })}>Save</button>
          </>
        )}
        {j.is_contact ? (
          <button className="btn-ghost !py-1 text-xs" onClick={async () => { await copyReferral(j); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
            {copied ? "Copied ✓" : "Copy referral ask"}
          </button>
        ) : null}
        {j.status === "dismissed" ? (
          <button className="btn-ghost !py-1 text-xs" onClick={() => act("restore")}>Restore</button>
        ) : (
          <div className="relative ml-auto">
            <button className="btn !py-1 text-xs text-muted hover:text-ink" onClick={() => setDismissOpen((v) => !v)}>Dismiss</button>
            {dismissOpen && (
              <div className="absolute right-0 z-10 mt-1 w-48 rounded-lg border border-line bg-white p-1 shadow-lg">
                {DISMISS_REASONS.map((r) => (
                  <button key={r} className="block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-slate-50" onClick={() => act("dismiss", { reason: r })}>{r}</button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
