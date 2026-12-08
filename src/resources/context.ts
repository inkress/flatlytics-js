import type { Http } from "../http.js";
import type { Period, QueryRange } from "../types.js";

/** What every resource shares. */
export interface Context {
  http: Http;
  ingestUrl: string;
  /** The org the key belongs to, looked up once. */
  orgId(): Promise<string>;
}

const iso = (value: string | Date): string => (value instanceof Date ? value.toISOString() : value);

export function toRange(period: Period): QueryRange {
  return typeof period === "string" ? { preset: period } : { from: iso(period.from), to: iso(period.to) };
}

export const toIso = iso;

export const segment = (id: string): string => encodeURIComponent(id);
