/** Small shared pieces of the Hiring101 interface. Server- and client-safe (no hooks). */
import type { ReactNode } from "react";

const PATHS = {
  radar: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><path d="M12 12 18.5 5.5" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
  pipeline: <><rect x="3" y="4" width="5" height="16" rx="1.5" /><rect x="10" y="4" width="5" height="10" rx="1.5" /><rect x="17" y="4" width="4" height="13" rx="1.5" /></>,
  ats: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /><path d="m10 15 2 2 3.5-4" /></>,
  sources: <><path d="M4 12a8 8 0 0 1 16 0" /><path d="M7.5 12a4.5 4.5 0 0 1 9 0" /><circle cx="12" cy="12" r="1" fill="currentColor" /><path d="M12 13v7" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
  arrowLeft: <path d="M15 18 9 12l6-6" />,
  external: <><path d="M14 4h6v6" /><path d="M20 4 11 13" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  bookmark: <path d="M6 4h12v16l-6-4-6 4z" />,
  more: <><circle cx="6" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18" cy="12" r="1.2" fill="currentColor" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  pin: <><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></>,
  users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.5 19a5.5 5.5 0 0 0-2.4-4.5" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  alert: <><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4" /><circle cx="12" cy="16.8" r=".6" fill="currentColor" /></>,
  cap: <><path d="m2.5 9 9.5-4.5L21.5 9 12 13.5z" /><path d="M6.5 11v4.5c1.5 1.5 3.5 2.2 5.5 2.2s4-.7 5.5-2.2V11" /></>,
  repeat: <><path d="M17 2.5 20.5 6 17 9.5" /><path d="M3.5 11V9a3 3 0 0 1 3-3h14" /><path d="M7 21.5 3.5 18 7 14.5" /><path d="M20.5 13v2a3 3 0 0 1-3 3h-14" /></>,
  ghost: <><path d="M5 20V10a7 7 0 0 1 14 0v10l-2.3-1.6L14.3 20 12 18.4 9.7 20l-2.4-1.6z" /><circle cx="9.5" cy="10.5" r=".8" fill="currentColor" /><circle cx="14.5" cy="10.5" r=".8" fill="currentColor" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>,
  upload: <><path d="M12 15V4" /><path d="m7.5 8.5 4.5-4.5 4.5 4.5" /><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /></>,
  file: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5" /></>,
  linkedin: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="M8 10.5V16M8 7.8v.1M11.5 16v-3.2a2.3 2.3 0 0 1 4.6 0V16M11.5 10.5V16" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  arrowRight: <path d="m9 6 6 6-6 6" />,
  sparkle: <path d="M12 3.5 13.8 10.2 20.5 12l-6.7 1.8L12 20.5l-1.8-6.7L3.5 12l6.7-1.8z" />,
  shield: <><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></>,
  github: <path d="M9 19c-4 1.3-4-2-6-2.5M15 21.5V18a3 3 0 0 0-.9-2.4c3-.3 6.1-1.5 6.1-6.6a5.2 5.2 0 0 0-1.4-3.6 4.8 4.8 0 0 0-.1-3.6s-1.1-.3-3.7 1.4a12.7 12.7 0 0 0-6.7 0C5.7 1.5 4.6 1.8 4.6 1.8a4.8 4.8 0 0 0-.1 3.6A5.2 5.2 0 0 0 3 9c0 5.1 3.1 6.3 6.1 6.6A3 3 0 0 0 8.2 18v3.5" />,
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "h-4 w-4", strokeWidth = 1.7 }: { name: IconName; className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden>
      {PATHS[name]}
    </svg>
  );
}

