import { describe, expect, it } from "vitest";
import { Flatlytics, FlatlyticsError } from "../src/index.js";

const apiUrl = process.env.FLATLYTICS_API_URL;
const apiKey = process.env.FLATLYTICS_API_KEY;

async function errorOf(promise: Promise<unknown>): Promise<FlatlyticsError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FlatlyticsError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

/**
 * Runs against a real Flatlytics only when FLATLYTICS_API_URL and FLATLYTICS_API_KEY are set.
 * Every key-allowed endpoint the SDK wraps is called once. The site it creates is deleted at the end.
 */
describe.skipIf(!apiUrl || !apiKey)("integration", { timeout: 60_000 }, () => {
  it("covers every key-allowed endpoint", async () => {
    const flat = new Flatlytics({ apiKey: apiKey!, baseUrl: apiUrl! });
    const who = await flat.whoami();
    expect(who.org.id).toBeTruthy();

    const domain = `sdk-test-${Date.now()}.example.com`;
    const created = await flat.sites.create({ domain });
    const siteId = created.site.id;
    try {
      expect(created.site.name).toBe(domain);
      expect(created.secretKey).toMatch(/^fl_sec_/);
      expect(created.snippet).toContain(created.site.publicKey);

      expect((await flat.sites.list()).some((s) => s.id === siteId)).toBe(true);
      expect((await flat.sites.get(siteId)).id).toBe(siteId);
      expect((await flat.sites.update(siteId, { name: "Renamed" })).name).toBe("Renamed");
      expect((await flat.sites.rotateSecret(siteId)).secretKey).toMatch(/^fl_sec_/);
      expect(await flat.sites.installStatus(siteId)).toBeTruthy();
      expect((await flat.sites.summary([siteId])).length).toBe(1);

      const overview = await flat.stats.overview(siteId, { period: "30d" });
      expect(overview.visitors.value).toBe(0);
      const series = await flat.stats.timeseries(siteId, { period: "7d" });
      expect(series.length).toBeGreaterThanOrEqual(7);
      expect(series.every((p) => p.value === 0)).toBe(true);
      expect(await flat.stats.breakdown(siteId, { period: "30d", by: "source" })).toEqual([]);
      expect(await flat.realtime(siteId)).toBeTruthy();
      expect(await flat.events.list(siteId)).toBeTruthy();

      const goal = await flat.goals.create(siteId, { name: "Signup", kind: "event", pattern: "signup" });
      expect((await flat.goals.list(siteId)).map((g) => g.id)).toContain(goal.id);
      expect((await flat.goals.update(siteId, goal.id, { name: "Sign up" })).name).toBe("Sign up");
      await flat.goals.delete(siteId, goal.id);

      const missing = await errorOf(flat.sites.get("00000000-0000-4000-8000-000000000000"));
      expect(missing.status).toBe(404);
    } finally {
      await flat.sites.delete(siteId);
    }
    expect((await flat.sites.list()).some((s) => s.id === siteId)).toBe(false);
  });

  it("rejects a revoked or made-up key with 401", async () => {
    const flat = new Flatlytics({ apiKey: "flk_not_a_real_key_000000000000000000", baseUrl: apiUrl! });
    const error = await errorOf(flat.sites.list());
    expect(error.status).toBe(401);
    expect(error.message).not.toContain("flk_not_a_real_key");
  });
});
