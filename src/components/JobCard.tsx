"use client";
import Link from "next/link";
import { useState } from "react";
import type { FeedJob } from "@/lib/radarData";
import { timeAgo } from "@/lib/text";
import { postedTs } from "@/lib/format";
import { FitRing, Icon, Monogram } from "./ui";

const PRI: Record<string, { label: string; cls: string } | undefined> = {
  red: { label: "Dream match", cls: "bg-red-50 text-red-700 border-red-100" },
  yellow: { label: "Good match", cls: "bg-amber-50 text-amber-800 border-amber-100" },
};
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

const tone = {
  good: "bg-emerald-50 text-emerald-700 border-emerald-100",
  bad: "bg-red-50 text-red-700 border-red-100",
  warn: "bg-amber-50 text-amber-800 border-amber-100",
  info: "bg-[#eef2fb] text-[#2f4f9e] border-[#e0e7f7]",
  plain: "bg-sunk text-ink-2 border-line",
  dim: "bg-sunk text-muted border-line",
} as const;

export function Badges({ j, compact = false, showFit = false }: { j: FeedJob; compact?: boolean; showFit?: boolean }) {
  const b: React.ReactNode[] = [];
  const c = (key: string, t: keyof typeof tone, children: React.ReactNode, title?: string) => b.push(<span key={key} title={title} className={`chip ${tone[t]}`}>{children}</span>);
  if (j.is_newgrad) c("ng", "info", <><Icon name="cap" className="h-3.5 w-3.5" />New-grad drive</>);
  if (j.eligible === "yes") c("el", "good", <><Icon name="check" className="h-3 w-3" strokeWidth={2.4} />Eligible</>);
  if (j.eligible === "no") c("el", "bad", "Not eligible");
  if (j.batch_years.length) c("by", "plain", `Batch ${j.batch_years.join(", ")}`);
  if (j.exp_min != null) {
    const tooMuch = j.dealbreakers.some((d) => d.kind === "experience");
    c("ex", tooMuch ? "bad" : "good", j.exp_min === 0 ? "No experience needed" : `${j.exp_min}+ yrs experience`, tooMuch ? "More than your limit in Settings → Eligibility" : "Within your limit in Settings → Eligibility");
  }
  if (showFit) {
    if (j.fit_score != null) c("fit", j.fit_score >= 70 ? "good" : "plain", `Fit ${j.fit_score}`);
    else if (j.rule_pass) c("fit", "dim", "Fit pending");
  }
  if (j.ats_score != null) c("ats", j.ats_verdict === "Pass" ? "good" : j.ats_verdict === "Borderline" ? "warn" : "bad", `ATS ${j.ats_score}, ${j.ats_verdict?.toLowerCase()}`);
  if (j.is_contact) c("ct", "info", <><Icon name="users" className="h-3.5 w-3.5" />{j.contact_name ? `Contact: ${j.contact_name}` : "Contact"}</>);
  if (j.repost_count > 0) c("rp", "warn", <><Icon name="repeat" className="h-3.5 w-3.5" />Reposted {j.repost_count}×</>, "Same role posted again. Often means it's hard to fill, or it's evergreen.");
  if (j.is_ghost) c("gh", "dim", <><Icon name="ghost" className="h-3.5 w-3.5" />Likely evergreen</>, "Open for a long time or reposted often. May not be actively hiring.");
  if (!compact) for (const d of j.dealbreakers.filter((d) => !["batch", "experience"].includes(d.kind)))
    c(d.label, d.blocking ? "bad" : "warn", <><Icon name="alert" className="h-3.5 w-3.5" />{d.label}</>);
  return b.length ? <div className="flex flex-wrap gap-1.5">{b}</div> : null;
}

