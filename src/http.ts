import { errorFromResponse, FlatlyticsError } from "./errors.js";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HttpOptions {
  baseUrl: string;
  /** Sent as `Authorization: Bearer <token>`. */
  token: string;
  fetch?: FetchLike | undefined;
  timeoutMs?: number | undefined;
  /** Extra attempts after the first for 429 and 502/503/504. Default 2. */
  retries?: number | undefined;
  /** First back-off wait in ms; doubles each retry. Default 250. */
  retryDelayMs?: number | undefined;
}

export interface RequestOptions {
  query?: Record<string, string | undefined>;
  body?: unknown;
  /**
   * True when running the request twice does no harm (reads, PATCH, DELETE, stats queries).
   * Unsafe requests (creating a site, rotating a secret, sending an event) are only
   * retried on 429, which the server sends before it does any work.
   */
  safe: boolean;
}

const RETRY_AFTER_MAX_MS = 10_000;
const RETRYABLE_ALWAYS = new Set([429]);
const RETRYABLE_SAFE = new Set([429, 502, 503, 504]);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function retryAfterMs(response: Response): number | null {
  const raw = response.headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, RETRY_AFTER_MAX_MS);
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  return Math.min(Math.max(at - Date.now(), 0), RETRY_AFTER_MAX_MS);
}

/** One authenticated JSON client. The token lives in a private field and never leaves it. */
export class Http {
  readonly #token: string;
  readonly #baseUrl: string;
  readonly #fetch: FetchLike | undefined;
  readonly #timeoutMs: number;
  readonly #retries: number;
  readonly #retryDelayMs: number;

  constructor(options: HttpOptions) {
    this.#token = options.token;
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#fetch = options.fetch;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#retries = options.retries ?? 2;
    this.#retryDelayMs = options.retryDelayMs ?? 250;
  }

  async request<T>(method: string, path: string, options: RequestOptions): Promise<T> {
    const response = await this.#send(method, path, options);
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new FlatlyticsError(response.status, "bad_response", "Flatlytics answered with something that is not JSON");
    }
  }

  async #send(method: string, path: string, options: RequestOptions): Promise<Response> {
    const retryable = options.safe ? RETRYABLE_SAFE : RETRYABLE_ALWAYS;
    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.#once(method, path, options);
      } catch (error) {
        // A network failure (not a timeout) is only worth another go when repeating is harmless.
        if (options.safe && attempt < this.#retries && !(error instanceof FlatlyticsError && error.code === "timeout")) {
          await sleep(this.#retryDelayMs * 2 ** attempt);
          continue;
        }
        throw error;
      }
      if (response.ok) return response;
      if (retryable.has(response.status) && attempt < this.#retries) {
        await response.body?.cancel().catch(() => undefined);
        await sleep(retryAfterMs(response) ?? this.#retryDelayMs * 2 ** attempt);
        continue;
      }
      throw this.#scrub(await errorFromResponse(response));
    }
  }

  async #once(method: string, path: string, options: RequestOptions): Promise<Response> {
    const url = new URL(this.#baseUrl + path);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, value);
    }
    const headers: Record<string, string> = { accept: "application/json", authorization: `Bearer ${this.#token}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      const doFetch = this.#fetch ?? globalThis.fetch.bind(globalThis);
      return await doFetch(url.toString(), {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new FlatlyticsError(0, "timeout", `Flatlytics did not answer within ${this.#timeoutMs} ms`);
      }
      const reason = error instanceof Error ? error.message : "request failed";
      throw this.#scrub(new FlatlyticsError(0, "network_error", `Could not reach Flatlytics: ${reason}`));
    } finally {
      clearTimeout(timer);
    }
  }

  /** Belt and braces: if anything ever echoes the token, it is not passed on. */
  #scrub(error: FlatlyticsError): FlatlyticsError {
    if (this.#token && error.message.includes(this.#token)) {
      return new FlatlyticsError(error.status, error.code, error.message.split(this.#token).join("[redacted]"));
    }
    return error;
  }
}
