"use client";
import { useState } from "react";
import type { Check } from "@/lib/doctor";

const ICON = { pass: "✅", warn: "⚠️", fail: "❌" };

export function Diagnostics() {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(true);
  async function run() {
    setBusy(true);
    const r = await fetch("/api/doctor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sendTelegram: full, callGemini: full }) });
    setChecks(r.ok ? (await r.json()).checks : [{ area: "App", name: "Diagnostics", status: "fail", detail: `HTTP ${r.status}` }]);
    setBusy(false);
  }
  const fails = checks?.filter((c) => c.status === "fail").length ?? 0;
  const warns = checks?.filter((c) => c.status === "warn").length ?? 0;
  return (
    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="h2">Self-check</div>
          <p className="text-xs text-muted">Live test of every job feed you depend on, Telegram, Gemini, the watchdog and the worker. Run it after setup and whenever something feels off.</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />Send test alert + 1 Gemini call</label>
          <button className="btn-primary" onClick={run} disabled={busy}>{busy ? "Running (≈20 s)…" : "Run self-check"}</button>
        </div>
      </div>
      {checks && (
        <>
          <div className={`rounded-lg px-3 py-2 text-sm font-medium ${fails ? "bg-red-50 text-red-800" : warns ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
            {fails ? `${fails} problem${fails > 1 ? "s" : ""} to fix` : warns ? `Working — ${warns} thing${warns > 1 ? "s" : ""} worth a look` : "Everything is working"}
          </div>
          <ul className="divide-y divide-line text-sm">
            {checks.map((c, i) => (
              <li key={i} className="flex gap-2 py-1.5">
                <span>{ICON[c.status]}</span>
                <span className="w-28 shrink-0 text-xs text-muted">{c.area}</span>
                <span><b className="font-medium">{c.name}</b> <span className="text-slate-600">— {c.detail}</span></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
