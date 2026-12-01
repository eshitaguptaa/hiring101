import { getDb } from "@/lib/db";
import { probeSlug } from "@/lib/adapters";
import { addCompany, slugVariants } from "@/lib/seed";
import { log } from "./log";

const PER_TICK = Number(process.env.DISCOVERY_PER_TICK || 6);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Finds the job board behind each candidate company name by probing
 * Greenhouse, Lever, Ashby and SmartRecruiters. Found boards join the watchlist;
 * the first poll then decides whether the company hires in India.
 */
export async function runDiscoveryTick() {
  const db = getDb();
  const batch = db.prepare("SELECT name FROM discovery_candidates WHERE probed_at IS NULL ORDER BY rowid LIMIT ?").all(PER_TICK) as { name: string }[];
  for (const { name } of batch) {
    const display = name.split("|")[0].trim();
    let found: string | null = null;
    outer: for (const slug of slugVariants(name).slice(0, 4)) {
      for (const ats of ["greenhouse", "lever", "ashby"] as const) {
        const already = db.prepare("SELECT 1 FROM companies WHERE ats = ? AND slug = ?").get(ats, slug);
        if (already) { found = `${ats}:${slug} (exists)`; break outer; }
        const r = await probeSlug(ats, slug);
        await sleep(300);
        if (r.ok) {
          addCompany({ name: display, ats, slug }, { source: "discovered" });
          found = `${ats}:${slug} (${r.jobs} jobs)`;
          break outer;
        }
      }
    }
    if (!found) {
      const srSlug = display.replace(/[^A-Za-z0-9]/g, "");
      const r = await probeSlug("smartrecruiters", srSlug);
      if (r.ok && r.jobs > 0) {
        addCompany({ name: display, ats: "smartrecruiters", slug: srSlug }, { source: "discovered" });
        found = `smartrecruiters:${srSlug} (${r.jobs} India jobs)`;
      }
    }
    db.prepare("UPDATE discovery_candidates SET probed_at = ?, result = ? WHERE name = ?").run(Date.now(), found || "not found", name);
    if (found) log(`discovered ${display} → ${found}`);
  }
}
