/** Client-safe pipeline constants (no database imports). */
export const STAGES = [
  { key: "saved", label: "Saved" },
  { key: "applied", label: "Applied" },
  { key: "oa", label: "Online Assessment" },
  { key: "technical", label: "Technical" },
  { key: "hr", label: "HR" },
  { key: "offer", label: "Offer" },
  { key: "rejected", label: "Rejected" },
  { key: "ghosted", label: "Ghosted" },
] as const;
export type StageKey = (typeof STAGES)[number]["key"];
export const CHANNELS = ["direct", "referral", "cold"] as const;

export type Application = {
  id: number; job_id: number | null; company: string; role: string; url: string | null; stage: StageKey; channel: string;
  posted_at: number | null; applied_at: number | null; stage_updated_at: number; next_step: string | null; next_date: string | null;
  notes: string | null; created_at: number;
  /** set when the linked job posting has since been taken down */
  job_closed_at?: number | null;
};

