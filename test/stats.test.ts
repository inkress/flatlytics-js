import { describe, expect, it } from "vitest";
import { fillBuckets } from "../src/resources/stats.js";
import { clientWith, json, SITE_ID } from "./helpers.js";

const META = { from: "2026-11-08T00:00:00Z", to: "2026-12-08T00:00:00Z" };
const ok = (data: unknown[]) => ({ ok: true, result: { data, meta: META } });

describe("stats.overview", () => {
  it("asks for four metrics with the previous period in one batch", async () => {
    const { flat, calls } = clientWith(() =>
      json({
        results: [
          ok([{ key: null, value: 120, compareValue: 100 }]),
          ok([{ key: null, value: 300, compareValue: 0 }]),
          ok([{ key: null, value: 0.42, compareValue: 0.4 }]),
          ok([{ key: null, value: 75 }]),
        ],
      }),
    );
    const o = await flat.stats.overview(SITE_ID, { period: "30d" });
    const call = calls.at(-1)!;
    expect(call.url.pathname).toBe(`/v1/sites/${SITE_ID}/stats/batch`);
    expect(call.method).toBe("POST");
    expect(call.body).toEqual({
      queries: ["visitors", "pageviews", "bounce_rate", "avg_session_duration"].map((metric) => ({
        metric,
        range: { preset: "30d" },
        compare: "previous_period",
      })),
    });
    expect(o.visitors).toEqual({ value: 120, previous: 100, change: 20, changeRatio: 0.2 });
    expect(o.pageviews.changeRatio).toBeNull();
    expect(o.bounceRate.value).toBe(0.42);
    expect(o.bounceRate.change).toBeCloseTo(0.02);
    expect(o.visitDuration).toEqual({ value: 75, previous: null, change: null, changeRatio: null });
    expect(o.range).toEqual({ from: META.from, to: META.to });
  });

  it("reads an empty result as 0", async () => {
    const { flat } = clientWith(() => json({ results: [ok([]), ok([]), ok([]), ok([])] }));
    expect((await flat.stats.overview(SITE_ID, { period: "7d" })).visitors.value).toBe(0);
  });

  it("throws the slot's error when one query fails", async () => {
    const bad = { ok: false, error: { code: "range_too_fine", message: "too fine", status: 400 } };
    const { flat } = clientWith(() => json({ results: [ok([]), bad, ok([]), ok([])] }));
    await expect(flat.stats.overview(SITE_ID, { period: "30d" })).rejects.toMatchObject({ status: 400, code: "range_too_fine" });
  });

  it("takes an explicit window", async () => {
    const { flat, calls } = clientWith(() => json({ results: [ok([]), ok([]), ok([]), ok([])] }));
    await flat.stats.overview(SITE_ID, { period: { from: new Date("2026-11-01T00:00:00Z"), to: "2026-11-30T00:00:00Z" } });
    expect((calls.at(-1)!.body as { queries: Array<{ range: unknown }> }).queries[0]!.range).toEqual({
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-11-30T00:00:00Z",
    });
  });
});

