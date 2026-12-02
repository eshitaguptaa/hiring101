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

export async function httpJson<T>(url: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs + 25_000); // room for one rate-limit wait
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers || {}) },
    });
    if (res.status === 429) {
      // Rate-limited: honour Retry-After (max 20 s) and try once more before giving up.
      const wait = Math.min(20, Math.max(2, Number(res.headers.get("retry-after")) || 6)) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      const again = await fetch(url, { ...init, signal: ctrl.signal, headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers || {}) } });
      if (!again.ok) throw new HttpError(again.status, `HTTP ${again.status} for ${url.slice(0, 120)}`);
      return (await again.json()) as T;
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
