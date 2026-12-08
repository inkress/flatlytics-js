import type { EventsPage, ListEventsOptions } from "../types.js";
import { segment, toIso, type Context } from "./context.js";

export class EventsResource {
  constructor(private readonly ctx: Context) {}

  /** Raw events, newest first. Page with `nextCursor`, or with `offset` and `dir`. */
  async list(siteId: string, options: ListEventsOptions = {}): Promise<EventsPage> {
    const query: Record<string, string | undefined> = {
      from: options.from === undefined ? undefined : toIso(options.from),
      to: options.to === undefined ? undefined : toIso(options.to),
      limit: options.limit?.toString(),
      cursor: options.cursor,
      offset: options.offset?.toString(),
      dir: options.dir,
      q: options.q,
      filters: options.filters?.length ? JSON.stringify(options.filters) : undefined,
    };
    return this.ctx.http.request("GET", `/v1/sites/${segment(siteId)}/events`, { query, safe: true });
  }
}
