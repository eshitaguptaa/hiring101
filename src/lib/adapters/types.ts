export type CompanyRef = {
  id: number;
  name: string;
  ats: string;
  slug: string;
  config: Record<string, unknown>;
};

export type RawJob = {
  extId: string;
  title: string;
  locations: string[];
  url: string;
  applyUrl?: string;
  team?: string;
  description?: string;      // plain text (may be empty when the list API has none)
  postedAt: number | null;   // epoch ms
  needsDetail?: boolean;     // description must be fetched with fetchDetail()
};

export type FetchResult = {
  jobs: RawJob[];
  /** true when the list is the company's full set of open jobs, so missing ones can be marked closed */
  complete: boolean;
};

export interface Adapter {
  /** host key used for per-host politeness limits */
  host(c: CompanyRef): string;
  list(c: CompanyRef): Promise<FetchResult>;
  fetchDetail?(c: CompanyRef, job: RawJob): Promise<Partial<RawJob>>;
  /**
   * For boards whose list is only a window of the newest jobs: asks the board whether one posting is still open.
   * true = open, false = definitely closed, null/throw = couldn't tell (never closes anything).
   */
  isOpen?(c: CompanyRef, extId: string): Promise<boolean | null>;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const UA = "Hiring101-JobRadar/1.0 (personal job alerts; low frequency)";

/**
 * Rate-limit "doors". Workday throttles by caller address across ALL of *.myworkdayjobs.com, not per company, so every
 * Workday request (board lists, job details, liveness checks, backfill) shares one door: requests through it are spaced
 * out, and once Workday answers 429 the whole door cools down instead of every caller retrying into the block.
 */
export function doorOf(url: string): string {
  try {
    const h = new URL(url).hostname;
    return h.endsWith(".myworkdayjobs.com") ? "workday" : h;
  } catch {
    return url;
  }
}
const gapMs = (door: string) => (door === "workday" ? Number(process.env.WORKDAY_GAP_MS ?? (process.env.VITEST ? 0 : 1500)) : 0);
const cooldownMs = (door: string, retryAfterSec: number) =>
  Math.max(retryAfterSec * 1000, door === "workday" ? Number(process.env.WORKDAY_COOLDOWN_SEC ?? 600) * 1000 : 120_000);
const nextSlot = new Map<string, number>();
const coolUntil = new Map<string, number>();

/** Seconds until a door may be used again (0 = open). */
export function doorCooldownLeft(door: string, now = Date.now()): number {
  return Math.max(0, Math.ceil(((coolUntil.get(door) || 0) - now) / 1000));
}
/** Test helper: forget all pacing and cooldown state. */
export function resetHttpDoors() {
  nextSlot.clear();
  coolUntil.clear();
}
async function waitTurn(door: string) {
  const gap = gapMs(door);
  if (!gap) return;
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(door) || 0);
  nextSlot.set(door, at + gap);
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}
function coolDown(door: string, res: Response) {
  const ra = Number(res.headers.get("retry-after")) || 0;
  coolUntil.set(door, Math.max(coolUntil.get(door) || 0, Date.now() + cooldownMs(door, ra)));
}

export async function httpJson<T>(url: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const door = doorOf(url);
  const left = doorCooldownLeft(door);
  if (left > 0) throw new HttpError(429, `HTTP 429 (rate-limited, ${door} cooling down ${left}s) for ${url.slice(0, 100)}`);
  await waitTurn(door);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs + 25_000); // room for one rate-limit wait
  try {
    const go = () => fetch(url, { ...init, signal: ctrl.signal, headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers || {}) } });
    let res = await go();
    if (res.status === 429 && door !== "workday") {
      // Rate-limited: honour Retry-After (max 20 s) and try once more before giving up.
      const wait = Math.min(20, Math.max(2, Number(res.headers.get("retry-after")) || 6)) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      res = await go();
    }
    if (res.status === 429) {
      // Workday: never retry into a block — that only extends it. Pause the whole door and let the next run try.
      coolDown(door, res);
      throw new HttpError(429, `HTTP 429 for ${url.slice(0, 120)}`);
    }
    if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} for ${url.slice(0, 120)}`);
    return (await res.json()) as T;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new HttpError(0, `Timeout after ${timeoutMs}ms`);
    if (e instanceof HttpError) throw e;
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    throw new HttpError(0, `Network error${cause?.code ? ` (${cause.code})` : ""}: ${cause?.message || (e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

export function toMs(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
