"use client";
import { useState } from "react";
import type { Check } from "@/lib/doctor";
import { Icon } from "./ui";

const STYLE = {
  pass: { icon: "check", cls: "bg-emerald-50 text-emerald-700" },
  warn: { icon: "alert", cls: "bg-amber-50 text-amber-700" },
  fail: { icon: "x", cls: "bg-red-50 text-red-700" },
} as const;

export function Diagnostics() {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(true);
  async function run() {
    setBusy(true);
    const r = await fetch("/api/doctor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sendTelegram: full, callGemini: full }) });
    setChecks(r.ok ? (await r.json()).checks : [{ area: "App", name: "Self-check", status: "fail", detail: `The check itself failed (HTTP ${r.status}).` }]);
    setBusy(false);
  }
  const fails = checks?.filter((c) => c.status === "fail").length ?? 0;
  const warns = checks?.filter((c) => c.status === "warn").length ?? 0;
  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-3 p-4 pl-5">
        <label className="flex items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" className="h-4 w-4 accent-[#0e7c70]" checked={full} onChange={(e) => setFull(e.target.checked)} />
          Also send a test alert and make one Gemini call
        </label>
        <button className="btn-primary ml-auto" onClick={run} disabled={busy}>{busy ? "Running, about 20 s…" : checks ? "Run again" : "Run self-check"}</button>
      </div>
      {checks && (
        <>
          <div className={`border-y px-5 py-2.5 text-[13.5px] font-medium ${fails ? "border-red-100 bg-red-50 text-red-800" : warns ? "border-amber-100 bg-amber-50 text-amber-900" : "border-emerald-100 bg-emerald-50 text-emerald-800"}`}>
            {fails ? `${fails} ${fails > 1 ? "problems" : "problem"} to fix` : warns ? `Working, with ${warns} ${warns > 1 ? "things" : "thing"} worth a look` : "Everything is working"}
          </div>
          <ul className="divide-y divide-line">
            {checks.map((c, i) => (
              <li key={i} className="flex gap-3 px-5 py-2.5 text-[13px]">
                <span className={`mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full ${STYLE[c.status].cls}`}><Icon name={STYLE[c.status].icon} className="h-3 w-3" strokeWidth={2.4} /></span>
                <span className="w-24 shrink-0 text-muted">{c.area}</span>
                <span className="min-w-0"><span className="font-medium text-ink">{c.name}</span><span className="block text-muted [overflow-wrap:anywhere]">{c.detail}</span></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
