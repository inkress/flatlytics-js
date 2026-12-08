import { describe, expect, it } from "vitest";
import { Flatlytics, FlatlyticsError, snippet } from "../src/index.js";
import { apiError, json } from "./helpers.js";

const SITE_KEY = "fl_pub_abc123";
const SECRET = "fl_sec_topsecretvalue";

/**
 * The ingest worker's own checks for POST /api/server, re-implemented from
 * apps/ingest-worker/src/router.ts (handleServerEvents, readEventBody, validEvents)
 * and packages/shared/src/events.ts (incomingEventSchema). Nothing is "signed":
 * the secret key is the bearer token and its fl_sec_ prefix is checked here.
 */
function workerAccepts(headers: Record<string, string>, bodyText: string): { status: number; accepted: number } {
  const token = /^Bearer\s+(.+)$/.exec(headers.authorization ?? "")?.[1];
  if (!token || !token.startsWith("fl_sec_")) return { status: 401, accepted: 0 };
  if (new TextEncoder().encode(bodyText).byteLength > 8192) return { status: 413, accepted: 0 };
  const parsed: unknown = JSON.parse(bodyText);
  const raw = Array.isArray(parsed) ? parsed : [parsed];
  if (raw.length > 25) return { status: 413, accepted: 0 };
  const allowed = new Set(["k", "i", "e", "u", "r", "w", "s", "p", "uid"]);
  let accepted = 0;
  for (const e of raw as Array<Record<string, unknown>>) {
    const keys = Object.keys(e);
    if (keys.some((k) => !allowed.has(k))) continue; // .strict()
    if (typeof e.k !== "string" || !e.k.startsWith("fl_pub_") || e.k.length > 64) continue;
    if (typeof e.i !== "string" || !/^[0-9a-f]{32}$/.test(e.i)) continue;
    if (typeof e.e !== "string" || e.e.length < 1 || e.e.length > 64) continue;
    if (typeof e.u !== "string" || e.u.length > 2048) continue;
    try {
      new URL(e.u);
    } catch {
      continue;
    }
    if (e.r !== undefined && (typeof e.r !== "string" || e.r.length > 2048)) continue;
    if (e.uid !== undefined && (typeof e.uid !== "string" || e.uid.length < 1 || e.uid.length > 255)) continue;
    if (e.p !== undefined) {
      const p = e.p as Record<string, unknown>;
      if (typeof p !== "object" || p === null || Array.isArray(p)) continue;
      if (!Object.values(p).every((v) => ["string", "number", "boolean"].includes(typeof v))) continue;
      if (JSON.stringify(p).length > 4096) continue;
    }
    accepted += 1;
  }
  return { status: 202, accepted };
}

function setup(retries?: number) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = [];
  const server = Flatlytics.server({
    siteKey: SITE_KEY,
    secretKey: SECRET,
    retryDelayMs: 1,
    ...(retries === undefined ? {} : { retries }),
    fetch: (async (url: string, init: RequestInit) => {
      const call = { url, method: init.method!, headers: init.headers as Record<string, string>, body: init.body as string };
      calls.push(call);
      const out = workerAccepts(call.headers, call.body);
      return out.status === 202 ? json({ accepted: out.accepted }, 202) : json({ error: "unauthorized" }, out.status);
    }) as typeof fetch,
  });
  return { server, calls };
}

