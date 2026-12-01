import { applyNowLane, applySpeed, listFeed, recentEvents, sourceHealth, todayCounts, type FeedFilters, type JobRow } from "./jobs";
import { getAlertSettings } from "./settings";
import { geminiConfigured, quotaLeft } from "./gemini";
import { telegramConfigured, getChatId } from "./telegram";
import { getResume } from "./resume";

export type FeedJob = Omit<JobRow, "description">;
const strip = (j: JobRow): FeedJob => { const { description: _d, ...rest } = j; void _d; return rest; };

export function radarData(f: FeedFilters) {
  const alerts = getAlertSettings();
  return {
    jobs: listFeed(f).map(strip),
    applyNow: applyNowLane(alerts.applyNowHours, alerts.applyNowMinFit).map(strip),
    health: sourceHealth(),
    today: todayCounts(),
    speed: applySpeed(),
    events: recentEvents(5),
    setup: {
      telegram: telegramConfigured() && !!getChatId(),
      gemini: geminiConfigured(),
      resume: !!getResume(),
      fitLeft: geminiConfigured() ? quotaLeft("fit") : null,
    },
    applyNowHours: alerts.applyNowHours,
    serverNow: Date.now(),
  };
}
export type RadarData = ReturnType<typeof radarData>;
