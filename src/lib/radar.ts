import { getDb, parseJson } from "./db";
import { DETAIL_ATS_LIST, getAdapter } from "./adapters";
import type { CompanyRef, RawJob } from "./adapters/types";
import { HttpError, workdayOpen } from "./adapters/types";
import { computePriority, evaluateJob, quickPrefilter } from "./rules";
import { getAlertSettings, getProfile, getSetting, setSetting, type Profile } from "./settings";
import { normalizeTitle } from "./text";
import { getJob, type JobRow } from "./jobs";
import { scoreAts, skillsFromJd } from "./ats";
import { getResume } from "./resume";

export type CompanyRow = {
  id: number; name: string; ats: string; slug: string; config: string; tier: string; is_contact: number;
  contact_name: string | null; muted: number; baseline_done: number; last_checked_at: number | null; next_check_at: number;
  last_ok_at: number | null; consecutive_failures: number; last_error: string | null; last_fresher_post_at: number | null;
  open_jobs: number; india_jobs: number; source: string;
};

const SEC = 1000;
export function cadenceMs(c: Pick<CompanyRow, "is_contact" | "tier" | "last_fresher_post_at"> & { ats?: string }, ref = Date.now()): number {
  const base = baseCadenceMs(c, ref);
  // Workday throttles by caller address across all its companies, so its boards get a slower floor:
  // 15 min for contact companies, 30 min for the rest (one Radar run every 15 min either way).
  if (c.ats === "workday") return Math.max(base, Number(c.is_contact ? process.env.CADENCE_WORKDAY_CONTACT_SEC || 900 : process.env.CADENCE_WORKDAY_SEC || 1800) * SEC);
  return base;
}
function baseCadenceMs(c: Pick<CompanyRow, "is_contact" | "tier" | "last_fresher_post_at">, ref: number): number {
  if (c.tier === "nonindia") return Number(process.env.CADENCE_NONINDIA_SEC || 86400) * SEC;
  if (c.is_contact) return Number(process.env.CADENCE_CONTACT_SEC || 60) * SEC;
  if (c.last_fresher_post_at && ref - c.last_fresher_post_at < 30 * 86400_000) return Number(process.env.CADENCE_ACTIVE_SEC || 180) * SEC;
  return Number(process.env.CADENCE_NORMAL_SEC || 300) * SEC;
}

function jitter(ms: number) {
  return Math.round(ms * (0.9 + Math.random() * 0.2));
}

export function toRef(c: CompanyRow): CompanyRef {
  return { id: c.id, name: c.name, ats: c.ats, slug: c.slug, config: parseJson(c.config, {}) };
}

export type CheckOutcome = { ok: boolean; newJobs: number; alertable: number[]; closed: number[]; reopened: number[]; surge?: string; error?: string };

