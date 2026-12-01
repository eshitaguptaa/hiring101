import { getDb, parseJson } from "./db";
import type { Dealbreaker } from "./rules";

export type JobRow = {
  id: number;
  company_id: number;
  company: string;
  is_contact: number;
  contact_name: string | null;
  ext_id: string;
  title: string;
  locations: string[];
  url: string;
  apply_url: string | null;
  team: string | null;
  description: string | null;
  posted_at: number | null;
  detected_at: number;
  closed_at: number | null;
  baseline: number;
  status: string;
  rule_pass: number;
  rule_reasons: string[];
  exp_min: number | null;
  ai_exp_quote?: string | null;
  batch_years: number[];
  eligible: "yes" | "no" | "unknown";
  dealbreakers: Dealbreaker[];
  is_newgrad: number;
  is_ghost: number;
  repost_count: number;
  duplicate_of: number | null;
  fit_score: number | null;
  fit_reason: string | null;
  must_skills: string[] | null;
  nice_skills: string[] | null;
  ats_score: number | null;
  ats_verdict: string | null;
  ats_missing: string[] | null;
  priority: "red" | "yellow" | "white" | null;
  alerted_at: number | null;
  alert_msg_id: number | null;
  closed_notified_at?: number | null;
  closed_reason?: string | null;
  dup_count?: number;
  ats: string;
};

type Raw = Record<string, unknown>;

export function hydrate(r: Raw): JobRow {
  return {
    ...(r as unknown as JobRow),
    locations: parseJson(r.locations as string, []),
    rule_reasons: parseJson(r.rule_reasons as string, []),
    batch_years: parseJson(r.batch_years as string, []),
    dealbreakers: parseJson(r.dealbreakers as string, []),
    must_skills: parseJson(r.must_skills as string, null),
    nice_skills: parseJson(r.nice_skills as string, null),
    ats_missing: parseJson(r.ats_missing as string, null),
  };
}

const SELECT = `
  SELECT j.*, c.name AS company, c.is_contact, c.contact_name, c.ats,
    (SELECT COUNT(*) FROM jobs d WHERE d.duplicate_of = j.id) AS dup_count
  FROM jobs j JOIN companies c ON c.id = j.company_id`;

export type FeedFilters = {
  q?: string;
  company?: string;
  city?: string;
  minFit?: number;
  view?: "matches" | "all" | "dismissed" | "closed";
  hours?: number;
  limit?: number;
  /** "yes": only postings you're eligible for; "notno": hide the ones you're not */
  eligible?: "yes" | "notno";
  /** only postings confirmed to ask for at most this many years (or clearly for freshers) */
  maxExp?: number;
  /** with maxExp: also keep postings that don't state any experience */
  expUnknown?: boolean;
  /** "red": dream matches; "good": dream and good matches */
  priority?: "red" | "good";
  newgrad?: boolean;
  contacts?: boolean;
  hideGhost?: boolean;
};

/** Reads feed filters from URL search params (the Radar page and /api/radar). */
export function filtersFromParams(u: URLSearchParams): FeedFilters {
  const num = (k: string) => (u.get(k) ? Number(u.get(k)) : undefined);
  const view = u.get("view");
  return {
    view: view === "all" || view === "dismissed" || view === "closed" ? view : "matches",
    q: u.get("q") || undefined, company: u.get("company") || undefined, city: u.get("city") || undefined,
    minFit: num("minFit"), hours: num("hours"), maxExp: num("maxExp"), expUnknown: u.get("expUnknown") === "1",
    eligible: u.get("eligible") === "yes" ? "yes" : u.get("eligible") === "notno" ? "notno" : undefined,
    priority: u.get("priority") === "red" ? "red" : u.get("priority") === "good" ? "good" : undefined,
    newgrad: u.get("newgrad") === "1", contacts: u.get("contacts") === "1", hideGhost: u.get("hideGhost") === "1",
  };
}

