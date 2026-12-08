import { FlatlyticsError } from "./errors.js";
import { Http, type FetchLike } from "./http.js";
import { DEFAULT_INGEST_URL } from "./snippet.js";
import type { EventProps } from "./types.js";

export interface ServerOptions {
  /** The site's public key, `fl_pub_…`. */
  siteKey: string;
  /** The site's secret key, `fl_sec_…`. Shown once when the site is created. */
  secretKey: string;
  /** Default `https://in.flatlytics.com`. */
  ingestUrl?: string;
  /** Per request. Default 15000. */
  timeoutMs?: number;
  /** Extra attempts after a 429. Default 2. */
  retries?: number;
  retryDelayMs?: number;
  fetch?: FetchLike;
}

export interface TrackInput {
  /** The page this event belongs to, as a full URL. The path shows up in your reports. */
  url: string;
  props?: EventProps;
  /** Your own id for the person (a user id). Optional; leave it out to keep the event anonymous. */
  visitorId?: string;
  /** The referring URL, if you have it. */
  referrer?: string;
}

const PUBLIC_PREFIX = "fl_pub_";
const SECRET_PREFIX = "fl_sec_";
const EVENT_NAME_MAX = 64;
const PROPS_MAX_BYTES = 4096;

function newEventId(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const invalid = (message: string): FlatlyticsError => new FlatlyticsError(0, "validation_error", message);

export class ServerClient {
  readonly #http: Http;
  readonly #siteKey: string;

  constructor(options: ServerOptions) {
    if (!options?.siteKey?.startsWith(PUBLIC_PREFIX)) throw invalid(`siteKey must be the site's public key, starting ${PUBLIC_PREFIX}`);
    if (!options.secretKey?.startsWith(SECRET_PREFIX)) throw invalid(`secretKey must be the site's secret key, starting ${SECRET_PREFIX}`);
    this.#siteKey = options.siteKey;
    this.#http = new Http({
      baseUrl: options.ingestUrl ?? DEFAULT_INGEST_URL,
      token: options.secretKey,
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      retries: options.retries,
      retryDelayMs: options.retryDelayMs,
    });
  }

  /**
   * Send one event from your server, e.g. `order_placed`. Throws if Flatlytics turns it away.
   * Not retried after a timeout or a 5xx (it may already have arrived); retried after a 429.
   */
  async track(name: string, input: TrackInput): Promise<void> {
    if (!name || name.length > EVENT_NAME_MAX) throw invalid(`event name must be 1 to ${EVENT_NAME_MAX} characters`);
    try {
      new URL(input.url);
    } catch {
      throw invalid("url must be a full URL such as https://shop.example.com/checkout");
    }
    if (input.props) {
      for (const [key, value] of Object.entries(input.props)) {
        if (!["string", "number", "boolean"].includes(typeof value)) throw invalid(`props.${key} must be a string, number or boolean`);
      }
      if (JSON.stringify(input.props).length > PROPS_MAX_BYTES) throw invalid(`props must be under ${PROPS_MAX_BYTES} bytes`);
    }
    const event = {
      i: newEventId(),
      k: this.#siteKey,
      e: name,
      u: input.url,
      ...(input.referrer ? { r: input.referrer } : {}),
      ...(input.props ? { p: input.props } : {}),
      ...(input.visitorId ? { uid: input.visitorId } : {}),
    };
    const { accepted } = await this.#http.request<{ accepted: number }>("POST", "/api/server", { body: [event], safe: false });
    if (accepted < 1) {
      throw new FlatlyticsError(202, "event_rejected", "Flatlytics did not accept the event. Check the site key, the url and the props.");
    }
  }

  toString(): string {
    return "FlatlyticsServer()";
  }

  toJSON(): Record<string, never> {
    return {};
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.toString();
  }
}
