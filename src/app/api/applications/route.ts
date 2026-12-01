import { NextResponse } from "next/server";
import { createApplication, listApplications, pipelineStats, type StageKey } from "@/lib/pipeline";
import { applySpeed } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ apps: listApplications(), stats: pipelineStats(), speed: applySpeed() });
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { company?: string; role?: string; url?: string; stage?: StageKey; channel?: string; notes?: string };
  if (!b.company?.trim() || !b.role?.trim()) return NextResponse.json({ error: "Company and role are required" }, { status: 400 });
  const id = createApplication({ company: b.company.trim(), role: b.role.trim(), url: b.url || null, stage: b.stage || "applied", channel: b.channel || "direct", notes: b.notes || null });
  return NextResponse.json({ id });
}
