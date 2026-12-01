import { MobileNav, Nav } from "@/components/Nav";
import { sourceHealth } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const h = sourceHealth();
  const workerAgeMs = h.workerHeartbeat ? Date.now() - h.workerHeartbeat : null;
  return (
    <div className="flex min-h-screen">
      <Nav workerAgeMs={workerAgeMs} staleAfterMs={h.staleAfterMs} timerMode={h.radarMode === "actions"} authOn={!!process.env.APP_PASSWORD} />
      <main className="min-w-0 flex-1 px-4 pb-20 pt-5 md:px-8 md:py-7">{children}</main>
      <MobileNav />
    </div>
  );
}
