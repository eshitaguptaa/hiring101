import { MobileNav, Nav } from "@/components/Nav";
import { applyNowLane, sourceHealth } from "@/lib/jobs";
import { getAlertSettings } from "@/lib/settings";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const h = sourceHealth();
  const workerAgeMs = h.workerHeartbeat ? Date.now() - h.workerHeartbeat : null;
  const a = getAlertSettings();
  const due = getDb().prepare("SELECT COUNT(*) n FROM applications WHERE next_date IS NOT NULL AND next_date <= date('now', 'localtime') AND stage NOT IN ('offer','rejected','ghosted')").get() as { n: number };
  const counts = { applyNow: applyNowLane(a.applyNowHours, a.applyNowMinFit).length, due: due.n };
  return (
    <div className="flex min-h-screen">
      <Nav workerAgeMs={workerAgeMs} staleAfterMs={h.staleAfterMs} timerMode={h.radarMode === "actions"} counts={counts} />
      <main className="min-w-0 flex-1 px-4 pb-24 pt-6 md:px-10 md:pb-12 md:pt-9">{children}</main>
      <MobileNav counts={counts} />
    </div>
  );
}
