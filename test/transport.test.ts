import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { Flatlytics, FlatlyticsError } from "../src/index.js";
import { API_KEY, apiError, clientWith, json, ORG_ID, SITE_ID, site } from "./helpers.js";

describe("errors", () => {
  it.each([
    [401, "unauthorized", "bad or revoked key"],
    [403, "api_key_not_allowed", "keys cannot do that"],
    [404, "not_found", "not found"],
  ])("maps %s %s to FlatlyticsError", async (status, code, message) => {
    const { flat, calls } = clientWith(() => apiError(status, code, message));
    const err = await flat.sites.get(SITE_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FlatlyticsError);
    expect(err).toMatchObject({ status, code, message, name: "FlatlyticsError" });
    expect(calls.filter((c) => c.url.pathname !== "/v1/key")).toHaveLength(1); // 4xx never retried
  });

  it("falls back to http_error for a non-JSON body", async () => {
    const { flat } = clientWith(() => new Response("<html>bad gateway</html>", { status: 500 }));
    await expect(flat.sites.get(SITE_ID)).rejects.toMatchObject({ status: 500, code: "http_error" });
  });

  it("never carries the key in an error or in inspect/toString/JSON", async () => {
    const { flat } = clientWith(() => apiError(401, "unauthorized", `bad key ${API_KEY}`), { retries: 0 });
    const err = (await flat.sites.get(SITE_ID).catch((e: unknown) => e)) as FlatlyticsError;
    expect(err.message).not.toContain(API_KEY);
    expect(JSON.stringify(err)).not.toContain(API_KEY);
    for (const shown of [inspect(flat, { depth: 6 }), String(flat), JSON.stringify(flat), inspect(flat.sites, { depth: 6 })]) {
      expect(shown).not.toContain(API_KEY);
    }
    expect(inspect(flat)).toBe("Flatlytics(https://api.flatlytics.com)");
  });

  it("scrubs the key from a network error message", async () => {
    const flat = new Flatlytics({
      apiKey: API_KEY,
      retries: 0,
      fetch: (async () => {
        throw new Error(`socket hang up for ${API_KEY}`);
      }) as typeof fetch,
    });
    const err = (await flat.sites.list().catch((e: unknown) => e)) as FlatlyticsError;
    expect(err).toMatchObject({ status: 0, code: "network_error" });
    expect(err.message).not.toContain(API_KEY);
  });
});

describe("retries", () => {
  it("retries 429 and 503 on a read, then succeeds", async () => {
    const { flat, calls } = clientWith((_, n) => (n === 1 ? apiError(429, "too_many_queries", "slow down") : n === 2 ? apiError(503, "x", "y") : json({ site: site(), role: "admin", firstEventAt: null })));
    expect((await flat.sites.get(SITE_ID)).id).toBe(SITE_ID);
    expect(calls.filter((c) => c.url.pathname !== "/v1/key")).toHaveLength(3);
  });

  it("gives up after 2 retries and throws the last error", async () => {
    const { flat, calls } = clientWith(() => apiError(429, "too_many_queries", "slow down"));
    await expect(flat.stats.query(SITE_ID, { metric: "visitors", range: { preset: "7d" } })).rejects.toMatchObject({ status: 429, code: "too_many_queries" });
    expect(calls.filter((c) => c.url.pathname !== "/v1/key")).toHaveLength(3);
  });

  it("retries stats queries (read-only POST) on 502", async () => {
    const { flat, calls } = clientWith((_, n) => (n === 1 ? apiError(502, "bad_gateway", "no") : json({ data: [], meta: { from: "a", to: "b" } })));
    await flat.stats.query(SITE_ID, { metric: "visitors", range: { preset: "7d" } });
    expect(calls.filter((c) => c.url.pathname !== "/v1/key")).toHaveLength(2);
  });

  it("does not retry 5xx on a create or a rotate, but does retry their 429", async () => {
    const a = clientWith(() => apiError(503, "unavailable", "no"));
    await expect(a.flat.sites.create({ domain: "a.com" })).rejects.toMatchObject({ status: 503 });
    expect(a.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    const b = clientWith(() => apiError(502, "bad", "no"));
    await expect(b.flat.sites.rotateSecret(SITE_ID)).rejects.toMatchObject({ status: 502 });
    expect(b.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    const c = clientWith((_, n) => (n === 1 ? apiError(429, "rate", "no") : json({ site: site(), secretKey: "fl_sec_x" }, 201)));
    await c.flat.sites.create({ domain: "a.com" });
    expect(c.calls.filter((x) => x.method === "POST")).toHaveLength(2);
  });

  it("respects Retry-After (seconds)", async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const stamps: number[] = [];
      const flat = new Flatlytics({
        apiKey: API_KEY,
        retryDelayMs: 1,
        fetch: (async (input: string) => {
          if (new URL(input).pathname === "/v1/key") return json({ key: {}, org: { id: ORG_ID } });
          stamps.push(Date.now());
          n += 1;
          return n === 1 ? apiError(429, "too_many_queries", "wait", { "retry-after": "2" }) : json({ sites: [] });
        }) as typeof fetch,
      });
      const pending = flat.sites.list();
      await vi.advanceTimersByTimeAsync(1999);
      expect(stamps).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(stamps).toHaveLength(2);
      expect(stamps[1]! - stamps[0]!).toBe(2000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("backs off 250 ms then 500 ms without Retry-After", async () => {
    vi.useFakeTimers();
    try {
      const stamps: number[] = [];
      const flat = new Flatlytics({
        apiKey: API_KEY,
        fetch: (async (input: string) => {
          if (new URL(input).pathname === "/v1/key") return json({ key: {}, org: { id: ORG_ID } });
          stamps.push(Date.now());
          return stamps.length < 3 ? apiError(503, "x", "y") : json({ sites: [] });
        }) as typeof fetch,
      });
      const pending = flat.sites.list();
      await vi.advanceTimersByTimeAsync(750);
      await pending;
      expect(stamps.map((t, i) => (i ? t - stamps[i - 1]! : 0))).toEqual([0, 250, 500]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a network failure on a read", async () => {
    let n = 0;
    const flat = new Flatlytics({
      apiKey: API_KEY,
      retryDelayMs: 1,
      fetch: (async (input: string) => {
        if (new URL(input).pathname === "/v1/key") return json({ key: {}, org: { id: ORG_ID } });
        n += 1;
        if (n === 1) throw new TypeError("fetch failed");
        return json({ sites: [] });
      }) as typeof fetch,
    });
    await expect(flat.sites.list()).resolves.toEqual([]);
    expect(n).toBe(2);
  });
});

describe("timeout", () => {
  it("aborts a request that does not answer and says so", async () => {
    const flat = new Flatlytics({
      apiKey: API_KEY,
      timeoutMs: 20,
      fetch: ((_: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })) as typeof fetch,
    });
    const err = (await flat.sites.get(SITE_ID).catch((e: unknown) => e)) as FlatlyticsError;
    expect(err).toBeInstanceOf(FlatlyticsError);
    expect(err).toMatchObject({ status: 0, code: "timeout" });
  });
});
