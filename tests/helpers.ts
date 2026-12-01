import { vi } from "vitest";

export type Route = [RegExp, (url: string, init?: RequestInit) => { status?: number; body: unknown }];
export type Call = { url: string; method: string; body: unknown };

/** Replaces global fetch with a router; returns the list of calls made. */
export function mockFetch(routes: Route[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    let body: unknown = undefined;
    try { body = init?.body ? JSON.parse(String(init.body)) : undefined; } catch { body = init?.body; }
    calls.push({ url, method: init?.method || "GET", body });
    const route = routes.find(([re]) => re.test(url));
    if (!route) return new Response("not mocked", { status: 404 });
    const r = route[1](url, init);
    const status = r.status ?? 200;
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

export const tg = (result: unknown = { message_id: 42 }) => ({ body: { ok: true, result } });