/** Fetches one company's board, stores new postings, evaluates rules, and returns job ids that deserve an alert. */
export async function checkCompany(c: CompanyRow, opts: { detailBudget?: number } = {}): Promise<CheckOutcome> {
  const db = getDb();
  const profile = getProfile();
  const ref = toRef(c);
  const adapter = getAdapter(c.ats);
  const t0 = Date.now();
  try {
    const res = await adapter.list(ref);
    const baselineRun = !c.baseline_done;
    const existing = new Map(
      (db.prepare("SELECT id, ext_id FROM jobs WHERE company_id = ? AND closed_at IS NULL").all(c.id) as { id: number; ext_id: string }[]).map((r) => [r.ext_id, r.id]),
    );
    const seen = new Set<string>();
    const alertable: number[] = [];
    const closed: number[] = [];
    const reopened: number[] = [];
    let newJobs = 0;
    let detailBudget = opts.detailBudget ?? (c.ats === "workday" ? 5 : baselineRun ? 40 : 25); // Workday throttles hard; backfillDetails() fills the rest slowly
    const touch = db.prepare("UPDATE jobs SET last_seen_at = ? WHERE id = ?");
    const resetMiss = db.prepare("UPDATE jobs SET miss_count = 0 WHERE id = ?");
    const reopen = db.prepare("SELECT id FROM jobs WHERE company_id = ? AND ext_id = ?");

    for (const raw of res.jobs) {
      if (seen.has(raw.extId)) continue;
      seen.add(raw.extId);
      const existingId = existing.get(raw.extId);
      if (existingId) { touch.run(t0, existingId); resetMiss.run(existingId); continue; }
      const prior = reopen.get(c.id, raw.extId) as { id: number } | undefined;
      if (prior) { // was closed, came back
        db.prepare("UPDATE jobs SET closed_at = NULL, closed_reason = NULL, miss_count = 0, last_seen_at = ? WHERE id = ?").run(t0, prior.id);
        reopened.push(prior.id);
        continue;
      }

      let job: RawJob = raw;
      let detailAt: number | null = null;
      const recentEnough = !raw.postedAt || t0 - raw.postedAt < 7 * 86400_000;
      if (raw.needsDetail && adapter.fetchDetail && detailBudget > 0 && quickPrefilter(raw.title, raw.locations, profile) && (!baselineRun || recentEnough)) {
        detailBudget--;
        try {
          const extra = await adapter.fetchDetail(ref, raw);
          job = { ...raw, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v != null && !(Array.isArray(v) && v.length === 0) && v !== "")) };
          detailAt = t0;
        } catch (e) { // keep list data; rules still run on title/location; backfillDetails() tries again
          if (e instanceof HttpError && e.status === 429) detailBudget = 0; // throttled: stop asking this board for more
        }
      }
      const id = insertJob(c, job, profile, baselineRun, t0);
      if (id == null) continue;
      if (detailAt) db.prepare("UPDATE jobs SET detail_at = ? WHERE id = ?").run(detailAt, id);
      newJobs++;
      const row = db.prepare("SELECT rule_pass, duplicate_of FROM jobs WHERE id = ?").get(id) as { rule_pass: number; duplicate_of: number | null };
      if (!baselineRun && row.rule_pass && row.duplicate_of == null && !c.muted) alertable.push(id);
    }

    // A posting that vanished from a full listing is closed. It must be missing from two polls in a row
    // (one glitchy response must never wipe or flap the feed), and an empty listing never closes anything.
    if (res.complete && res.jobs.length > 0) {
      const missed = db.prepare("UPDATE jobs SET miss_count = miss_count + 1 WHERE id = ?");
      const missCount = db.prepare("SELECT miss_count FROM jobs WHERE id = ?");
      for (const [extId, id] of existing) {
        if (seen.has(extId)) continue;
        missed.run(id);
        if ((missCount.get(id) as { miss_count: number }).miss_count >= CLOSE_AFTER_MISSES) { closeJob(id, t0); closed.push(id); }
      }
    }

    const counts = db.prepare(`SELECT COUNT(*) open, SUM(is_india) india,
        MAX(CASE WHEN rule_pass = 1 THEN COALESCE(posted_at, detected_at) END) lastFresher
      FROM jobs WHERE company_id = ? AND closed_at IS NULL`).get(c.id) as { open: number; india: number | null; lastFresher: number | null };
    const india = counts.india || 0;
    let tier = c.tier === "disabled" ? "normal" : c.tier;
    if (res.complete && india === 0 && !c.is_contact) tier = "nonindia";
    else if (india > 0 || c.is_contact || !res.complete) tier = "normal";
    const updated = { ...c, tier, last_fresher_post_at: counts.lastFresher ?? c.last_fresher_post_at };
    db.prepare(`UPDATE companies SET last_checked_at = ?, last_ok_at = ?, consecutive_failures = 0, last_error = NULL, baseline_done = 1,
        open_jobs = ?, india_jobs = ?, tier = ?, last_fresher_post_at = ?, next_check_at = ? WHERE id = ?`)
      .run(t0, t0, counts.open, india, tier, updated.last_fresher_post_at, t0 + jitter(cadenceMs(updated)), c.id);

    const surge = baselineRun ? undefined : detectSurge(c);
    return { ok: true, newJobs, alertable, closed, reopened, surge };
  } catch (e) {
    const err = e as Error;
    const failures = c.consecutive_failures + 1;
    const throttled = err instanceof HttpError && err.status === 429; // shared-address throttling, not a broken board: retry soon, don't sit out an hour
    const backoff = throttled ? Math.min(cadenceMs(c) * 2, 3600_000) : Math.min(cadenceMs(c) * 2 ** Math.min(failures, 6), 3600_000);
    let tier = c.tier;
    // discovered boards that keep 404-ing are gone; seeded/contact ones stay visible as "erroring"
    if (err instanceof HttpError && err.status === 404 && failures >= 5 && c.source === "discovered") tier = "disabled";
    db.prepare("UPDATE companies SET last_checked_at = ?, consecutive_failures = ?, last_error = ?, next_check_at = ?, tier = ? WHERE id = ?")
      .run(t0, failures, err.message.slice(0, 300), t0 + jitter(backoff), tier, c.id);
    return { ok: false, newJobs: 0, alertable: [], closed: [], reopened: [], error: err.message };
  }
}

