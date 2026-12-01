"use client";
import Link from "next/link";
import type { ScopeBlip } from "@/lib/radarData";
import { hashOf } from "./ui";

/**
 * The radar scope. Centre = just posted, outer ring = 24 hours old. Each blip is one matching, still-open posting.
 * Radius uses a square-root scale so the first hours (where applying early matters most) get the most room.
 * Rings at 2 h, 8 h and 24 h match the advice: apply within a few hours, a day at the outside.
 */
const SIZE = 320;
const C = SIZE / 2;
const R = 142;
const rAt = (hours: number) => R * Math.sqrt(Math.min(24, Math.max(0, hours)) / 24);
const COLOR: Record<string, string> = { red: "#ff6b70", yellow: "#fbbf24", white: "#a5b4c8" };

export function Scope({ blips, now, active, onHover }: { blips: ScopeBlip[]; now: number; active: number | null; onHover: (id: number | null) => void }) {
  const placed = blips.map((b) => {
    const hours = (now - b.ts) / 3600_000;
    const angle = ((hashOf(`${b.company}${b.id}`) % 360) * Math.PI) / 180;
    const r = Math.max(10, rAt(hours));
    return { ...b, hours, x: C + r * Math.cos(angle), y: C + r * Math.sin(angle) };
  });
  const focus = placed.find((p) => p.id === active);
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[320px]">
      {/* sweep: the one thing on the page that moves by itself */}
      <div aria-hidden className="absolute inset-[18px] animate-sweep rounded-full [background:conic-gradient(from_0deg,transparent_0deg,transparent_290deg,rgb(94_234_212/0.04)_310deg,rgb(94_234_212/0.28)_360deg)]" />
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="relative h-full w-full" role="img" aria-label={`${blips.length} matching postings from the last 24 hours`}>
        <defs>
          <radialGradient id="scope-bg"><stop offset="0%" stopColor="#14223a" /><stop offset="100%" stopColor="#0b1220" stopOpacity="0" /></radialGradient>
        </defs>
        <circle cx={C} cy={C} r={R + 4} fill="url(#scope-bg)" />
        {[24, 8, 2].map((h) => (
          <g key={h}>
            <circle cx={C} cy={C} r={rAt(h)} fill="none" stroke="rgb(255 255 255 / 0.09)" strokeDasharray={h === 24 ? undefined : "2 4"} />
            <text x={C + rAt(h) * 0.71 + 4} y={C - rAt(h) * 0.71 - 3} className="fill-slate-500 text-[9.5px]" style={{ fontVariantNumeric: "tabular-nums" }}>{h} h</text>
          </g>
        ))}
        <line x1={C - R} y1={C} x2={C + R} y2={C} stroke="rgb(255 255 255 / 0.05)" />
        <line x1={C} y1={C - R} x2={C} y2={C + R} stroke="rgb(255 255 255 / 0.05)" />
        <circle cx={C} cy={C} r={2.5} fill="#5eead4" />
        {placed.map((p) => {
          const col = COLOR[p.priority || "white"];
          const on = p.id === active;
          const size = p.priority === "red" ? 6 : 5;
          return (
            <Link key={p.id} href={`/jobs/${p.id}`} onMouseEnter={() => onHover(p.id)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(p.id)} onBlur={() => onHover(null)}
              aria-label={`${p.company}: ${p.title}, ${Math.round(p.hours * 60)} minutes old`}>
              {p.hours < 2 && !p.applied && <circle cx={p.x} cy={p.y} r={size + 5} fill={col} opacity={0.18} />}
              <circle cx={p.x} cy={p.y} r={on ? size + 2 : size} fill={p.applied ? "transparent" : col} stroke={col} strokeWidth={p.applied ? 1.6 : on ? 2 : 0}
                className="cursor-pointer transition-[r]" style={{ filter: p.applied ? undefined : `drop-shadow(0 0 5px ${col})` }} />
            </Link>
          );
        })}
      </svg>
      {focus && (
        <div className="pointer-events-none absolute z-10 w-max max-w-[220px] -translate-x-1/2 -translate-y-[calc(100%+12px)] rounded-[10px] bg-white px-3 py-2 text-[12.5px] shadow-pop"
          style={{ left: `${(focus.x / SIZE) * 100}%`, top: `${(focus.y / SIZE) * 100}%` }}>
          <div className="font-semibold text-ink">{focus.company}</div>
          <div className="line-clamp-2 text-ink-2">{focus.title}</div>
          <div className="mt-0.5 text-muted">{focus.hours < 1 ? `${Math.max(1, Math.round(focus.hours * 60))} min` : `${focus.hours.toFixed(1)} h`} old{focus.fit != null ? `, fit ${focus.fit}` : ""}{focus.applied ? ", applied" : ""}</div>
        </div>
      )}
    </div>
  );
}
