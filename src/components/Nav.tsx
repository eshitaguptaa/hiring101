"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ICONS = {
  radar: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><path d="M12 12 18.5 5.5" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
  pipeline: <><rect x="3" y="4" width="5" height="16" rx="1.5" /><rect x="10" y="4" width="5" height="10" rx="1.5" /><rect x="17" y="4" width="4" height="13" rx="1.5" /></>,
  ats: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /><path d="m10 15 2 2 3.5-4" /></>,
  sources: <><path d="M4 12a8 8 0 0 1 16 0" /><path d="M7.5 12a4.5 4.5 0 0 1 9 0" /><circle cx="12" cy="12" r="1" fill="currentColor" /><path d="M12 13v7" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
} as const;

function Icon({ name, className = "h-[18px] w-[18px]" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

const LINKS = [
  { href: "/", label: "Radar", icon: "radar" },
  { href: "/pipeline", label: "Pipeline", icon: "pipeline" },
  { href: "/ats", label: "ATS Check", icon: "ats" },
  { href: "/sources", label: "Sources", icon: "sources" },
  { href: "/settings", label: "Settings", icon: "settings" },
] as const;

export function Nav({ workerAgeMs, staleAfterMs = 3 * 60_000, timerMode = false, authOn }: { workerAgeMs: number | null; staleAfterMs?: number; timerMode?: boolean; authOn: boolean }) {
  const path = usePathname();
  const healthy = workerAgeMs != null && workerAgeMs < staleAfterMs;
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-harbour px-4 py-6 text-slate-300 md:flex">
      <Link href="/" className="mb-9 flex items-center gap-2.5 px-2">
        <span className="relative grid h-8 w-8 place-items-center rounded-lg bg-white/[0.07] text-teal-300 ring-1 ring-white/10">
          <Icon name="radar" className="h-[18px] w-[18px]" />
        </span>
        <span>
          <span className="display block text-[19px] font-semibold leading-none tracking-tight text-white">Hiring101</span>
          <span className="mt-1 block text-[11px] leading-none text-slate-400">Off-campus job radar</span>
        </span>
      </Link>
      <nav className="space-y-0.5">
        {LINKS.map((l) => {
          const active = l.href === "/" ? path === "/" || path.startsWith("/jobs") : path.startsWith(l.href);
          return (
            <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}
              className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[14px] transition-colors ${active ? "bg-white/[0.08] font-medium text-white" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"}`}>
              {active && <span className="absolute -left-4 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-teal-400" />}
              <Icon name={l.icon} className={`h-[18px] w-[18px] ${active ? "text-teal-300" : "text-slate-500 group-hover:text-slate-300"}`} />
              {l.label}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto space-y-3 px-2">
        <div className="rounded-xl bg-white/[0.05] p-3 ring-1 ring-white/[0.06]">
          <div className="flex items-center gap-2 text-[13px] font-medium text-slate-100">
            <span className="relative flex h-2 w-2">
              {healthy && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${healthy ? "bg-emerald-400" : "bg-red-400"}`} />
            </span>
            {healthy ? "Radar is live" : workerAgeMs == null ? "Worker not started" : "Worker not responding"}
          </div>
          <div className="mt-1 text-[11px] leading-snug text-slate-400">
            {healthy ? (timerMode ? `Runs on GitHub every 15 min · last run ${Math.round((workerAgeMs || 0) / 60000)} min ago.` : "Checking company boards and ringing Telegram on every match.")
              : timerMode ? "No GitHub run for a while. Check the Actions tab of your repository." : "No alerts will go out until the worker runs (npm run worker)."}
          </div>
        </div>
        {authOn && (
          <button className="text-xs text-slate-500 transition-colors hover:text-slate-200" onClick={async () => { await fetch("/api/logout", { method: "POST" }); location.href = "/login"; }}>
            Sign out
          </button>
        )}
      </div>
    </aside>
  );
}

export function MobileNav() {
  const path = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-white/10 bg-harbour/95 py-1.5 backdrop-blur md:hidden">
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link key={l.href} href={l.href} className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] ${active ? "font-medium text-teal-300" : "text-slate-400"}`}>
            <Icon name={l.icon} className="h-5 w-5" />{l.label}
          </Link>
        );
      })}
    </nav>
  );
}
