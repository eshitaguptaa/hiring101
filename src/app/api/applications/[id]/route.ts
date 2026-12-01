import { NextResponse } from "next/server";
import { deleteApplication, updateApplication } from "@/lib/pipeline";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = Number((await ctx.params).id);
  try {
    updateApplication(id, await req.json());
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  deleteApplication(Number((await ctx.params).id));
  return NextResponse.json({ ok: true });
}
