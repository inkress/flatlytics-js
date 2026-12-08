import { describe, expect, it } from "vitest";
import { Flatlytics, FlatlyticsError } from "../src/index.js";
import { API_KEY, apiError, clientWith, json, ORG_ID, SITE_ID, site } from "./helpers.js";

describe("api key and org lookup", () => {
  it("sends the bearer key and looks the org up once", async () => {
    const { flat, calls } = clientWith(() => json({ sites: [site()] }));
    await flat.sites.list();
    await flat.sites.list();
    expect(calls.filter((c) => c.url.pathname === "/v1/key")).toHaveLength(1);
    const list = calls.filter((c) => c.url.pathname === `/v1/orgs/${ORG_ID}/sites`);
    expect(list).toHaveLength(2);
    expect(list[0]!.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(calls[0]!.url.origin).toBe("https://api.flatlytics.com");
  });

  it("looks the org up once even for parallel calls", async () => {
    const { flat, calls } = clientWith(() => json({ sites: [] }));
    await Promise.all([flat.sites.list(), flat.sites.list(), flat.sites.list()]);
    expect(calls.filter((c) => c.url.pathname === "/v1/key")).toHaveLength(1);
  });

  it("forgets a failed lookup and tries again", async () => {
    let n = 0;
    const calls: string[] = [];
    const flat = new Flatlytics({
      apiKey: API_KEY,
      retries: 0,
      fetch: (async (input: string) => {
        const url = new URL(input);
        calls.push(url.pathname);
        if (url.pathname === "/v1/key") {
          n += 1;
          return n === 1
            ? apiError(401, "unauthorized", "bad key")
            : json({ key: { id: "k", name: "n", prefix: "p", createdAt: "x" }, org: { id: ORG_ID, name: "o", slug: "o" } });
        }
        return json({ sites: [] });
      }) as typeof fetch,
    });
    await expect(flat.sites.list()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    await expect(flat.sites.list()).resolves.toEqual([]);
    expect(n).toBe(2);
  });

  it("refuses an empty key", () => {
    expect(() => new Flatlytics({ apiKey: "" })).toThrow(FlatlyticsError);
  });

  it("whoami returns the key and org", async () => {
    const { flat } = clientWith(() => json({}));
    expect((await flat.whoami()).org.slug).toBe("courier");
  });
});

describe("sites", () => {
  it("create posts name (default: the domain), domain, timezone and returns the snippet", async () => {
    const { flat, calls } = clientWith(() => json({ site: site(), secretKey: "fl_sec_full" }, 201));
    const out = await flat.sites.create({ domain: "shop.example.com" });
    const call = calls.find((c) => c.method === "POST")!;
    expect(call.url.pathname).toBe(`/v1/orgs/${ORG_ID}/sites`);
    expect(call.body).toEqual({ name: "shop.example.com", domain: "shop.example.com" });
    expect(out.secretKey).toBe("fl_sec_full");
    expect(out.snippet).toBe('<script defer src="https://in.flatlytics.com/f.js" data-site="fl_pub_abc123"></script>');
  });

  it("create passes name and timezone through and honours ingestUrl", async () => {
    const { flat, calls } = clientWith(() => json({ site: site(), secretKey: "fl_sec_x" }, 201), { ingestUrl: "https://in.example.test/" });
    const out = await flat.sites.create({ domain: "a.com", name: "A", timezone: "America/Jamaica" });
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ name: "A", domain: "a.com", timezone: "America/Jamaica" });
    expect(out.snippet).toContain('src="https://in.example.test/f.js"');
  });

  it("list unwraps sites", async () => {
    const { flat } = clientWith(() => json({ sites: [site(), site({ id: "x" })] }));
    expect(await flat.sites.list()).toHaveLength(2);
  });

  it("get returns the site with firstEventAt", async () => {
    const { flat, calls } = clientWith(() => json({ site: site(), role: "admin", firstEventAt: "2026-12-02T00:00:00Z" }));
    const got = await flat.sites.get(SITE_ID);
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/sites/${SITE_ID}`);
    expect(got.firstEventAt).toBe("2026-12-02T00:00:00Z");
    expect(got.domain).toBe("shop.example.com");
  });

  it("update patches and returns the site", async () => {
    const { flat, calls } = clientWith(() => json({ site: site({ name: "New" }) }));
    const updated = await flat.sites.update(SITE_ID, { name: "New", enforceDomain: true });
    const call = calls.at(-1)!;
    expect(call.method).toBe("PATCH");
    expect(call.body).toEqual({ name: "New", enforceDomain: true });
    expect(updated.name).toBe("New");
  });

  it("delete sends DELETE and resolves to undefined", async () => {
    const { flat, calls } = clientWith(() => json({ ok: true }));
    await expect(flat.sites.delete(SITE_ID)).resolves.toBeUndefined();
    expect(calls.at(-1)!.method).toBe("DELETE");
  });

  it("rotateSecret posts and returns the new key", async () => {
    const { flat, calls } = clientWith(() => json({ secretKey: "fl_sec_new" }));
    expect(await flat.sites.rotateSecret(SITE_ID)).toEqual({ secretKey: "fl_sec_new" });
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/sites/${SITE_ID}/rotate-secret`);
    expect(calls.at(-1)!.method).toBe("POST");
  });

  it("installStatus reads install-status", async () => {
    const answer = { receivedRecently: false, lastEventAt: null, recentDrops: [] };
    const { flat, calls } = clientWith(() => json(answer));
    expect(await flat.sites.installStatus(SITE_ID)).toEqual(answer);
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/sites/${SITE_ID}/install-status`);
  });

  it("summary takes ids as a comma list", async () => {
    const stat = { siteId: SITE_ID, visitors30d: 5, prev30d: 2, series: [], lastEventAt: null };
    const { flat, calls } = clientWith(() => json({ stats: [stat] }));
    expect(await flat.sites.summary([SITE_ID, "b"])).toEqual([stat]);
    const call = calls.at(-1)!;
    expect(call.url.pathname).toBe(`/v1/orgs/${ORG_ID}/sites/stats`);
    expect(call.url.searchParams.get("siteIds")).toBe(`${SITE_ID},b`);
  });

  it("summary with no ids lists the sites first, and pages by 60", async () => {
    const many = Array.from({ length: 130 }, (_, i) => site({ id: `id${i}` }));
    const { flat, calls } = clientWith((c) =>
      c.url.pathname.endsWith("/sites/stats") ? json({ stats: [] }) : json({ sites: many }),
    );
    await flat.sites.summary();
    const stats = calls.filter((c) => c.url.pathname.endsWith("/sites/stats"));
    expect(stats.map((c) => c.url.searchParams.get("siteIds")!.split(",").length)).toEqual([60, 60, 10]);
  });

  it("summary with an empty org makes no stats call", async () => {
    const { flat, calls } = clientWith(() => json({ sites: [] }));
    expect(await flat.sites.summary()).toEqual([]);
    expect(calls.some((c) => c.url.pathname.endsWith("/sites/stats"))).toBe(false);
  });
});
