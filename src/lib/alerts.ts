import type { JobRow } from "./jobs";
import { esc, type Keyboard } from "./telegram";
import { timeAgo } from "./text";

const DOT = { red: "🔴", yellow: "🟡", white: "⚪" } as const;
const LABEL = { red: "Dream match", yellow: "Good match", white: "Worth a look" } as const;

export function appUrl(path = ""): string | null {
  const base = process.env.APP_URL?.replace(/\/$/, "");
  return base ? `${base}${path}` : null;
}

export function formatJobAlert(j: JobRow, opts: { scoring?: boolean } = {}): { text: string; keyboard: Keyboard } {
  const p = j.priority || "yellow";
  const lines: string[] = [];
  const head = j.is_newgrad ? "🎓 NEW-GRAD DRIVE · " : "";
  lines.push(`${DOT[p]} <b>${head}${LABEL[p]}</b> · ${timeAgo(j.posted_at && j.posted_at > j.detected_at - 6 * 3600_000 ? j.posted_at : j.detected_at)}`);
  lines.push(`<b>${esc(j.company)}</b> — ${esc(j.title)}`);
  lines.push(`📍 ${esc(j.locations.slice(0, 3).join(" · ") || "India")}${j.dup_count ? ` (+${j.dup_count} more)` : ""}`);

  const badges: string[] = [];
  if (j.batch_years.length) badges.push(`Batch ${j.batch_years.join("/")} ${j.dealbreakers.some((d) => d.kind === "batch") ? "✗" : "✓"}`);
  if (j.exp_min != null) badges.push(j.dealbreakers.some((d) => d.kind === "experience") ? `Needs ${j.exp_min}+ yrs ✗` : `${j.exp_min}+ yrs ✓`);
  else if (j.is_newgrad) badges.push("Fresher ✓");
  if (j.fit_score != null) badges.push(`Fit ${j.fit_score}/100`);
  else if (opts.scoring) badges.push("Fit scoring…");
  if (badges.length) lines.push(badges.join(" · "));

  if (j.ats_score != null) {
    const miss = (j.ats_missing || []).slice(0, 4);
    lines.push(`ATS ${j.ats_score} · ${esc(j.ats_verdict)}${miss.length ? ` — missing: ${esc(miss.join(", "))}` : ""}`);
  }
  const deal = j.dealbreakers.filter((d) => d.kind !== "batch" && d.kind !== "experience");
  if (deal.length) lines.push(`⚠️ ${esc(deal.map((d) => d.label).join(" · "))}`);
  if (j.repost_count > 0) lines.push(`♻️ Reposted ${j.repost_count === 1 ? "once" : `${j.repost_count}×`} — hard-to-fill role, ask for a referral`);
  if (j.is_contact) lines.push(`👥 You have a contact at ${esc(j.company)}${j.contact_name ? ` (${esc(j.contact_name)})` : ""}`);
  if (j.team) lines.push(`🧩 Team: ${esc(j.team)}`);
  if (j.fit_reason) lines.push(`<i>${esc(j.fit_reason)}</i>`);

  // Telegram rejects the whole message if any button URL is invalid, so only keep well-formed https/http links.
  const row1: Keyboard[number] = [];
  const apply = safeUrl(j.apply_url) || safeUrl(j.url);
  if (apply) row1.push({ text: "📝 Apply form", url: apply });
  if (safeUrl(j.url) && j.url !== apply) row1.push({ text: "📄 Job post", url: j.url });
  const detail = appUrl(`/jobs/${j.id}`);
  if (detail && /^https:\/\//.test(detail) && !/localhost|127\.0\.0\.1/.test(detail)) row1.push({ text: "🔎 Hiring101", url: detail });
  return {
    text: lines.join("\n"),
    keyboard: [...(row1.length ? [row1] : []), [
      { text: "➕ Pipeline", callback_data: `add:${j.id}` },
      { text: "🔇 Mute company", callback_data: `mute:${j.company_id}` },
      { text: "✖ Dismiss", callback_data: `dis:${j.id}` },
    ]],
  };
}

/** The same alert, marked as closed — used to edit the Telegram message when the posting is taken down. */
export function formatClosedAlert(j: JobRow): { text: string; keyboard: Keyboard } {
  const { text } = formatJobAlert(j);
  return { text: `❌ <b>Posting closed</b> — no longer accepting applications\n\n${text}`, keyboard: [] };
}

export function safeUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : null;
  } catch {
    return null;
  }
}
