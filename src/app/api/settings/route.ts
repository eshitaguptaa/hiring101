import { NextResponse } from "next/server";
import { getAlertSettings, getProfile, getSetting, setSetting, DEFAULT_PROFILE, DEFAULT_ALERTS, type Profile, type AlertSettings } from "@/lib/settings";
import { dailyCap, geminiConfigured, usageToday } from "@/lib/gemini";
import { getChatId, telegramConfigured } from "@/lib/telegram";
import { getDb } from "@/lib/db";
import { evaluateJob, computePriority } from "@/lib/rules";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({
    profile: getProfile(),
    alerts: getAlertSettings(),
    defaults: { profile: DEFAULT_PROFILE, alerts: DEFAULT_ALERTS },
    status: {
      telegramToken: telegramConfigured(),
      telegramChat: !!getChatId(),
      gemini: geminiConfigured(),
      models: getSetting<{ fit?: string; ats?: string }>("gemini_models", {}),
      usage: { fit: usageToday("fit"), fitCap: dailyCap("fit"), ats: usageToday("ats"), atsCap: dailyCap("ats") },
      watchdog: !!process.env.HEALTHCHECK_URL,
      appUrl: process.env.APP_URL || null,
      auth: !!process.env.APP_PASSWORD,
    },
  });
}

/** Saves settings and re-evaluates open jobs so the feed reflects new rules immediately. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { profile?: Partial<Profile>; alerts?: Partial<AlertSettings> };
  if (b.profile) setSetting("profile", { ...getProfile(), ...b.profile });
  if (b.alerts) setSetting("alerts", { ...getAlertSettings(), ...b.alerts });

  const profile = getProfile();
  const alerts = getAlertSettings();
  const db = getDb();
  const rows = db.prepare(`SELECT j.id, j.title, j.locations, j.description, j.posted_at, j.fit_score, j.dealbreakers AS prev, c.is_contact FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.closed_at IS NULL AND j.detected_at >= ?`).all(Date.now() - 30 * 86400_000) as { id: number; title: string; locations: string; description: string | null; posted_at: number | null; fit_score: number | null; prev: string; is_contact: number }[];
  const upd = db.prepare(`UPDATE jobs SET rule_pass = ?, rule_reasons = ?, exp_min = COALESCE(?, exp_min), batch_years = ?, eligible = ?, dealbreakers = ?,
      is_newgrad = ?, is_ghost = ?, priority = ? WHERE id = ?`);
  db.transaction(() => {
    for (const r of rows) {
      const e = evaluateJob({ title: r.title, locations: JSON.parse(r.locations), description: r.description || "", postedAt: r.posted_at }, profile);
      // keep an experience requirement Gemini found that the rules couldn't see
      const prevExp = (JSON.parse(r.prev || "[]") as typeof e.dealbreakers).find((d) => d.kind === "experience");
      if (prevExp && !e.dealbreakers.some((d) => d.kind === "experience")) { e.dealbreakers.push(prevExp); e.eligible = "no"; }
      const pri = computePriority({ isContact: !!r.is_contact, isNewGrad: e.isNewGrad, fit: r.fit_score, eligible: e.eligible }, alerts);
      upd.run(e.pass ? 1 : 0, JSON.stringify(e.reasons), e.expMin, JSON.stringify(e.batchYears), e.eligible, JSON.stringify(e.dealbreakers), e.isNewGrad ? 1 : 0, e.isGhost ? 1 : 0, pri, r.id);
    }
  })();
  return NextResponse.json({ ok: true, reevaluated: rows.length });
}
