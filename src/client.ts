import { FlatlyticsError } from "./errors.js";
import { Http, type FetchLike } from "./http.js";
import { EventsResource } from "./resources/events.js";
import { GoalsResource } from "./resources/goals.js";
import { SitesResource } from "./resources/sites.js";
import { StatsResource } from "./resources/stats.js";
import { segment, type Context } from "./resources/context.js";
import { ServerClient, type ServerOptions } from "./server.js";
import { DEFAULT_API_URL, DEFAULT_INGEST_URL, snippet } from "./snippet.js";
import type { Realtime } from "./types.js";

export interface FlatlyticsOptions {
  /** An API key (`flk_…`) from Org settings → API keys. */
  apiKey: string;
  /** Default `https://api.flatlytics.com`. */
  baseUrl?: string;
  /** Where the tracker is served from. Default `https://in.flatlytics.com`. */
  ingestUrl?: string;
  /** Per request. Default 15000. */
  timeoutMs?: number;
  /** Extra attempts for 429 and 502/503/504. Default 2. */
  retries?: number;
  /** First back-off wait in ms; doubles each retry. Default 250. */
  retryDelayMs?: number;
  /** Bring your own fetch (tests, proxies). Default: the global one. */
  fetch?: FetchLike;
}

interface KeyInfo {
  key: { id: string; name: string; prefix: string; createdAt: string };
  org: { id: string; name: string; slug: string };
}

export class Flatlytics {
  readonly sites: SitesResource;
  readonly stats: StatsResource;
  readonly goals: GoalsResource;
  readonly events: EventsResource;

  readonly #http: Http;
  readonly #baseUrl: string;
  #keyInfo: Promise<KeyInfo> | null = null;

  /** Build the tag for a site or public key without a client. */
  static readonly snippet = snippet;

  /** A client for sending events from your server. Takes a site's keys, not the API key. */
  static server(options: ServerOptions): ServerClient {
    return new ServerClient(options);
  }

  constructor(options: FlatlyticsOptions) {
    if (typeof options?.apiKey !== "string" || options.apiKey.trim() === "") {
      throw new FlatlyticsError(0, "missing_api_key", "Flatlytics needs an apiKey. Create one in Org settings → API keys.");
    }
    this.#baseUrl = options.baseUrl ?? DEFAULT_API_URL;
    this.#http = new Http({
      baseUrl: this.#baseUrl,
      token: options.apiKey.trim(),
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      retries: options.retries,
      retryDelayMs: options.retryDelayMs,
    });
    const ctx: Context = {
      http: this.#http,
      ingestUrl: options.ingestUrl ?? DEFAULT_INGEST_URL,
      orgId: async () => (await this.#key()).org.id,
    };
    this.sites = new SitesResource(ctx);
    this.stats = new StatsResource(ctx);
    this.goals = new GoalsResource(ctx);
    this.events = new EventsResource(ctx);
  }

  /** Who is on the other end of this key: the key's name and its org. */
  async whoami(): Promise<KeyInfo> {
    return this.#key();
  }

  /** Visitors on the site right now, its top pages and its latest events. */
  async realtime(siteId: string, options: { path?: string; pathContains?: string } = {}): Promise<Realtime> {
    return this.#http.request("GET", `/v1/sites/${segment(siteId)}/realtime`, { query: { ...options }, safe: true });
  }

  /** Looked up once. A failed lookup is forgotten so the next call tries again. */
  #key(): Promise<KeyInfo> {
    if (!this.#keyInfo) {
      this.#keyInfo = this.#http.request<KeyInfo>("GET", "/v1/key", { safe: true }).catch((error: unknown) => {
        this.#keyInfo = null;
        throw error;
      });
    }
    return this.#keyInfo;
  }

  toString(): string {
    return `Flatlytics(${this.#baseUrl})`;
  }

  toJSON(): { baseUrl: string } {
    return { baseUrl: this.#baseUrl };
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.toString();
  }
}
