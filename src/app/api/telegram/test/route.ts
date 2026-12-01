import { NextResponse } from "next/server";
import { getChatId, sendMessage, telegramConfigured } from "@/lib/telegram";

export async function POST() {
  if (!telegramConfigured()) return NextResponse.json({ error: "TELEGRAM_BOT_TOKEN is not set in .env" }, { status: 400 });
  if (!getChatId()) return NextResponse.json({ error: "Open your bot in Telegram and send /start first (the worker must be running)." }, { status: 400 });
  try {
    await sendMessage("🔔 <b>Test alert from Hiring101</b>\nIf your phone rang, alerts are set up correctly.");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