export function JobCard({ j, now, onChange }: { j: FeedJob; now: number; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const ts = postedTs(j);
  const fresh = !j.closed_at && !j.baseline && now - ts < 2 * 3600_000;
  const pri = j.closed_at ? undefined : PRI[j.priority || "white"];
  const places = j.locations.slice(0, 3).join(", ") || "India";

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    await fetch(`/api/jobs/${j.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    setBusy(null);
    setMenu(false);
    onChange();
  }

  return (
    <article className={`card group/card relative transition-shadow hover:shadow-lift ${j.status === "pipeline" || j.closed_at ? "bg-white/70" : ""}`}>
      <div className="flex gap-4 p-5 pb-4">
        <Monogram name={j.company} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
            <span className="font-semibold text-ink-2">{j.company}</span>
            {pri && <span className={`chip ${pri.cls}`}>{pri.label}</span>}
            {j.status === "pipeline" && <span className="chip border-brand/15 bg-brand-soft text-brand-deep"><Icon name="check" className="h-3 w-3" strokeWidth={2.4} />In pipeline</span>}
            {j.closed_at ? <span className="chip border-red-100 bg-red-50 text-red-700" title={j.closed_reason || ""}>Closed {timeAgo(j.closed_at, now)}, was open {openFor(ts, j.closed_at)}</span> : null}
          </div>
          <Link href={`/jobs/${j.id}`} className="mt-1 block text-[16.5px] font-semibold leading-snug tracking-[-0.01em] text-ink decoration-brand/40 underline-offset-[3px] hover:underline">
            <span className="line-clamp-2">{j.title}</span>
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted">
            <span className="flex min-w-0 items-center gap-1"><Icon name="pin" className="h-3.5 w-3.5 text-faint" /><span className="truncate">{places}{j.dup_count ? ` +${j.dup_count} more` : ""}</span></span>
            {j.team && <span className="truncate">{j.team}</span>}
            <span className={`flex items-center gap-1 ${fresh ? "font-medium text-emerald-700" : ""}`}>
              {fresh ? <span className="h-1.5 w-1.5 rounded-full bg-fresh" /> : <Icon name="clock" className="h-3.5 w-3.5 text-faint" />}
              {j.baseline ? "Before the radar started" : timeAgo(ts, now)}
            </span>
          </div>
          <div className="mt-3"><Badges j={j} /></div>
          {j.fit_reason && <p className="mt-2.5 max-w-[75ch] text-[13px] leading-relaxed text-ink-2">{j.fit_reason}</p>}
          {j.ats_missing && j.ats_missing.length > 0 && (
            <p className="mt-1 text-[12.5px] text-muted">Missing from your resume: <span className="text-ink-2">{j.ats_missing.slice(0, 6).join(", ")}</span></p>
          )}
        </div>
        <FitRing score={j.fit_score} size={44} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-5 py-2.5">
        {!j.closed_at && <a href={j.apply_url || j.url} target="_blank" rel="noreferrer" className="btn-primary">Apply<Icon name="external" className="h-3.5 w-3.5 opacity-80" /></a>}
        {j.status !== "pipeline" && !j.closed_at && (
          <>
            <button className="btn-ghost" disabled={!!busy} onClick={() => act("pipeline", { stage: "applied" })}><Icon name="check" className="h-3.5 w-3.5" />I applied</button>
            <button className="btn-quiet" disabled={!!busy} onClick={() => act("pipeline", { stage: "saved" })}><Icon name="bookmark" className="h-3.5 w-3.5" />Save</button>
          </>
        )}
        <Link href={`/jobs/${j.id}`} className="btn-quiet">Details and ATS</Link>
        {j.is_contact ? (
          <button className="btn-quiet" onClick={async () => { await copyReferral(j); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
            <Icon name={copied ? "check" : "copy"} className="h-3.5 w-3.5" />{copied ? "Copied" : "Copy referral ask"}
          </button>
        ) : null}
        <div className="relative ml-auto">
          {j.status === "dismissed" ? (
            <button className="btn-quiet" onClick={() => act("restore")}>Restore</button>
          ) : (
            <>
              <button className="btn-quiet !px-2" aria-label="Dismiss" aria-expanded={menu} onClick={() => setMenu((v) => !v)}><Icon name="more" className="h-4 w-4" /></button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div className="absolute bottom-full right-0 z-20 mb-1.5 w-56 animate-rise rounded-[12px] bg-white p-1.5 shadow-pop">
                    <div className="px-2.5 pb-1 pt-1.5 text-[12px] font-medium text-muted">Dismiss because…</div>
                    {DISMISS_REASONS.map((r) => (
                      <button key={r} className="block w-full rounded-[8px] px-2.5 py-1.5 text-left text-[13px] text-ink-2 hover:bg-sunk hover:text-ink" onClick={() => act("dismiss", { reason: r })}>{r}</button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
}
