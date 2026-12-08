import { vi } from "vitest";
import { Flatlytics } from "../src/index.js";

export const API_KEY = "flk_test_super_secret_key_123";
export const ORG_ID = "11111111-1111-4111-8111-111111111111";
export const SITE_ID = "22222222-2222-4222-8222-222222222222";

export interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export type Responder = (call: Call, n: number) => Response | Promise<Response>;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export const apiError = (status: number, code: string, message: string, headers: Record<string, string> = {}): Response =>
  json({ error: { code, message } }, status, headers);

export const keyAnswer = (): Response =>
  json({
    key: { id: "k1", name: "Courier", prefix: "flk_test", createdAt: "2026-12-01T00:00:00Z" },
    org: { id: ORG_ID, name: "Courier", slug: "courier" },
  });

/** A mock fetch that records every call. `/v1/key` is answered unless the responder handles it first. */
export function mockFetch(responder: Responder): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const call: Call = { url, method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body };
    calls.push(call);
    if (url.pathname === "/v1/key") return keyAnswer();
    return responder(call, calls.filter((c) => c.url.pathname !== "/v1/key").length);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

export function clientWith(responder: Responder, extra: Partial<ConstructorParameters<typeof Flatlytics>[0]> = {}) {
  const { fetch, calls } = mockFetch(responder);
  const flat = new Flatlytics({ apiKey: API_KEY, fetch, retryDelayMs: 1, ...extra });
  return { flat, calls };
}

export const site = (over: Record<string, unknown> = {}) => ({
  id: SITE_ID,
  orgId: ORG_ID,
  name: "shop.example.com",
  domain: "shop.example.com",
  extraDomains: [],
  timezone: "UTC",
  publicKey: "fl_pub_abc123",
  secretPrefix: "fl_sec_ab",
  enforceDomain: false,
  interstitial: null,
  createdAt: "2026-12-01T00:00:00Z",
  ...over,
});
