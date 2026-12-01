import { getDb } from "./db";
import { ADAPTERS } from "./adapters";
import type { RawJob } from "./adapters/types";
import { toRef, type CompanyRow } from "./radar";
import { evaluateJob, isIndiaLocation } from "./rules";
import { getProfile, getSetting } from "./settings";
import { getChatId, sendMessage, telegramConfigured } from "./telegram";
import { geminiConfigured, resolveModel, scoreFitBatch, quotaLeft } from "./gemini";
import { getResume } from "./resume";
import { timeAgo } from "./text";
import { sourceHealth } from "./jobs";

/**
 * Self-check: proves each moving part works on THIS machine, with live calls.
 * Used by `npm run doctor` and Settings → Run diagnostics.
 */

export type Check = { area: string; name: string; status: "pass" | "warn" | "fail"; detail: string };

export async function runDoctor(opts: { sendTelegram?: boolean; callGemini?: boolean; log?: (c: Check) => void } = {}): Promise<Check[]> {
  const out: Check[] = [];
  const add = (c: Check) => { out.push(c); opts.log?.(c); };

  // ── Database ─────────────────────────────────────────────
  try {
    const db = getDb();
    db.prepare("INSERT INTO settings(key, value) VALUES('doctor_ping', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(Date.now()));
    const n = (db.prepare("SELECT COUNT(*) n FROM companies").get() as { n: number }).n;
    add({ area: "Database", name: "Read/write", status: "pass", detail: `OK · ${n} sources in watchlist` });
  } catch (e) {
    add({ area: "Database", name: "Read/write", status: "fail", detail: (e as Error).message });
    return out;
  }

  // ── Worker heartbeat ─────────────────────────────────────
  const hb = getSetting<number>("worker_heartbeat", 0);
  const age = hb ? Date.now() - hb : Infinity;
  add({
    area: "Radar worker", name: "Heartbeat",
    status: age < sourceHealth().staleAfterMs ? "pass" : hb ? "fail" : "warn",
    detail: hb ? `Last heartbeat ${timeAgo(hb)}${age >= sourceHealth().staleAfterMs ? " — the worker is not running" : ""}` : "Worker has never run. Start it: npm run worker (or docker compose up -d)",
  });

  // ── Live job feeds: one source per platform, contacts first ─
  const db = getDb();
  const companies = db.prepare(`SELECT * FROM companies WHERE ats != 'unsupported' AND tier != 'disabled'
      ORDER BY is_contact DESC, (consecutive_failures = 0) DESC, india_jobs DESC`).all() as CompanyRow[];
  const picked: CompanyRow[] = [];
  const seenAts = new Set<string>();
  for (const c of companies) {
    if (c.is_contact || !seenAts.has(c.ats)) { picked.push(c); seenAts.add(c.ats); }
  }
  // Make sure every platform gets tested, even before discovery has added a board for it (boards verified live, Dec 2026).
  const REFERENCE: [string, string, string][] = [["greenhouse", "groww", "Groww"], ["lever", "cred", "CRED"], ["ashby", "ashby", "Ashby"], ["smartrecruiters", "BoschGroup", "Bosch"]];
  for (const [ats, slug, name] of REFERENCE) {
    if (!seenAts.has(ats)) {
      picked.push({ id: 0, name: `${name} (reference)`, ats, slug, config: "{}" } as CompanyRow);
      seenAts.add(ats);
    }
  }
  const profile = getProfile();
  await Promise.all(picked.map(async (c) => {
    const adapter = ADAPTERS[c.ats];
    const ref = toRef(c);
    const t0 = Date.now();
    try {
      const r = await adapter.list(ref);
      const india = r.jobs.filter((j) => isIndiaLocation(j.locations) || j.locations.length === 0).length;
      let detailNote = "";
      const sample: RawJob | undefined = r.jobs.find((j) => isIndiaLocation(j.locations)) || r.jobs[0];
      if (sample && sample.needsDetail && adapter.fetchDetail) {
        const d = await adapter.fetchDetail(ref, sample);
        detailNote = d.description && d.description.length > 100 ? ` · job details OK (${d.description.length} chars)` : " · ⚠️ job details came back empty";
      }
      // The board must agree that a job it just listed is still open — otherwise the app would wrongly close real jobs.
      if (sample && adapter.isOpen) {
        const open = await adapter.isOpen(ref, sample.extId).catch(() => null);
        if (open === false) throw new Error(`Closing check is wrong for this board: it says “${sample.title}” is closed although the board lists it. Tell me and I'll fix it before you rely on closed-job detection.`);
        detailNote += open === true ? " · closed-job check OK" : " · ⚠️ closed-job check couldn't tell";
      }
      const evalNote = sample ? ` · e.g. “${sample.title}”${evaluateJob({ title: sample.title, locations: sample.locations, description: sample.description || "", postedAt: sample.postedAt }, profile).pass ? " (matches you)" : ""}` : "";
      add({
        area: "Job feeds", name: `${c.name} · ${c.ats}`,
        status: r.jobs.length === 0 ? "warn" : detailNote.includes("⚠️") ? "warn" : "pass",
        detail: `${r.jobs.length} jobs, ${india} in India, ${Date.now() - t0} ms${detailNote}${evalNote}`,
      });
    } catch (e) {
      add({ area: "Job feeds", name: `${c.name} · ${c.ats}`, status: "fail", detail: (e as Error).message });
    }
  }));
  const failing = (db.prepare("SELECT COUNT(*) n FROM companies WHERE tier = 'normal' AND consecutive_failures >= 3").get() as { n: number }).n;
  add({ area: "Job feeds", name: "Watchlist health", status: failing ? "warn" : "pass",
    detail: failing ? `${failing} sources failing repeatedly — see Sources → Erroring (disable the ones that are gone)` : "No source failing repeatedly" });

  // ── Telegram ─────────────────────────────────────────────
  if (!telegramConfigured()) {
    add({ area: "Telegram", name: "Bot token", status: "fail", detail: "TELEGRAM_BOT_TOKEN is not set — you will get no alerts" });
  } else {
    try {
      const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getMe`, { signal: AbortSignal.timeout(10_000) });
      const me = (await res.json()) as { ok: boolean; result?: { username: string } };
      add({ area: "Telegram", name: "Bot token", status: me.ok ? "pass" : "fail", detail: me.ok ? `Valid · @${me.result?.username}` : "Token rejected by Telegram" });
    } catch (e) {
      add({ area: "Telegram", name: "Bot token", status: "fail", detail: `Can't reach Telegram: ${(e as Error).message}` });
    }
    const chat = getChatId();
    add({ area: "Telegram", name: "Chat linked", status: chat ? "pass" : "fail", detail: chat ? "Linked" : "Send /start to your bot (worker must be running)" });
    if (chat && opts.sendTelegram) {
      try {
        await sendMessage("🩺 <b>Hiring101 self-check</b>\nIf your phone rang, alerts work.");
        add({ area: "Telegram", name: "Test alert", status: "pass", detail: "Sent — check that your phone rang" });
      } catch (e) {
        add({ area: "Telegram", name: "Test alert", status: "fail", detail: (e as Error).message });
      }
    }
  }

  // ── Gemini ───────────────────────────────────────────────
  if (!geminiConfigured()) {
    add({ area: "Gemini", name: "API key", status: "warn", detail: "GEMINI_API_KEY not set — alerts still work, but no fit scores or keyword fixes" });
  } else {
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=5", { headers: { "x-goog-api-key": process.env.GEMINI_API_KEY! }, signal: AbortSignal.timeout(15_000) });
      add({ area: "Gemini", name: "API key", status: res.ok ? "pass" : "fail", detail: res.ok ? "Valid" : `Rejected (HTTP ${res.status})` });
      if (res.ok) {
        const [fit, ats] = [await resolveModel("fit"), await resolveModel("ats")];
        add({ area: "Gemini", name: "Models", status: "pass", detail: `Fit: ${fit} · Fixes: ${ats} · ${quotaLeft("fit")} fit calls left today` });
        if (opts.callGemini) {
          const [r] = await scoreFitBatch("B.Tech CSE 2027 graduate, Java, Python, SQL, React.", [{
            id: 1, company: "Test Co", title: "Software Engineer - New Grad", locations: ["Bengaluru, India"],
            description: "Hiring 2027 batch freshers. Java or Python, SQL, data structures. 0-1 years experience.",
          }]);
          const ok = r && r.fit >= 40 && r.fresher_ok;
          add({ area: "Gemini", name: "Live fit-score call", status: ok ? "pass" : "warn",
            detail: r ? `Fit ${r.fit}, fresher_ok=${r.fresher_ok}, skills: ${r.must_have_skills.join(", ")}` : "Empty answer" });
        }
      }
    } catch (e) {
      add({ area: "Gemini", name: "API", status: "fail", detail: (e as Error).message });
    }
  }

  // ── Resume, watchdog, security ───────────────────────────
  const resume = getResume();
  add({ area: "ATS", name: "Resume", status: resume ? (resume.parse.score >= 70 ? "pass" : "warn") : "warn",
    detail: resume ? `${resume.file_name} · parseability ${resume.parse.score}/100` : "Upload your resume PDF on the ATS Check page" });

  if (process.env.HEALTHCHECK_URL) {
    try {
      const r = await fetch(process.env.HEALTHCHECK_URL, { signal: AbortSignal.timeout(10_000) });
      add({ area: "Watchdog", name: "healthchecks.io", status: r.ok ? "pass" : "fail", detail: r.ok ? "Ping accepted" : `HTTP ${r.status}` });
    } catch (e) {
      add({ area: "Watchdog", name: "healthchecks.io", status: "fail", detail: (e as Error).message });
    }
  } else {
    add({ area: "Watchdog", name: "healthchecks.io", status: "warn", detail: "HEALTHCHECK_URL not set — nobody tells you if the Radar stops" });
  }
  add({ area: "Security", name: "Password", status: process.env.APP_PASSWORD ? "pass" : "warn",
    detail: process.env.APP_PASSWORD ? "APP_PASSWORD set" : "APP_PASSWORD not set — fine on your laptop, required on a server" });

  return out;
}