const CLOSE_AFTER_MISSES = 2;
const WORKDAY_LIVENESS_PER_RUN = Number(process.env.WORKDAY_LIVENESS_PER_RUN || 8);
const WORKDAY_BACKFILL_PER_RUN = Number(process.env.WORKDAY_BACKFILL_PER_RUN || 5);

/** Closing never deletes anything: the job stays in the database as history (see the Closed tab on the Radar). */
export function closeJob(id: number, at = Date.now(), reason = "Removed from the company's job board") {
  getDb().prepare("UPDATE jobs SET closed_at = ?, closed_reason = ? WHERE id = ? AND closed_at IS NULL").run(at, reason, id);
}

/**
 * Boards whose list is only a "newest N" window (Workday, Oracle, Amazon, Microsoft) can't tell us a job closed by
 * its absence. For those, ask the board about each tracked job directly. Returns the ids that turned out closed.
 * Only jobs that fell out of the window (not seen for `staleMs`) are asked, oldest first.
 */
export async function livenessSweep(opts: { limit?: number; staleMs?: number; maxMs?: number; onlyAts?: string } = {}): Promise<{ closed: number[]; checked: number }> {
  const db = getDb();
  const limit = opts.limit ?? 40;
  const stale = Date.now() - (opts.staleMs ?? 20 * 60_000);
  const candidates = db.prepare(`SELECT j.id, j.ext_id, j.company_id, c.ats FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.closed_at IS NULL AND j.duplicate_of IS NULL AND j.last_seen_at < ? AND c.tier != 'disabled'
        AND (j.is_india = 1 OR j.rule_pass = 1 OR EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id))
        AND c.ats IN ('workday','oraclehcm','amazon','microsoft')
      ORDER BY COALESCE(j.liveness_at, 0) ASC, j.last_seen_at ASC LIMIT ?`).all(stale, limit * 5) as { id: number; ext_id: string; company_id: number; ats: string }[];
  // Workday is one shared, throttled door: only a few of its jobs per run, all from ONE company, so the safety brake
  // below still sees a whole batch from that board and can tell a real wave of closures from an outage.
  let wdCompany: number | null = null;
  let wdPicked = 0;
  const rows = candidates.filter((r) => {
    if (r.ats !== "workday") return true;
    if (wdCompany == null) wdCompany = r.company_id;
    if (r.company_id !== wdCompany || wdPicked >= WORKDAY_LIVENESS_PER_RUN) return false;
    wdPicked++;
    return true;
  }).slice(0, limit).filter((r) => !opts.onlyAts || r.ats === opts.onlyAts);
  const companies = new Map<number, CompanyRow | undefined>();
  const closed: number[] = [];
  const gone: { id: number; company_id: number }[] = [];
  const perCompany = new Map<number, number>();
  const checkedBy = new Map<number, number>();
  let checked = 0;
  const deadline = Date.now() + (opts.maxMs ?? 60_000);
  for (const r of rows) {
    if (Date.now() > deadline) break;
    if (!companies.has(r.company_id)) companies.set(r.company_id, db.prepare("SELECT * FROM companies WHERE id = ?").get(r.company_id) as CompanyRow | undefined);
    const c = companies.get(r.company_id);
    const adapter = c && getAdapter(c.ats);
    if (!c || !adapter?.isOpen) continue;
    if (c.ats === "workday" && !workdayOpen()) continue; // Workday is rate-limiting us (or, on GitHub, your PC sent nothing): ask nothing
    let open: boolean | null = null;
    try { open = await adapter.isOpen(toRef(c), r.ext_id); } catch { open = null; }
    db.prepare("UPDATE jobs SET liveness_at = ? WHERE id = ?").run(Date.now(), r.id);
    checked++;
    checkedBy.set(r.company_id, (checkedBy.get(r.company_id) || 0) + 1);
    if (open === false) { gone.push(r); perCompany.set(r.company_id, (perCompany.get(r.company_id) || 0) + 1); } // decided below, once the whole batch is known
    else if (open === true) db.prepare("UPDATE jobs SET last_seen_at = ?, miss_count = 0 WHERE id = ?").run(Date.now(), r.id);
  }
  // Safety brake: if nearly everything checked at one company looks closed at once, first prove the board answers
  // correctly for a job its own list shows right now (control check). If it doesn't, we are looking at an outage or a
  // changed address format — closing would wipe real jobs, so hold and flag it. If the control passes, the closures are real.
  const verdict = new Map<number, boolean>();
  for (const g of gone) {
    const n = perCompany.get(g.company_id) || 0, of = checkedBy.get(g.company_id) || 1;
    if (n >= 5 && n / of >= 0.8) {
      if (!verdict.has(g.company_id)) {
        const c = companies.get(g.company_id)!;
        const ctl = db.prepare("SELECT ext_id FROM jobs WHERE company_id = ? AND closed_at IS NULL AND last_seen_at >= ? ORDER BY last_seen_at DESC LIMIT 1").get(g.company_id, stale) as { ext_id: string } | undefined;
        let ok = false;
        if (ctl) { try { ok = (await getAdapter(c.ats).isOpen!(toRef(c), ctl.ext_id)) === true; } catch { ok = false; } }
        verdict.set(g.company_id, ok);
        if (!ok) recordEvent("source_down", `${c.name}: ${n} of ${of} checked jobs look closed at once and the control check failed — not closing them (board outage or format change?)`, g.company_id);
      }
      if (!verdict.get(g.company_id)) continue;
    }
    closeJob(g.id, Date.now(), "The board reports this posting as no longer available");
    closed.push(g.id);
  }
  return { closed, checked };
}

