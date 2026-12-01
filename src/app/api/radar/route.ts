import { NextResponse } from "next/server";
import { radarData } from "@/lib/radarData";
import { filtersFromParams } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return NextResponse.json(radarData(filtersFromParams(new URL(req.url).searchParams)));
}
