import { getDb } from "./db";
import type { JobRow } from "./jobs";

import { STAGES, type Application, type StageKey } from "./pipelineTypes";
export { STAGES, CHANNELS, type Application, type StageKey } from "./pipelineTypes";

export function listApplications(): Application[] {
  return getDb().prepare(`SELECT a.*, j.closed_at AS job_closed_at FROM applications a LEFT JOIN jobs j ON j.id = a.job_id
      ORDER BY a.stage_updated_at DESC`).all() as Application[];
}

export function createApplication(a: { company: string; role: string; url?: string | null; job_id?: number | null; posted_at?: number | null; stage?: StageKey; channel?: string; notes?: string | null }): number {
  const t = Date.now();
  const stage = a.stage || "saved";
  const info = getDb().prepare(`INSERT INTO applications(job_id, company, role, url, stage, channel, posted_at, applied_at, stage_updated_at, notes, created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(a.job_id ?? null, a.company, a.role, a.url ?? null, stage, a.channel || "direct", a.posted_at ?? null, stage === "saved" ? null : t, t, a.notes ?? null, t);
  return Number(info.lastInsertRowid);
}

export function createApplicationFromJob(job: JobRow, stage: StageKey = "saved"): number {
  const db = getDb();
  const existing = db.prepare("SELECT id FROM applications WHERE job_id = ?").get(job.id) as { id: number } | undefined;
  if (existing) return existing.id;
  db.prepare("UPDATE jobs SET status = 'pipeline' WHERE id = ?").run(job.id);
  return createApplication({
    company: job.company, role: job.title, url: job.apply_url || job.url, job_id: job.id,
    posted_at: job.posted_at && job.posted_at <= job.detected_at + 60_000 ? job.posted_at : job.detected_at,
    stage, channel: job.is_contact ? "referral" : "direct",
  });
}

const STAGE_KEYS = STAGES.map((s) => s.key) as string[];

export function updateApplication(id: number, patch: Partial<Pick<Application, "stage" | "channel" | "next_step" | "next_date" | "notes" | "company" | "role" | "url">>) {
  const db = getDb();
  const cur = db.prepare("SELECT * FROM applications WHERE id = ?").get(id) as Application | undefined;
  if (!cur) throw new Error("Not found");
  const next = { ...cur, ...patch };
  if (patch.stage && !STAGE_KEYS.includes(patch.stage)) throw new Error("Bad stage");
  const t = Date.now();
  const stageChanged = patch.stage && patch.stage !== cur.stage;
  const appliedAt = cur.applied_at ?? (stageChanged && patch.stage !== "saved" ? t : null);
  db.prepare(`UPDATE applications SET company=?, role=?, url=?, stage=?, channel=?, next_step=?, next_date=?, notes=?, applied_at=?, stage_updated_at=?,
      ghost_nudged = CASE WHEN ? THEN 0 ELSE ghost_nudged END, oa_nudged = CASE WHEN ? THEN 0 ELSE oa_nudged END WHERE id=?`)
    .run(next.company, next.role, next.url, next.stage, next.channel, next.next_step || null, next.next_date || null, next.notes || null, appliedAt,
      stageChanged ? t : cur.stage_updated_at, stageChanged ? 1 : 0, stageChanged ? 1 : 0, id);
}

export function deleteApplication(id: number) {
  const db = getDb();
  const a = db.prepare("SELECT job_id FROM applications WHERE id = ?").get(id) as { job_id: number | null } | undefined;
  db.prepare("DELETE FROM applications WHERE id = ?").run(id);
  if (a?.job_id) db.prepare("UPDATE jobs SET status = 'new' WHERE id = ? AND status = 'pipeline'").run(a.job_id);
}

export function pipelineStats() {
  const apps = listApplications();
  const byChannel: Record<string, { sent: number; responded: number }> = {};
  const reachedOrBeyond = (s: string) => ["oa", "technical", "hr", "offer"].includes(s);
  for (const a of apps) {
    if (a.stage === "saved") continue;
    const c = (byChannel[a.channel] ||= { sent: 0, responded: 0 });
    c.sent++;
    if (reachedOrBeyond(a.stage) || (a.stage === "rejected" && a.notes?.toLowerCase().includes("after interview"))) c.responded++;
  }
  const funnel = STAGES.map((s) => ({ ...s, count: apps.filter((a) => a.stage === s.key).length }));
  return { byChannel, funnel, total: apps.length };
}