function insertJob(c: CompanyRow, j: RawJob, profile: Profile, baseline: boolean, ref: number): number | null {
  const db = getDb();
  const description = j.description || "";
  const r = evaluateJob({ title: j.title, locations: j.locations, description, postedAt: j.postedAt }, profile, ref);
  const norm = normalizeTitle(j.title);

  // Same title already open at this company in the last 7 days → one card with several locations
  // (same company + same title + same team, i.e. one role advertised in several cities)
  const dup = db.prepare(`SELECT id, locations FROM jobs WHERE company_id = ? AND norm_title = ? AND closed_at IS NULL AND duplicate_of IS NULL
      AND detected_at >= ? AND COALESCE(team, '') = ? ORDER BY detected_at ASC LIMIT 1`).get(c.id, norm, ref - 7 * 86400_000, j.team || "") as { id: number; locations: string } | undefined;
  // Same title seen before and since closed → a repost
  const prev = dup ? undefined : (db.prepare(`SELECT repost_count FROM jobs WHERE company_id = ? AND norm_title = ? AND closed_at IS NOT NULL
      AND detected_at >= ? ORDER BY detected_at DESC LIMIT 1`).get(c.id, norm, ref - 120 * 86400_000) as { repost_count: number } | undefined);

  const local = skillsFromJd(description);
  const alerts = getAlertSettings();
  const priority = computePriority({ isContact: !!c.is_contact, isNewGrad: r.isNewGrad, fit: null, eligible: r.eligible }, alerts);

  const info = db.prepare(`INSERT OR IGNORE INTO jobs (company_id, ext_id, title, norm_title, locations, is_india, url, apply_url, team, description,
      posted_at, detected_at, last_seen_at, baseline, rule_pass, rule_reasons, exp_min, batch_years, eligible, dealbreakers, is_newgrad, is_ghost,
      repost_count, duplicate_of, must_skills, nice_skills, priority)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    c.id, j.extId, j.title, norm, JSON.stringify(j.locations), r.isIndia ? 1 : 0, j.url, j.applyUrl || null, j.team || null,
    r.isIndia ? description.slice(0, 20000) : null, // non-India postings are only remembered (so they never count as new), not stored in full
    j.postedAt, ref, ref, baseline ? 1 : 0, r.pass ? 1 : 0, JSON.stringify(r.reasons), r.expMin, JSON.stringify(r.batchYears), r.eligible,
    JSON.stringify(r.dealbreakers), r.isNewGrad ? 1 : 0, r.isGhost ? 1 : 0, prev ? prev.repost_count + 1 : 0, dup?.id ?? null,
    local.must.length ? JSON.stringify(local.must) : null, local.nice.length ? JSON.stringify(local.nice) : null, priority,
  );
  if (!info.changes) return null;
  const id = Number(info.lastInsertRowid);
  if (dup) {
    const merged = [...new Set([...parseJson<string[]>(dup.locations, []), ...j.locations])];
    db.prepare("UPDATE jobs SET locations = ? WHERE id = ?").run(JSON.stringify(merged), dup.id);
  }
  if (r.pass) refreshLocalAts(id);
  return id;
}

/**
 * Fetches the full posting for matched jobs that were stored without one (older postings on a company's first scan,
 * or a details request that failed). Then re-checks eligibility and queues a fresh fit score, so a job is never
 * judged on an empty description and its Apply button gets the board's real link.
 */
export async function backfillDetails(limit = 15, opts: { onlyAts?: string } = {}): Promise<number> {
  const db = getDb();
  const profile = getProfile();
  const alerts = getAlertSettings();
  const ats = DETAIL_ATS_LIST.map((a) => `'${a}'`).join(",");
  // Every matched job whose full posting hasn't been loaded yet (missing, or only the list's short summary).
  const rows = db.prepare(`SELECT j.id, j.ext_id, j.title, j.locations, j.url, j.apply_url, j.posted_at, j.exp_min, j.description AS old_desc, c.* , j.id AS job_id
      FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.rule_pass = 1 AND j.closed_at IS NULL AND j.duplicate_of IS NULL AND j.status != 'dismissed' AND j.is_india = 1
        AND (j.detail_at IS NULL OR (j.detail_at < 0 AND -j.detail_at < ?)) AND c.ats IN (${ats}) AND COALESCE(j.posted_at, j.detected_at) >= ?
      ORDER BY (j.detail_at IS NULL) DESC, (COALESCE(LENGTH(j.description), 0) < 300) DESC, c.is_contact DESC, j.detected_at DESC LIMIT ?`).all(Date.now() - 12 * 3600_000, Date.now() - 45 * 86400_000, limit) as DetailRow[];
  let filled = 0;
  let wd = 0;
  for (const r of rows) {
    if (opts.onlyAts && r.ats !== opts.onlyAts) continue;
    if (r.ats === "workday") { // shared, throttled door: a few per run, none while Workday is cooling down
      if (wd >= WORKDAY_BACKFILL_PER_RUN || !workdayOpen()) continue;
      wd++;
    }
    if (await fillDetail(r, profile, alerts)) filled++;
  }
  return filled;
}

type DetailRow = CompanyRow & { job_id: number; ext_id: string; title: string; locations: string; url: string; apply_url: string | null; posted_at: number | null; old_desc: string | null };

/** Loads one job's full posting, stores it and re-checks the job against your rules. True when a description was stored. */
async function fillDetail(r: DetailRow, profile: Profile, alerts: ReturnType<typeof getAlertSettings>): Promise<boolean> {
  const db = getDb();
    const adapter = getAdapter(r.ats);
    if (!adapter?.fetchDetail) return false;
    const raw: RawJob = { extId: r.ext_id, title: r.title, locations: parseJson(r.locations, []), url: r.url, applyUrl: r.apply_url || undefined, postedAt: r.posted_at };
    let extra: Partial<RawJob>;
    try { extra = await adapter.fetchDetail(toRef(r), raw); } catch {
      // Failed: judge the job on what we have for now (a negative stamp), and try again in 12 hours.
      db.prepare("UPDATE jobs SET detail_at = ? WHERE id = ?").run(-Date.now(), r.job_id);
      return false;
    }
    const description = (extra.description || "").slice(0, 20000);
    if (description.length < 40 || description.length <= (r.old_desc || "").length) {
      db.prepare("UPDATE jobs SET detail_at = ? WHERE id = ?").run(Date.now(), r.job_id);
      return false;
    }
    const e = evaluateJob({ title: r.title, locations: raw.locations, description, postedAt: r.posted_at }, profile);
    const local = skillsFromJd(description);
    const priority = computePriority({ isContact: !!r.is_contact, isNewGrad: e.isNewGrad, fit: null, eligible: e.eligible }, alerts);
    db.prepare(`UPDATE jobs SET description = ?, url = COALESCE(?, url), apply_url = COALESCE(?, apply_url), team = COALESCE(team, ?),
        rule_pass = ?, rule_reasons = ?, exp_min = ?, batch_years = ?, eligible = ?, dealbreakers = ?, is_newgrad = ?, is_ghost = ?, priority = ?,
        must_skills = ?, nice_skills = ?, fit_score = NULL, fit_reason = NULL, scored_at = NULL, score_attempts = 0,
        ai_exp_min = NULL, ai_exp_quote = NULL, detail_at = ? WHERE id = ?`).run(
      description, extra.url || null, extra.applyUrl || null, extra.team || null,
      e.pass ? 1 : 0, JSON.stringify(e.reasons), e.expMin, JSON.stringify(e.batchYears), e.eligible, JSON.stringify(e.dealbreakers),
      e.isNewGrad ? 1 : 0, e.isGhost ? 1 : 0, priority,
      local.must.length ? JSON.stringify(local.must) : null, local.nice.length ? JSON.stringify(local.nice) : null, Date.now(), r.job_id);
    if (e.pass) refreshLocalAts(r.job_id);
    return true;
}

/**
 * Opening a job whose full posting hasn't been loaded yet fetches it right then (dashboard only, ~1–3 s),
 * so you never read a summary-only job. Returns true when the stored job changed.
 */
export async function loadJobDetailNow(jobId: number): Promise<boolean> {
  const ats = DETAIL_ATS_LIST.map((a) => `'${a}'`).join(",");
  const r = getDb().prepare(`SELECT j.id, j.ext_id, j.title, j.locations, j.url, j.apply_url, j.posted_at, j.exp_min, j.description AS old_desc, c.* , j.id AS job_id
      FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.id = ? AND j.closed_at IS NULL AND c.ats IN (${ats}) AND (j.detail_at IS NULL OR j.detail_at < 0)`).get(jobId) as DetailRow | undefined;
  if (!r) return false;
  try { return await fillDetail(r, getProfile(), getAlertSettings()); } catch { return false; }
}

/** Recomputes the ATS score for a job against the stored resume (no AI needed). */
export function refreshLocalAts(jobId: number) {
  const resume = getResume();
  const job = getJob(jobId);
  if (!resume || !job) return;
  const res = scoreAts({
    resumeText: resume.text, parse: resume.parse,
    mustSkills: job.must_skills || [], niceSkills: job.nice_skills || [],
    dealbreakers: job.dealbreakers, profile: getProfile(),
  });
  getDb().prepare("UPDATE jobs SET ats_score = ?, ats_verdict = ?, ats_missing = ? WHERE id = ?")
    .run(res.score, res.verdict, JSON.stringify(res.mustMissing.concat(res.niceMissing).slice(0, 8)), jobId);
}

function detectSurge(c: CompanyRow): string | undefined {
  const db = getDb();
  const since = Date.now() - 7 * 86400_000;
  const n = (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE company_id = ? AND rule_pass = 1 AND duplicate_of IS NULL AND baseline = 0 AND detected_at >= ?`)
    .get(c.id, since) as { n: number }).n;
  const threshold = Number(process.env.SURGE_THRESHOLD || 5);
  if (n < threshold) return undefined;
  const recent = db.prepare("SELECT 1 FROM events WHERE type = 'surge' AND company_id = ? AND created_at >= ?").get(c.id, since);
  if (recent) return undefined;
  const msg = `${c.name} opened ${n} roles matching you in India this week — likely batch hiring. Apply widely there and ping recruiters.`;
  db.prepare("INSERT INTO events(type, company_id, message, created_at) VALUES('surge', ?, ?, ?)").run(c.id, msg, Date.now());
  return msg;
}