describe("server events", () => {
  it("posts one event to /api/server with the secret as bearer, and the worker accepts it", async () => {
    const { server, calls } = setup();
    await server.track("order_placed", {
      url: "https://shop.example.com/checkout/done",
      props: { plan: "pro", total: 49, first: true },
      visitorId: "user_42",
      referrer: "https://google.com/",
    });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("https://in.flatlytics.com/api/server");
    expect(call.method).toBe("POST");
    expect(call.headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(call.headers["content-type"]).toBe("application/json");
    const [event] = JSON.parse(call.body) as Array<Record<string, unknown>>;
    expect(event).toMatchObject({
      k: SITE_KEY,
      e: "order_placed",
      u: "https://shop.example.com/checkout/done",
      p: { plan: "pro", total: 49, first: true },
      uid: "user_42",
      r: "https://google.com/",
    });
    expect(event!.i).toMatch(/^[0-9a-f]{32}$/);
    expect(call.body).not.toContain("fl_sec_");
  });

  it("minimal event has only k, i, e, u and gets a fresh id each time", async () => {
    const { server, calls } = setup();
    await server.track("signup", { url: "https://a.com/" });
    await server.track("signup", { url: "https://a.com/" });
    const [a, b] = calls.map((c) => (JSON.parse(c.body) as Array<Record<string, string>>)[0]!);
    expect(Object.keys(a!).sort()).toEqual(["e", "i", "k", "u"]);
    expect(a!.i).not.toBe(b!.i);
  });

  it("honours ingestUrl", async () => {
    const calls: string[] = [];
    const server = Flatlytics.server({
      siteKey: SITE_KEY,
      secretKey: SECRET,
      ingestUrl: "http://localhost:8787/",
      fetch: (async (url: string) => {
        calls.push(url);
        return json({ accepted: 1 }, 202);
      }) as typeof fetch,
    });
    await server.track("x", { url: "https://a.com/" });
    expect(calls).toEqual(["http://localhost:8787/api/server"]);
  });

  it.each([
    ["empty name", "", { url: "https://a.com" }],
    ["long name", "x".repeat(65), { url: "https://a.com" }],
    ["bad url", "x", { url: "/checkout" }],
    ["nested props", "x", { url: "https://a.com", props: { a: { b: 1 } as unknown as string } }],
    ["huge props", "x", { url: "https://a.com", props: { a: "y".repeat(5000) } }],
  ])("rejects %s before sending", async (_label, name, input) => {
    const { server, calls } = setup();
    await expect(server.track(name, input)).rejects.toMatchObject({ code: "validation_error", status: 0 });
    expect(calls).toHaveLength(0);
  });

  it("checks the key prefixes up front", () => {
    expect(() => Flatlytics.server({ siteKey: SECRET, secretKey: SECRET })).toThrow(FlatlyticsError);
    expect(() => Flatlytics.server({ siteKey: SITE_KEY, secretKey: SITE_KEY })).toThrow(FlatlyticsError);
  });

  it("raises event_rejected when the worker accepted nothing", async () => {
    const server = Flatlytics.server({ siteKey: SITE_KEY, secretKey: SECRET, fetch: (async () => json({ accepted: 0 }, 202)) as typeof fetch });
    await expect(server.track("x", { url: "https://a.com/" })).rejects.toMatchObject({ code: "event_rejected" });
  });

  it("maps the worker's string errors to code and message", async () => {
    const server = Flatlytics.server({ siteKey: SITE_KEY, secretKey: SECRET, fetch: (async () => json({ error: "body too large" }, 413)) as typeof fetch });
    await expect(server.track("x", { url: "https://a.com/" })).rejects.toMatchObject({ status: 413, code: "body_too_large", message: "body too large" });
  });

  it("retries a 429 once with the same event id, but not a 503", async () => {
    const bodies: string[] = [];
    let n = 0;
    const server = Flatlytics.server({
      siteKey: SITE_KEY,
      secretKey: SECRET,
      retryDelayMs: 1,
      fetch: (async (_u: string, init: RequestInit) => {
        bodies.push(init.body as string);
        n += 1;
        return n === 1 ? json({ error: "rate limited" }, 429) : json({ accepted: 1 }, 202);
      }) as typeof fetch,
    });
    await server.track("x", { url: "https://a.com/" });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);

    const calls: number[] = [];
    const down = Flatlytics.server({ siteKey: SITE_KEY, secretKey: SECRET, retryDelayMs: 1, fetch: (async () => (calls.push(1), apiError(503, "x", "y"))) as typeof fetch });
    await expect(down.track("x", { url: "https://a.com/" })).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(1);
  });

  it("never shows the secret key", async () => {
    const { server } = setup();
    expect(String(server)).not.toContain(SECRET);
    expect(JSON.stringify(server)).not.toContain(SECRET);
    const failing = Flatlytics.server({ siteKey: SITE_KEY, secretKey: SECRET, fetch: (async () => json({ error: `no ${SECRET}` }, 401)) as typeof fetch });
    const err = (await failing.track("x", { url: "https://a.com/" }).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(SECRET);
  });
});

describe("snippet", () => {
  it("renders the tag the app shows, from a key or a site", () => {
    const tag = '<script defer src="https://in.flatlytics.com/f.js" data-site="fl_pub_abc123"></script>';
    expect(Flatlytics.snippet(SITE_KEY)).toBe(tag);
    expect(snippet({ publicKey: SITE_KEY })).toBe(tag);
  });

  it("takes a custom ingest URL and localhost mode, and escapes attributes", () => {
    expect(Flatlytics.snippet(SITE_KEY, { ingestUrl: "https://t.example.com/", allowLocalhost: true })).toBe(
      '<script defer src="https://t.example.com/f.js" data-site="fl_pub_abc123" data-allow-localhost></script>',
    );
    expect(Flatlytics.snippet('fl_pub_"><x')).toContain('data-site="fl_pub_&quot;&gt;&lt;x"');
  });
});
