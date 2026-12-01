import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getResume, saveResume } from "@/lib/resume";
import { refreshLocalAts } from "@/lib/radar";

export const dynamic = "force-dynamic";

export function GET() {
  const r = getResume();
  return NextResponse.json(r ? { file_name: r.file_name, uploaded_at: r.uploaded_at, parse: r.parse, preview: r.text.slice(0, 4000) } : null);
}

export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Attach a PDF" }, { status: 400 });
  if (!file.name.toLowerCase().endsWith(".pdf") || file.size > 5 * 1024 * 1024) return NextResponse.json({ error: "Upload a PDF under 5 MB (export it from Overleaf)" }, { status: 400 });
  try {
    const r = await saveResume(file.name, new Uint8Array(await file.arrayBuffer()));
    const ids = getDb().prepare("SELECT id FROM jobs WHERE rule_pass = 1 AND closed_at IS NULL AND detected_at >= ?").all(Date.now() - 21 * 86400_000) as { id: number }[];
    for (const { id } of ids) refreshLocalAts(id);
    return NextResponse.json({ file_name: r.file_name, uploaded_at: r.uploaded_at, parse: r.parse, preview: r.text.slice(0, 4000), rescored: ids.length });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't read that PDF: ${(e as Error).message}` }, { status: 400 });
  }
}
