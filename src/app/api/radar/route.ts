import { NextResponse } from "next/server";
import { radarData } from "@/lib/radarData";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const view = (u.get("view") as "matches" | "all" | "dismissed" | "closed") || "matches";
  return NextResponse.json(radarData({
    view, q: u.get("q") || undefined, company: u.get("company") || undefined, city: u.get("city") || undefined,
    minFit: u.get("minFit") ? Number(u.get("minFit")) : undefined, hours: u.get("hours") ? Number(u.get("hours")) : undefined,
  }));
}
