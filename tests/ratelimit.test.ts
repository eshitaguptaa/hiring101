/** Workday throttles by caller address across every *.myworkdayjobs.com tenant: one 429 must pause all of Workday. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADAPTERS } from "../src/lib/adapters";
import { doorCooldownLeft, doorOf, resetHttpDoors } from "../src/lib/adapters/types";
import { mockFetch } from "./helpers";

const wd = (tenant: string) => ({ id: 1, name: tenant, ats: "workday", slug: tenant, config: { host: `${tenant}.wd5.myworkdayjobs.com`, tenant, site: "Ext", pages: 1 } });

afterEach(() => { resetHttpDoors(); vi.unstubAllGlobals(); });

describe("rate-limit doors", () => {
  it("groups every Workday tenant behind one door", () => {
    expect(doorOf("https://nvidia.wd5.myworkdayjobs.com/wday/cxs/x")).toBe("workday");
    expect(doorOf("https://intel.wd1.myworkdayjobs.com/wday/cxs/y")).toBe("workday");
    expect(doorOf("https://boards-api.greenhouse.io/v1/boards/a")).toBe("boards-api.greenhouse.io");
  });

  it("a Workday 429 is not retried and pauses all Workday tenants without touching the network", async () => {
    const calls = mockFetch([[/myworkdayjobs/, () => ({ status: 429, body: {} })]]);
    await expect(ADAPTERS.workday.list(wd("nvidia"))).rejects.toThrow(/429/);
    expect(calls.length).toBe(1); // no retry into the block
    expect(doorCooldownLeft("workday")).toBeGreaterThan(0);
    await expect(ADAPTERS.workday.list(wd("intel"))).rejects.toThrow(/cooling down/);
    await expect(ADAPTERS.workday.isOpen!(wd("intel"), "/job/x")).resolves.toBeNull(); // liveness: "can't tell", never closes
    expect(calls.length).toBe(1);
  });

  it("other boards stay reachable while Workday cools down", async () => {
    mockFetch([[/myworkdayjobs/, () => ({ status: 429, body: {} })], [/greenhouse/, () => ({ body: { jobs: [] } })]]);
    await expect(ADAPTERS.workday.list(wd("nvidia"))).rejects.toThrow(/429/);
    await expect(ADAPTERS.greenhouse.list({ id: 2, name: "g", ats: "greenhouse", slug: "g", config: {} })).resolves.toBeTruthy();
  });

  it("spaces out Workday requests", async () => {
    vi.stubEnv("WORKDAY_GAP_MS", "120");
    const times: number[] = [];
    mockFetch([[/myworkdayjobs/, () => { times.push(Date.now()); return { body: { jobPostings: [] } }; }]]);
    await Promise.all([ADAPTERS.workday.list(wd("a")), ADAPTERS.workday.list(wd("b")), ADAPTERS.workday.list(wd("c"))]);
    vi.unstubAllEnvs();
    expect(times.length).toBe(3);
    expect(times[2] - times[0]).toBeGreaterThanOrEqual(220);
  });
});


describe("workday request budget", () => {
  it("Workday boards get a slower cadence floor; other boards keep theirs", async () => {
    const { cadenceMs } = await import("../src/lib/radar");
    const base = { is_contact: 0, tier: "normal", last_fresher_post_at: null };
    expect(cadenceMs({ ...base, ats: "workday" })).toBe(1800_000);
    expect(cadenceMs({ ...base, is_contact: 1, ats: "workday" })).toBe(900_000);
    expect(cadenceMs({ ...base, ats: "greenhouse" })).toBe(300_000);
    expect(cadenceMs({ ...base, is_contact: 1, ats: "greenhouse" })).toBe(60_000);
  });
});
