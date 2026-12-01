/**
 * Worker log. On GitHub Actions (QUIET_LOGS=1) the run log of a public repository can be read by anyone, so only
 * the one-line summary is printed there — never company names, job titles or anything about you.
 */
export function log(msg: string) {
  if (process.env.QUIET_LOGS === "1") return;
  const t = new Date().toLocaleTimeString("en-IN", { hour12: false, timeZone: "Asia/Kolkata" });
  console.log(`[${t}] ${msg}`);
}

/** Always printed, also in public logs: must contain counts only. */
export function summary(msg: string) {
  console.log(msg);
}
