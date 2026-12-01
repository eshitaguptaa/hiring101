"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./ui";

const LINKS: { href: string; label: string; icon: IconName; count?: "applyNow" | "due" }[] = [
  { href: "/", label: "Radar", icon: "radar", count: "applyNow" },
  { href: "/pipeline", label: "Pipeline", icon: "pipeline", count: "due" },
  { href: "/ats", label: "ATS Check", icon: "ats" },
  { href: "/sources", label: "Sources", icon: "sources" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

export type NavCounts = { applyNow: number; due: number };

const isActive = (href: string, path: string) => (href === "/" ? path === "/" || path.startsWith("/jobs") : path.startsWith(href));

function minutes(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

export function Nav({ workerAgeMs, staleAfterMs = 3 * 60_000, timerMode = false, counts }: { workerAgeMs: number | null; staleAfterMs?: number; timerMode?: boolean; counts: NavCounts }) {
  const path = usePathname();
  const healthy = workerAgeMs != null && workerAgeMs < staleAfterMs;
  return (
    <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col bg-night text-slate-300 md:flex">
      <Link href="/" className="flex items-center gap-3 px-5 pb-8 pt-6">
        <span className="relative grid h-9 w-9 place-items-center overflow-hidden rounded-[10px] bg-night-3 ring-1 ring-white/10">
          <span aria-hidden className="absolute inset-0 animate-sweep [background:conic-gradient(from_0deg,transparent_0deg,transparent_300deg,rgb(94_234_212/0.55)_360deg)]" />
          <span aria-hidden className="absolute inset-[5px] rounded-full border border-white/10" />
          <span aria-hidden className="relative h-1.5 w-1.5 rounded-full bg-phosphor shadow-[0_0_8px_rgb(94_234_212)]" />
        </span>
        <span className="display text-[21px] font-semibold leading-none tracking-[-0.01em] text-white">Hiring101</span>
      </Link>

      <nav className="space-y-0.5 px-3">
        {LINKS.map((l) => {
          const active = isActive(l.href, path);
          const n = l.count ? counts[l.count] : 0;
          return (
            <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}
              className={`group flex h-9 items-center gap-3 rounded-[9px] px-3 text-[13.5px] transition-colors ${active ? "bg-white/[0.08] font-medium text-white" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"}`}>
              <Icon name={l.icon} className={`h-[17px] w-[17px] ${active ? "text-phosphor" : "text-slate-500 group-hover:text-slate-300"}`} />
              <span className="flex-1">{l.label}</span>
              {n > 0 && (
                <span title={l.count === "applyNow" ? "Fresh matches to apply to now" : "Pipeline steps due today"}
                  className={`num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold ${l.count === "applyNow" ? "bg-phosphor/15 text-phosphor" : "bg-amber-400/15 text-amber-300"}`}>{n}</span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto p-3">
        <div className="rounded-[12px] bg-white/[0.04] p-3.5 ring-1 ring-white/[0.06]">
          <div className="flex items-center gap-2 text-[13px] font-medium text-slate-100">
            <span className="relative flex h-2 w-2">
              {healthy && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50" />}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${healthy ? "bg-emerald-400" : "bg-red-400"}`} />
            </span>
            {healthy ? "Radar is live" : workerAgeMs == null ? "Radar hasn't run yet" : "Radar has stopped"}
          </div>
          <p className="mt-1.5 text-[12px] leading-snug text-slate-400">
            {healthy
              ? timerMode ? <>Runs on GitHub every 15 min. Last run {minutes(workerAgeMs!)}.</> : "Checking company boards and ringing Telegram on every match."
              : timerMode ? "No run on GitHub for a while. Open the Actions tab of your repository." : "No alerts go out until the radar runs."}
          </p>
        </div>
      </div>
    </aside>
  );
}

export function MobileNav({ counts }: { counts: NavCounts }) {
  const path = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-white/10 bg-night/95 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur md:hidden">
      {LINKS.map((l) => {
        const active = isActive(l.href, path);
        const n = l.count ? counts[l.count] : 0;
        return (
          <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}
            className={`relative flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] ${active ? "font-medium text-phosphor" : "text-slate-400"}`}>
            <Icon name={l.icon} className="h-5 w-5" />{l.label}
            {n > 0 && <span className="num absolute left-1/2 top-0 ml-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-phosphor px-1 text-[10px] font-semibold text-night">{n}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