/** The first part of a location ("Bengaluru, Karnataka, IND" → "Bengaluru"), used for the city filter options. */
export const cityOf = (loc: string) => loc.split(/[,(|/]/)[0].trim();

/** Which companies and cities appear under the current filters (ignoring the company and city choices themselves). */
export function feedFacets(f: FeedFilters): { companies: [string, number][]; cities: [string, number][] } {
  const rows = listFeed({ ...f, company: undefined, city: undefined, limit: 2000 });
  const co = new Map<string, number>();
  const ci = new Map<string, number>();
  for (const j of rows) {
    co.set(j.company, (co.get(j.company) || 0) + 1);
    for (const c of new Set(j.locations.map(cityOf).filter(Boolean))) ci.set(c, (ci.get(c) || 0) + 1);
  }
  const sort = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { companies: sort(co), cities: sort(ci) };
}

export function listFeed(f: FeedFilters = {}): JobRow[] {
  const view = f.view || "matches";
  // The Closed tab is permanent history: every posting that was ever taken down, newest closure first, no time window.
  const where: string[] = view === "closed" ? ["j.duplicate_of IS NULL", "j.closed_at IS NOT NULL", "j.is_india = 1"] : ["j.duplicate_of IS NULL", "j.closed_at IS NULL", "c.muted = 0"];
  const params: unknown[] = [];
  if (view === "matches") where.push("j.rule_pass = 1", "j.status != 'dismissed'");
  if (view === "all") where.push("j.is_india = 1", "j.status != 'dismissed'");
  if (view === "dismissed") where.push("j.status = 'dismissed'");
  if (f.q) { where.push("(j.title LIKE ? OR j.team LIKE ?)"); params.push(`%${f.q}%`, `%${f.q}%`); }
  if (f.company) { where.push("c.name = ?"); params.push(f.company); }
  if (f.city) { where.push("j.locations LIKE ?"); params.push(`%${f.city}%`); }
  if (f.minFit) { where.push("(j.fit_score IS NULL OR j.fit_score >= ?)"); params.push(f.minFit); }
  if (f.eligible === "yes") where.push("j.eligible = 'yes'");
  if (f.eligible === "notno") where.push("j.eligible != 'no'");
  if (f.maxExp != null && Number.isFinite(f.maxExp)) {
    // Known experience must be within the limit. Unknown experience only counts when the posting is clearly for freshers
    // (new-grad drive, or it names your batch), unless you ask to see postings that don't say.
    where.push(`((j.exp_min IS NOT NULL AND j.exp_min <= ?) OR (j.exp_min IS NULL AND (j.is_newgrad = 1 OR j.eligible = 'yes'${f.expUnknown ? " OR 1 = 1" : ""})))`);
    where.push("j.dealbreakers NOT LIKE '%\"kind\":\"experience\"%'");
    params.push(f.maxExp);
  }
  if (f.priority === "red") where.push("j.priority = 'red'");
  if (f.priority === "good") where.push("j.priority IN ('red', 'yellow')");
  if (f.newgrad) where.push("j.is_newgrad = 1");
  if (f.contacts) where.push("c.is_contact = 1");
  if (f.hideGhost) where.push("j.is_ghost = 0");
  // Default window: last 30 days (boards that only show newest-first never "close" old jobs)
  if (view === "closed") { if (f.hours) { where.push("j.closed_at >= ?"); params.push(Date.now() - f.hours * 3600_000); } }
  else {
    const hours = f.hours || (view === "dismissed" ? 24 * 90 : 24 * 30);
    where.push("COALESCE(j.posted_at, j.detected_at) >= ?"); params.push(Date.now() - hours * 3600_000);
  }
  const order = view === "closed" ? "j.closed_at DESC" : "COALESCE(CASE WHEN j.baseline = 1 THEN j.posted_at END, j.detected_at) DESC";
  const rows = getDb()
    .prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ?`)
    .all(...params, f.limit || 200) as Raw[];
  return rows.map(hydrate);
}

export function applyNowLane(hours: number, minFit: number): JobRow[] {
  const since = Date.now() - hours * 3600_000;
  const rows = getDb()
    .prepare(`${SELECT} WHERE j.rule_pass = 1 AND j.status = 'new' AND j.duplicate_of IS NULL AND j.closed_at IS NULL AND c.muted = 0
      AND j.eligible != 'no' AND (j.fit_score IS NULL OR j.fit_score >= ?)
      AND COALESCE(j.posted_at, j.detected_at) >= ? AND j.detected_at >= ?
      ORDER BY (j.priority = 'red') DESC, COALESCE(j.fit_score, 60) DESC, j.detected_at DESC LIMIT 12`)
    .all(minFit, since, since) as Raw[];
  return rows.map(hydrate);
}

export function getJob(id: number): JobRow | null {
  const r = getDb().prepare(`${SELECT} WHERE j.id = ?`).get(id) as Raw | undefined;
  return r ? hydrate(r) : null;
}

export function duplicatesOf(id: number): { id: number; locations: string[]; url: string }[] {
  return (getDb().prepare("SELECT id, locations, url FROM jobs WHERE duplicate_of = ?").all(id) as Raw[]).map((r) => ({
    id: r.id as number, url: r.url as string, locations: parseJson(r.locations as string, []),
  }));
}

export type SourceHealth = {
  total: number; ok: number; erroring: number; disabled: number; nonIndia: number;
  lastCheck: number | null; workerHeartbeat: number | null; contactsDown: string[];
  /** How old the heartbeat may be before the radar counts as stopped: 3 min always-on, 45 min on the GitHub timer. */
  staleAfterMs: number; radarMode: "always" | "actions";
  byAts: { ats: string; total: number; ok: number }[];
};

export function sourceHealth(): SourceHealth {
  const db = getDb();
  const agg = db.prepare(`SELECT
      COUNT(*) total,
      SUM(CASE WHEN tier='normal' AND consecutive_failures = 0 AND last_ok_at IS NOT NULL THEN 1 ELSE 0 END) ok,
      SUM(CASE WHEN tier='normal' AND consecutive_failures > 0 THEN 1 ELSE 0 END) erroring,
      SUM(CASE WHEN tier='disabled' THEN 1 ELSE 0 END) disabled,
      SUM(CASE WHEN tier='nonindia' THEN 1 ELSE 0 END) nonIndia,
      MAX(last_checked_at) lastCheck
    FROM companies`).get() as Record<string, number>;
  const hb = db.prepare("SELECT value FROM settings WHERE key='worker_heartbeat'").get() as { value: string } | undefined;
  const contactsDown = (db.prepare("SELECT name FROM companies WHERE is_contact = 1 AND consecutive_failures >= 3").all() as { name: string }[]).map((r) => r.name);
  const byAts = db.prepare(`SELECT ats, COUNT(*) total, SUM(CASE WHEN consecutive_failures = 0 AND last_ok_at IS NOT NULL THEN 1 ELSE 0 END) ok
    FROM companies WHERE tier = 'normal' GROUP BY ats ORDER BY total DESC`).all() as SourceHealth["byAts"];
  const mode = db.prepare("SELECT value FROM settings WHERE key='radar_mode'").get() as { value: string } | undefined;
  const radarMode = mode && JSON.parse(mode.value) === "actions" ? "actions" : "always";
  return {
    radarMode, staleAfterMs: radarMode === "actions" ? 45 * 60_000 : 3 * 60_000,
    total: agg.total || 0, ok: agg.ok || 0, erroring: agg.erroring || 0, disabled: agg.disabled || 0, nonIndia: agg.nonIndia || 0,
    lastCheck: agg.lastCheck || null, workerHeartbeat: hb ? Number(JSON.parse(hb.value)) : null, contactsDown, byAts,
  };
}

export function todayCounts() {
  const db = getDb();
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const s = start.getTime();
  const r = db.prepare(`SELECT
      SUM(CASE WHEN rule_pass = 1 AND baseline = 0 AND duplicate_of IS NULL THEN 1 ELSE 0 END) matches,
      SUM(CASE WHEN alerted_at IS NOT NULL THEN 1 ELSE 0 END) alerts,
      SUM(CASE WHEN baseline = 0 THEN 1 ELSE 0 END) newJobs
    FROM jobs WHERE detected_at >= ?`).get(s) as Record<string, number | null>;
  return { matches: r.matches || 0, alerts: r.alerts || 0, newJobs: r.newJobs || 0 };
}

/** Median minutes from posting to applying, over the last 30 applications. */
export function applySpeed(): { medianMin: number | null; samples: number; under2h: number } {
  const rows = getDb().prepare(`SELECT applied_at - posted_at AS d FROM applications
    WHERE applied_at IS NOT NULL AND posted_at IS NOT NULL AND applied_at >= posted_at ORDER BY applied_at DESC LIMIT 30`).all() as { d: number }[];
  if (!rows.length) return { medianMin: null, samples: 0, under2h: 0 };
  const v = rows.map((r) => r.d / 60000).sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  const median = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  return { medianMin: Math.round(median), samples: v.length, under2h: v.filter((x) => x <= 120).length };
}

export function recentEvents(limit = 8) {
  return getDb().prepare("SELECT e.*, c.name AS company FROM events e LEFT JOIN companies c ON c.id = e.company_id ORDER BY e.created_at DESC LIMIT ?").all(limit) as {
    id: number; type: string; company: string | null; message: string; created_at: number;
  }[];
}
