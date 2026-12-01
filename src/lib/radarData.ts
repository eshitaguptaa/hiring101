import { applyNowLane, applySpeed, feedFacets, listFeed, recentEvents, sourceHealth, todayCounts, type FeedFilters, type JobRow } from "./jobs";
import { getAlertSettings, getProfile } from "./settings";
import { geminiConfigured, quotaLeft } from "./gemini";
import { telegramConfigured, getChatId } from "./telegram";
import { getResume } from "./resume";
import { postedTs } from "./format";
import { getDb } from "./db";

const hasFitScores = () => !!getDb().prepare("SELECT 1 FROM jobs WHERE fit_score IS NOT NULL LIMIT 1").get();

export type FeedJob = Omit<JobRow, "description">;
const strip = (j: JobRow): FeedJob => { const { description: _d, ...rest } = j; void _d; return rest; };

export type ScopeBlip = { id: number; company: string; title: string; priority: "red" | "yellow" | "white" | null; ts: number; fit: number | null; applied: boolean };

/** Matching, still-open postings from the last 24 hours, for the radar scope. */
function scope(): ScopeBlip[] {
  return listFeed({ view: "matches", hours: 24, limit: 60 }).filter((j) => !j.baseline).map((j) => ({
    id: j.id, company: j.company, title: j.title, priority: j.priority, ts: postedTs(j), fit: j.fit_score, applied: j.status === "pipeline",
  }));
}

export function radarData(f: FeedFilters) {
  const alerts = getAlertSettings();
  const health = sourceHealth();
  const actions = health.radarMode === "actions";
  return {
    scope: scope(),
    jobs: listFeed(f).map(strip),
    facets: feedFacets(f),
    maxExperienceYears: getProfile().maxExperienceYears,
    applyNow: applyNowLane(alerts.applyNowHours, alerts.applyNowMinFit).map(strip),
    health,
    today: todayCounts(),
    speed: applySpeed(),
    events: recentEvents(5),
    setup: {
      // On the GitHub timer the bot token and Gemini key live on GitHub, not on this PC.
      telegram: actions ? !!getChatId() : telegramConfigured() && !!getChatId(),
      gemini: geminiConfigured() || (actions && hasFitScores()),
      actions,
      resume: !!getResume(),
      fitLeft: geminiConfigured() ? quotaLeft("fit") : null,
    },
    applyNowHours: alerts.applyNowHours,
    serverNow: Date.now(),
  };
}
export type RadarData = ReturnType<typeof radarData>;
