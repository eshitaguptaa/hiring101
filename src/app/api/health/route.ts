import { NextResponse } from "next/server";
import { getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Public, no data: lets an uptime monitor check that the web app and worker are alive. */
export function GET() {
  const hb = getSetting<number>("worker_heartbeat", 0);
  const workerOk = Date.now() - hb < 5 * 60_000;
  return NextResponse.json({ web: "ok", worker: workerOk ? "ok" : "stale" }, { status: workerOk ? 200 : 503 });
}