export function profileSummary(): string {
  const p = getProfile();
  const resume = getResume();
  const skills = resume ? (getSetting<string[] | null>("resume_skills", null) || []) : [];
  return [
    `B.Tech CSE, graduating ${p.batchYear} (batch ${p.batchYear}).`,
    p.cgpa != null ? `CGPA ${p.cgpa}/10.` : "",
    p.aboutMe,
    "No full-time work experience yet.",
    skills.length ? `Resume skills: ${skills.join(", ")}.` : "",
    p.cities.length ? `Preferred cities: ${p.cities.join(", ")}.` : "Open to any Indian city.",
  ].filter(Boolean).join(" ");
}

export function markAlerted(jobId: number, messageId: number | null) {
  getDb().prepare("UPDATE jobs SET alerted_at = ?, alert_msg_id = ? WHERE id = ?").run(Date.now(), messageId, jobId);
}

export function jobForAlert(id: number): JobRow | null {
  return getJob(id);
}

export function recordEvent(type: string, message: string, companyId: number | null = null) {
  getDb().prepare("INSERT INTO events(type, company_id, message, created_at) VALUES(?, ?, ?, ?)").run(type, companyId, message, Date.now());
}

export function onceEvery(key: string, ms: number): boolean {
  const last = getSetting<number>(`once_${key}`, 0);
  if (Date.now() - last < ms) return false;
  setSetting(`once_${key}`, Date.now());
  return true;
}
