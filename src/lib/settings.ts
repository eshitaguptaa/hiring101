import { getDb, parseJson } from "./db";

export type Profile = {
  batchYear: number;
  aboutMe: string;              // one-paragraph summary sent to the fit scorer
  referralIntro: string;        // one sentence about you used in "Copy referral ask"
  cgpa: number | null;          // out of 10
  percentage: number | null;    // aggregate %, if you know it
  hasActiveBacklogs: boolean;
  maxExperienceYears: number;   // postings asking for up to this many years still count as eligible
  acceptBond: boolean;
  includeInternships: boolean;
  cities: string[];             // preferred cities (empty = any city in India)
  acceptRemote: boolean;
  roleKeywords: string[];       // titles that count as "your" roles
  excludeKeywords: string[];    // titles to always ignore
};

export type AlertSettings = {
  redMinFit: number;            // dream-company/new-grad alerts need at least this fit once scored
  yellowMinFit: number;
  applyNowHours: number;        // "Apply Now" lane window
  applyNowMinFit: number;
};

export const DEFAULT_PROFILE: Profile = {
  batchYear: 2027,
  aboutMe: "", // fill in under Settings → About you (kept in your private, encrypted data — never in the code)
  referralIntro: "I'm a 2027 B.Tech CSE graduate and I think I'm a strong fit",
  cgpa: null,
  percentage: null,
  hasActiveBacklogs: false,
  maxExperienceYears: 1,
  acceptBond: true,
  includeInternships: false,
  cities: [],
  acceptRemote: true,
  roleKeywords: [
    "software engineer", "software developer", "software development engineer", "sde", "swe",
    "developer", "programmer", "backend", "back end", "back-end", "frontend", "front end", "front-end",
    "full stack", "fullstack", "full-stack", "web developer", "mobile", "android", "ios",
    "application developer", "application engineer", "member of technical staff", "mts",
    "graduate engineer", "graduate trainee", "engineer trainee", "trainee engineer", "associate engineer",
    "associate software", "technology analyst", "programmer analyst", "systems engineer",
    "data engineer", "machine learning", "ml engineer", "ai engineer", "applied ai", "genai",
    "devops", "site reliability", "sre", "cloud engineer", "platform engineer", "infrastructure engineer",
    "sdet", "qa engineer", "test engineer", "automation engineer", "quality engineer",
    "security engineer", "cybersecurity", "product engineer", "solutions engineer", "forward deployed",
    "new grad", "university graduate", "campus", "early career", "entry level", "fresher",
  ],
  excludeKeywords: [
    "senior", "sr.", "sr ", "staff", "principal", "lead", "manager", "director", "head of", "architect",
    "vice president", "vp ", "chief", "distinguished", "fellow", "expert",
    "sales", "marketing", "recruiter", "talent acquisition", "account executive", "account manager",
    "legal", "counsel", "finance", "accountant", "payroll", "hr ", "human resources", "business development",
  ],
};

export const DEFAULT_ALERTS: AlertSettings = {
  redMinFit: 70,
  yellowMinFit: 55,
  applyNowHours: 2,
  applyNowMinFit: 60,
};

export function getSetting<T>(key: string, fallback: T): T {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? parseJson<T>(row.value, fallback) : fallback;
}

export function setSetting(key: string, value: unknown) {
  getDb()
    .prepare("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, JSON.stringify(value));
}

export function getProfile(): Profile {
  return { ...DEFAULT_PROFILE, ...getSetting<Partial<Profile>>("profile", {}) };
}

export function getAlertSettings(): AlertSettings {
  return { ...DEFAULT_ALERTS, ...getSetting<Partial<AlertSettings>>("alerts", {}) };
}
