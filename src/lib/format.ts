/** Trust the board's posted time when it's close to when we saw it; otherwise our detection time is more accurate. */
export function postedTs(j: { posted_at: number | null; detected_at: number; baseline: number }): number {
  if (j.posted_at && (j.baseline || Math.abs(j.posted_at - j.detected_at) < 6 * 3600_000)) return Math.min(j.posted_at, j.detected_at);
  return j.detected_at;
}
