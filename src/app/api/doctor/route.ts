import { NextResponse } from "next/server";
import { runDoctor } from "@/lib/doctor";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { sendTelegram?: boolean; callGemini?: boolean };
  const checks = await runDoctor({ sendTelegram: !!b.sendTelegram, callGemini: !!b.callGemini });
  return NextResponse.json({ checks, at: Date.now() });
}
