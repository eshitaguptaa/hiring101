import { getDb } from "@/lib/db";
import { esc, sendMessage } from "@/lib/telegram";
import { log } from "./log";

function istToday(): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: parseInt(get("hour"), 10) };
}

/** Pipeline nudges: due next-steps (from 9 AM IST), OA expiry, and 14-day ghosting. */
export async function runReminders() {
  const db = getDb();
  const { date, hour } = istToday();
  if (hour < 9 || hour >= 23) return;

  const due = db.prepare(`SELECT id, company, role, next_step, next_date FROM applications
      WHERE next_date IS NOT NULL AND next_date <= ? AND (reminded_on IS NULL OR reminded_on != ?) AND stage NOT IN ('rejected','ghosted','offer')`)
    .all(date, date) as { id: number; company: string; role: string; next_step: string | null; next_date: string }[];
  for (const a of due) {
    const overdue = a.next_date < date ? ` (was due ${a.next_date})` : "";
    await sendMessage(`⏰ <b>${esc(a.company)}</b> — ${esc(a.next_step || "next step")}${overdue}\n${esc(a.role)}`);
    db.prepare("UPDATE applications SET reminded_on = ? WHERE id = ?").run(date, a.id);
  }

  const oa = db.prepare(`SELECT id, company FROM applications WHERE stage = 'oa' AND oa_nudged = 0 AND stage_updated_at <= ?`)
    .all(Date.now() - 2 * 86400_000) as { id: number; company: string }[];
  for (const a of oa) {
    await sendMessage(`🧪 <b>${esc(a.company)}</b> OA: links usually expire in 3–5 days. Done it yet? Move the card when you have.`);
    db.prepare("UPDATE applications SET oa_nudged = 1 WHERE id = ?").run(a.id);
  }

  const ghost = db.prepare(`SELECT id, company, role FROM applications WHERE stage = 'applied' AND ghost_nudged = 0 AND stage_updated_at <= ?`)
    .all(Date.now() - 14 * 86400_000) as { id: number; company: string; role: string }[];
  for (const a of ghost) {
    await sendMessage(`👻 No response from <b>${esc(a.company)}</b> in 14 days (${esc(a.role)}). Mark as Ghosted in Pipeline, or follow up with a referral?`);
    db.prepare("UPDATE applications SET ghost_nudged = 1 WHERE id = ?").run(a.id);
  }
  if (due.length + oa.length + ghost.length) log(`reminders sent: ${due.length} due, ${oa.length} OA, ${ghost.length} ghost`);
}