/** Deterministic, muted tile colour per company so the eye can find a company again in a long list. */
const TONES = [
  "bg-[#e7eefc] text-[#2f4f9e]", "bg-[#e5f3ef] text-[#0b6b5f]", "bg-[#f6ece2] text-[#8a4b16]", "bg-[#efe9f8] text-[#5b3c99]",
  "bg-[#fbe8ea] text-[#9c2f3a]", "bg-[#e6f1f8] text-[#1f5f86]", "bg-[#f2f0e2] text-[#6b5d12]", "bg-[#ebeef2] text-[#3c4a5e]",
];
export function hashOf(s: string) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
export function initials(name: string) {
  const words = name.replace(/\(.*?\)/g, "").trim().split(/[\s\-&.]+/).filter(Boolean);
  return ((words[0]?.[0] || "?") + (words[1]?.[0] || words[0]?.[1] || "")).toUpperCase();
}
export function Monogram({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const dim = size === "lg" ? "h-12 w-12 rounded-[12px] text-[16px]" : size === "sm" ? "h-7 w-7 rounded-[8px] text-[11px]" : "h-10 w-10 rounded-[10px] text-[13.5px]";
  return <span aria-hidden className={`grid shrink-0 place-items-center font-semibold tracking-tight ${dim} ${TONES[hashOf(name) % TONES.length]}`}>{initials(name)}</span>;
}

/** Fit score as a ring: the number is the data, the ring makes 82 vs 55 readable at a glance. */
export function FitRing({ score, size = 40 }: { score: number | null; size?: number }) {
  const r = 15.5;
  const c = 2 * Math.PI * r;
  const color = score == null ? "#d0d5dd" : score >= 70 ? "#0e7c70" : score >= 55 ? "#5aa89e" : "#98a2b3";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} title={score == null ? "Fit score pending" : `Fit score ${score} of 100`}>
      <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90">
        <circle cx="18" cy="18" r={r} fill="none" stroke="#eef0f3" strokeWidth="3" />
        {score != null && <circle cx="18" cy="18" r={r} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />}
      </svg>
      <span className={`num absolute inset-0 grid place-items-center text-[12px] font-semibold ${score == null ? "text-faint" : "text-ink"}`}>{score ?? "–"}</span>
    </div>
  );
}

export function PageHeader({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="h1">{title}</h1>
        {sub && <p className="mt-1.5 max-w-[62ch] text-[14px] text-muted">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string, number?])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-[11px] bg-[#e9ebef] p-[3px]">
      {options.map(([k, l, n]) => (
        <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={`flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-[13px] font-medium transition-all ${value === k ? "bg-white text-ink shadow-[0_1px_2px_rgb(16_24_40/0.08),0_0_0_1px_rgb(16_24_40/0.04)]" : "text-muted hover:text-ink"}`}>
          {l}{n != null && <span className={`num text-[11.5px] ${value === k ? "text-muted" : "text-faint"}`}>{n}</span>}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-2.5">
      <span>
        <span className="block text-[13.5px] font-medium text-ink">{label}</span>
        {hint && <span className="block text-[12.5px] text-muted">{hint}</span>}
      </span>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-[22px] w-[38px] rounded-full bg-[#d0d5dd] transition-colors peer-checked:bg-brand peer-focus-visible:ring-4 peer-focus-visible:ring-brand/20" />
        <span className="absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

export function Empty({ icon = "radar", title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-12 text-center">
      <span className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-sunk text-faint ring-1 ring-line"><Icon name={icon} className="h-5 w-5" /></span>
      <div className="text-[14.5px] font-semibold text-ink">{title}</div>
      {children && <div className="mt-1 max-w-[52ch] text-[13.5px] text-muted">{children}</div>}
    </div>
  );
}

export function Dot({ tone }: { tone: "ok" | "bad" | "warn" | "idle" }) {
  const c = tone === "ok" ? "bg-fresh" : tone === "bad" ? "bg-dream" : tone === "warn" ? "bg-good" : "bg-look";
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${c}`} />;
}

export function Loading() {
  return (
    <div className="space-y-3" aria-busy>
      <div className="h-9 w-56 animate-pulse rounded-lg bg-[#e6e8ec]" />
      <div className="h-28 animate-pulse rounded-[14px] bg-[#eceef1]" />
      <div className="h-28 animate-pulse rounded-[14px] bg-[#eceef1]" />
    </div>
  );
}
