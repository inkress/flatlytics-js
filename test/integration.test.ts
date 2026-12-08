import { describe, expect, it } from "vitest";
import { Flatlytics } from "../src/index.js";

const apiUrl = process.env.FLATLYTICS_API_URL;
const apiKey = process.env.FLATLYTICS_API_KEY;

/** Runs against a real Flatlytics only when FLATLYTICS_API_URL and FLATLYTICS_API_KEY are set. */
describe.skipIf(!apiUrl || !apiKey)("integration", () => {
  it("create site -> list -> overview -> delete", async () => {
    const flat = new Flatlytics({ apiKey: apiKey!, baseUrl: apiUrl! });
    const domain = `sdk-test-${Date.now()}.example.com`;
    const created = await flat.sites.create({ domain });
    try {
      expect(created.secretKey).toMatch(/^fl_sec_/);
      expect(created.snippet).toContain(created.site.publicKey);
      expect((await flat.sites.list()).some((s) => s.id === created.site.id)).toBe(true);
      const overview = await flat.stats.overview(created.site.id, { period: "30d" });
      expect(overview.visitors.value).toBe(0);
      const series = await flat.stats.timeseries(created.site.id, { period: "7d" });
      expect(series.length).toBeGreaterThanOrEqual(7);
      expect(series.every((p) => p.value === 0)).toBe(true);
    } finally {
      await flat.sites.delete(created.site.id);
    }
    expect((await flat.sites.list()).some((s) => s.id === created.site.id)).toBe(false);
  });
});
