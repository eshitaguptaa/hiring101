import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getJob } from "@/lib/jobs";
import { createApplicationFromJob } from "@/lib/pipeline";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = Number((await ctx.params).id);
  const job = getJob(id);
  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { action?: string; reason?: string; stage?: "saved" | "applied" };
  const db = getDb();
  switch (body.action) {
    case "dismiss":
      db.prepare("UPDATE jobs SET status = 'dismissed', dismiss_reason = ? WHERE id = ?").run(body.reason || null, id);
      break;
    case "restore":
      db.prepare("UPDATE jobs SET status = 'new', dismiss_reason = NULL WHERE id = ?").run(id);
      break;
    case "pipeline": {
      const appId = createApplicationFromJob(job, body.stage || "saved");
      return NextResponse.json({ ok: true, applicationId: appId });
    }
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
