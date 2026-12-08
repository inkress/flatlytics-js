/**
 * Plain TypeScript mirrors of the Flatlytics wire types (packages/shared, apps/api).
 * Field names are the API's own.
 */

export const METRICS = [
  "pageviews",
  "visitors",
  "sessions",
  "bounce_rate",
  "avg_session_duration",
  "events",
  "unique_event_visitors",
  "goal_conversions",
  "goal_conversion_rate",
  "p75_lcp",
  "p75_inp",
  "p75_cls",
  "p75_fcp",
  "p75_ttfb",
  "ratings_lcp",
  "ratings_inp",
  "ratings_cls",
  "ratings_fcp",
  "ratings_ttfb",
] as const;
export type Metric = (typeof METRICS)[number];

export const DIMENSIONS = [
  "time",
  "path",
  "entry_path",
  "exit_path",
  "referrer_domain",
  "host",
  "city",
  "continent",
  "isp",
  "language",
  "screen",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "country",
  "region",
  "device_type",
  "browser",
  "os",
  "event_name",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];
/** A dimension, or a custom event property written `prop:<key>`. */
export type DimensionOrProp = Dimension | `prop:${string}`;

export const FILTER_OPS = ["eq", "neq", "contains", "not_contains", "in", "is_set", "is_not_set"] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export const GRANULARITIES = ["hour", "day", "week", "month"] as const;
export type Granularity = (typeof GRANULARITIES)[number];

export const RANGE_PRESETS = ["today", "7d", "30d", "90d", "mtd"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export type CompareMode = "previous_period" | "previous_year";

export interface QueryFilter {
  field: Exclude<DimensionOrProp, "time">;
  op: FilterOp;
  /** A string; an array for `in`; omitted for `is_set` / `is_not_set`. */
  value?: string | string[];
}

export type QueryRange = { preset: RangePreset } | { from: string; to: string };

/** The raw query the stats endpoint takes. */
export interface QuerySpec {
  metric: Metric;
  eventName?: string;
  goalId?: string;
  dimension?: DimensionOrProp;
  granularity?: Granularity;
  filters?: QueryFilter[];
  range: QueryRange;
  compare?: CompareMode;
  limit?: number;
  offset?: number;
}

export interface StatsPoint {
  /** The dimension value, a bucket start (ISO 8601) for time series, or null for a single number. */
  key: string | null;
  value: number;
  compareValue?: number;
  compareKey?: string;
  /** True on the last time bucket while it is still filling. */
  partial?: boolean;
}

export interface StatsResult {
  data: StatsPoint[];
  meta: { from: string; to: string; compareFrom?: string; compareTo?: string };
}

export type BatchItem =
  | { ok: true; result: StatsResult }
  | { ok: false; error: { code: string; message: string; status: number } };

/** `"30d"` and friends, or an explicit window (ISO strings or Dates). */
export type Period = RangePreset | { from: string | Date; to: string | Date };

export interface InterstitialConfig {
  enabled?: boolean;
  brandName?: string;
  logoUrl?: string;
  accentColor?: string;
  message?: string;
  countdownSeconds?: number;
}

export interface Site {
  id: string;
  orgId: string;
  name: string;
  domain: string;
  extraDomains: string[];
  timezone: string;
  /** `fl_pub_…`: goes in the tracker snippet. */
  publicKey: string;
  /** First characters of the secret key, for display. The key itself is only shown once. */
  secretPrefix: string;
  enforceDomain: boolean;
  interstitial: InterstitialConfig | null;
  createdAt: string;
}

export interface SiteDetail extends Site {
  /** Earliest event received, or null if none yet. */
  firstEventAt: string | null;
}

export interface CreateSiteInput {
  domain: string;
  /** Defaults to the domain. */
  name?: string;
  /** IANA zone, default UTC. */
  timezone?: string;
}

export interface UpdateSiteInput {
  name?: string;
  domain?: string;
  extraDomains?: string[];
  timezone?: string;
  enforceDomain?: boolean;
  interstitial?: InterstitialConfig;
}

export interface CreatedSite {
  site: Site;
  /** `fl_sec_…`: shown once. Store it now; use it for server events. */
  secretKey: string;
  /** The `<script>` tag to put in the site's pages. */
  snippet: string;
}

export interface InstallStatus {
  receivedRecently: boolean;
  lastEventAt: string | null;
  recentDrops: Array<{ reason: string; host: string | null; path: string | null; at: string | null }>;
}

export interface SiteSummary {
  siteId: string;
  visitors30d: number;
  prev30d: number;
  /** 30 daily visitor counts, oldest first. */
  series: number[];
  lastEventAt: string | null;
}

export type Realtime =
  | { unavailable: true }
  | {
      currentVisitors: number;
      topPages: Array<{ path: string; visitors: number }>;
      latestEvents: Array<{
        id: string;
        name: string;
        path: string | null;
        occurredAt: string;
        country: string | null;
        deviceType: string | null;
        referrerDomain: string | null;
      }>;
      /** One entry per minute for the last 30 minutes, oldest first. */
      minutes: Array<{ minute: string; pageviews: number; events: number }>;
    };

export interface Goal {
  id: string;
  siteId: string;
  name: string;
  kind: "event" | "path";
  pattern: string;
  createdAt: string;
}
export interface GoalInput {
  name: string;
  kind: "event" | "path";
  pattern: string;
}

export interface EventRow {
  id: string;
  occurredAt: string;
  name: string;
  source: string;
  visitorId: string | null;
  sessionId: string | null;
  host: string | null;
  path: string | null;
  referrer: string | null;
  referrerDomain: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  continent: string | null;
  isp: string | null;
  language: string | null;
  screen: string | null;
  deviceType: string | null;
  browser: string | null;
  os: string | null;
  props: Record<string, string | number | boolean> | null;
}
export interface EventsPage {
  rows: EventRow[];
  nextCursor: string | null;
  hasMore: boolean;
}
export interface ListEventsOptions {
  from?: string | Date;
  to?: string | Date;
  /** 1 to 50. */
  limit?: number;
  cursor?: string;
  offset?: number;
  dir?: "asc" | "desc";
  /** Free-text search over event name and path. */
  q?: string;
  filters?: QueryFilter[];
}

/** Props on a server event: flat, strings, numbers and booleans only, under 4 KB. */
export type EventProps = Record<string, string | number | boolean>;
