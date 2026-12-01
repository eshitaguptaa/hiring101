import { NextResponse } from "next/server";
import { getAlertSettings, getProfile, getSetting, setSetting, DEFAULT_PROFILE, DEFAULT_ALERTS, type Profile, type AlertSettings } from "@/lib/settings";
import { dailyCap, geminiConfigured, usageToday } from "@/lib/gemini";
import { getChatId, telegramConfigured } from "@/lib/telegram";
import { sourceHealth } from "@/lib/jobs";
import { reevaluateOpenJobs } from "@/lib/reevaluate";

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
      mode: sourceHealth().radarMode,
    },
  });
}

/** Saves settings and re-evaluates open jobs so the feed reflects new rules immediately. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { profile?: Partial<Profile>; alerts?: Partial<AlertSettings> };
  if (b.profile) setSetting("profile", { ...getProfile(), ...b.profile });
  if (b.alerts) setSetting("alerts", { ...getAlertSettings(), ...b.alerts });

  const reevaluated = reevaluateOpenJobs();
  return NextResponse.json({ ok: true, reevaluated });
}