describe("stats.timeseries", () => {
  it("queries visitors by day and returns points", async () => {
    const { flat, calls } = clientWith(() =>
      json({ data: [{ key: "2026-12-01T00:00:00.000Z", value: 3 }, { key: "2026-12-02T00:00:00.000Z", value: 4, partial: true }], meta: META }),
    );
    const points = await flat.stats.timeseries(SITE_ID, { period: "7d" });
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/sites/${SITE_ID}/stats/query`);
    expect(calls.at(-1)!.body).toEqual({ metric: "visitors", dimension: "time", granularity: "day", range: { preset: "7d" } });
    expect(points).toEqual([
      { at: "2026-12-01T00:00:00.000Z", value: 3 },
      { at: "2026-12-02T00:00:00.000Z", value: 4, partial: true },
    ]);
  });

  it("uses hours for today and honours metric and granularity", async () => {
    const { flat, calls } = clientWith(() => json({ data: [], meta: META }));
    await flat.stats.timeseries(SITE_ID, { period: "today" });
    expect((calls.at(-1)!.body as { granularity: string }).granularity).toBe("hour");
    await flat.stats.timeseries(SITE_ID, { period: "90d", metric: "pageviews", granularity: "week" });
    expect(calls.at(-1)!.body).toMatchObject({ metric: "pageviews", granularity: "week" });
  });

  it("fills empty days with 0", async () => {
    const { flat } = clientWith(() =>
      json({ data: [{ key: "2026-12-01T00:00:00.000Z", value: 3 }, { key: "2026-12-04T00:00:00.000Z", value: 1 }], meta: META }),
    );
    const points = await flat.stats.timeseries(SITE_ID, { period: "7d" });
    expect(points.map((p) => [p.at.slice(0, 10), p.value])).toEqual([
      ["2026-12-01", 3],
      ["2026-12-02", 0],
      ["2026-12-03", 0],
      ["2026-12-04", 1],
    ]);
  });
});

describe("fillBuckets", () => {
  it("fills hours, leaves weeks and DST-odd gaps alone", () => {
    const h = fillBuckets(
      [{ at: "2026-12-01T00:00:00.000Z", value: 1 }, { at: "2026-12-01T03:00:00.000Z", value: 2 }],
      "hour",
    );
    expect(h.map((p) => p.value)).toEqual([1, 0, 0, 2]);
    const w = [{ at: "2026-11-02T00:00:00.000Z", value: 1 }, { at: "2026-11-23T00:00:00.000Z", value: 2 }];
    expect(fillBuckets(w, "week")).toEqual(w);
    const dst = [{ at: "2026-03-07T05:00:00.000Z", value: 1 }, { at: "2026-03-09T04:00:00.000Z", value: 2 }];
    expect(fillBuckets(dst, "day")).toEqual(dst);
  });
});

describe("stats.breakdown", () => {
  it("maps friendly names and defaults to the top 10 by visitors", async () => {
    const { flat, calls } = clientWith(() =>
      json({ data: [{ key: "google.com", value: 9 }, { key: null, value: 4 }], meta: META }),
    );
    const rows = await flat.stats.breakdown(SITE_ID, { period: "30d", by: "source" });
    expect(calls.at(-1)!.body).toEqual({ metric: "visitors", dimension: "referrer_domain", range: { preset: "30d" }, limit: 10 });
    expect(rows).toEqual([{ key: "google.com", value: 9 }, { key: null, value: 4 }]);
  });

  it("passes raw dimensions and props through", async () => {
    const { flat, calls } = clientWith(() => json({ data: [], meta: META }));
    await flat.stats.breakdown(SITE_ID, { period: "7d", by: "country", limit: 3 });
    expect(calls.at(-1)!.body).toMatchObject({ dimension: "country", limit: 3 });
    await flat.stats.breakdown(SITE_ID, { period: "7d", by: "prop:plan", metric: "events" });
    expect(calls.at(-1)!.body).toMatchObject({ dimension: "prop:plan", metric: "events" });
  });
});

describe("stats.query and batch", () => {
  it("query posts the spec untouched", async () => {
    const spec = { metric: "events", eventName: "order_placed", range: { preset: "30d" }, compare: "previous_year" } as const;
    const { flat, calls } = clientWith(() => json({ data: [{ key: null, value: 2 }], meta: META }));
    expect((await flat.stats.query(SITE_ID, spec)).data[0]!.value).toBe(2);
    expect(calls.at(-1)!.body).toEqual(spec);
  });

  it("batch wraps specs in queries and returns each slot", async () => {
    const bad = { ok: false, error: { code: "validation_error", message: "no", status: 400 } };
    const { flat, calls } = clientWith(() => json({ results: [ok([]), bad] }));
    const out = await flat.stats.batch(SITE_ID, [{ metric: "visitors", range: { preset: "7d" } }, { metric: "events", range: { preset: "7d" } }]);
    expect((calls.at(-1)!.body as { queries: unknown[] }).queries).toHaveLength(2);
    expect(out[1]).toEqual(bad);
  });
});

describe("realtime, goals, events", () => {
  it("realtime passes the page filter", async () => {
    const { flat, calls } = clientWith(() => json({ unavailable: true }));
    expect(await flat.realtime(SITE_ID, { pathContains: "/pricing" })).toEqual({ unavailable: true });
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/sites/${SITE_ID}/realtime`);
    expect(calls.at(-1)!.url.searchParams.get("pathContains")).toBe("/pricing");
    await flat.realtime(SITE_ID);
    expect([...calls.at(-1)!.url.searchParams.keys()]).toEqual([]);
  });

  it("goals list/create/update/delete", async () => {
    const goal = { id: "g1", siteId: SITE_ID, name: "Orders", kind: "event", pattern: "order_placed", createdAt: "x" };
    const { flat, calls } = clientWith((c) => (c.url.pathname.endsWith("/goals") && c.method === "GET" ? json({ goals: [goal] }) : c.method === "DELETE" ? json({ ok: true }) : json({ goal }, c.method === "POST" ? 201 : 200)));
    expect(await flat.goals.list(SITE_ID)).toEqual([goal]);
    expect(await flat.goals.create(SITE_ID, { name: "Orders", kind: "event", pattern: "order_placed" })).toEqual(goal);
    expect(calls.at(-1)!.method).toBe("POST");
    await flat.goals.update(SITE_ID, "g1", { name: "Sales" });
    expect(calls.at(-1)!.method).toBe("PATCH");
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/sites/${SITE_ID}/goals/g1`);
    expect(calls.at(-1)!.body).toEqual({ name: "Sales" });
    await expect(flat.goals.delete(SITE_ID, "g1")).resolves.toBeUndefined();
    expect(calls.at(-1)!.method).toBe("DELETE");
  });

  it("events.list encodes the query", async () => {
    const { flat, calls } = clientWith(() => json({ rows: [], nextCursor: null, hasMore: false }));
    await flat.events.list(SITE_ID, { limit: 5, q: "order", from: new Date("2026-12-01T00:00:00Z"), filters: [{ field: "country", op: "eq", value: "JM" }] });
    const q = calls.at(-1)!.url.searchParams;
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/sites/${SITE_ID}/events`);
    expect(q.get("limit")).toBe("5");
    expect(q.get("from")).toBe("2026-12-01T00:00:00.000Z");
    expect(JSON.parse(q.get("filters")!)).toEqual([{ field: "country", op: "eq", value: "JM" }]);
  });
});
