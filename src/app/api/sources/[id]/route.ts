import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = Number((await ctx.params).id);
  const b = (await req.json().catch(() => ({}))) as { muted?: boolean; is_contact?: boolean; contact_name?: string | null; tier?: string; checkNow?: boolean };
  const db = getDb();
  if (b.muted !== undefined) db.prepare("UPDATE companies SET muted = ? WHERE id = ?").run(b.muted ? 1 : 0, id);
  if (b.is_contact !== undefined) db.prepare("UPDATE companies SET is_contact = ? WHERE id = ?").run(b.is_contact ? 1 : 0, id);
  if (b.contact_name !== undefined) db.prepare("UPDATE companies SET contact_name = ? WHERE id = ?").run(b.contact_name || null, id);
  if (b.tier && ["normal", "disabled"].includes(b.tier)) db.prepare("UPDATE companies SET tier = ?, tier_user_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), consecutive_failures = 0, next_check_at = 0 WHERE id = ? AND ats != 'unsupported'").run(b.tier, id);
  if (b.checkNow) db.prepare("UPDATE companies SET next_check_at = 0 WHERE id = ?").run(id);
  return NextResponse.json({ ok: true });
}
