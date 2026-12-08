import { FlatlyticsError } from "../errors.js";
import type {
  BatchItem,
  DimensionOrProp,
  Granularity,
  Metric,
  Period,
  QuerySpec,
  StatsResult,
} from "../types.js";
import { segment, toRange, type Context } from "./context.js";

/** One headline number with the period before it. */
export interface Figure {
  value: number;
  /** The same number for the period just before, or null when there is none. */
  previous: number | null;
  /** `value - previous`, or null. For rates this is in fractions (0.05 is 5 points). */
  change: number | null;
  /** `(value - previous) / previous`, or null when previous is 0 or missing. 0.1 is +10%. */
  changeRatio: number | null;
}

export interface Overview {
  visitors: Figure;
  pageviews: Figure;
  /** A fraction from 0 to 1, not a percentage. */
  bounceRate: Figure;
  /** Average visit length in seconds. */
  visitDuration: Figure;
  range: { from: string; to: string };
}

export interface SeriesPoint {
  /** Start of the bucket, ISO 8601. */
  at: string;
  value: number;
  /** True while the bucket is still filling. */
  partial?: boolean;
}

/** Friendly names for the dimensions people ask for most. Any raw dimension works too. */
const BREAKDOWN_ALIASES = {
  source: "referrer_domain",
  page: "path",
  entry_page: "entry_path",
  exit_page: "exit_path",
  device: "device_type",
  campaign: "utm_campaign",
} as const satisfies Record<string, DimensionOrProp>;
export type BreakdownBy = keyof typeof BREAKDOWN_ALIASES | DimensionOrProp;

export interface BreakdownRow {
  /** The dimension value (a domain, a path, a country code...). Null when it was not recorded. */
  key: string | null;
  value: number;
}

const HOUR_MS = 3_600_000;
const STEP_MS: Partial<Record<Granularity, number>> = { hour: HOUR_MS, day: 24 * HOUR_MS };

function figure(result: StatsResult): Figure {
  const point = result.data[0];
  const value = point?.value ?? 0;
  const previous = point?.compareValue ?? null;
  return {
    value,
    previous,
    change: previous === null ? null : value - previous,
    changeRatio: previous === null || previous === 0 ? null : (value - previous) / previous,
  };
}

/**
 * Flatlytics already returns every bucket. This only closes a gap if one ever appears
 * between two buckets of a fixed width (hours, days); weeks and months pass through.
 */
export function fillBuckets(points: SeriesPoint[], granularity: Granularity): SeriesPoint[] {
  const step = STEP_MS[granularity];
  if (!step || points.length < 2) return points;
  const out: SeriesPoint[] = [];
  points.forEach((point, i) => {
    const prev = points[i - 1];
    if (prev) {
      const gap = Date.parse(point.at) - Date.parse(prev.at);
      if (gap > step && gap % step === 0) {
        for (let t = Date.parse(prev.at) + step; t < Date.parse(point.at); t += step) {
          out.push({ at: new Date(t).toISOString(), value: 0 });
        }
      }
    }
    out.push(point);
  });
  return out;
}

export class StatsResource {
  constructor(private readonly ctx: Context) {}

  /** Visitors, pageviews, bounce rate and visit duration, each against the period before. */
  async overview(siteId: string, options: { period: Period }): Promise<Overview> {
    const range = toRange(options.period);
    const spec = (metric: Metric): QuerySpec => ({ metric, range, compare: "previous_period" });
    const items = await this.batch(siteId, [
      spec("visitors"),
      spec("pageviews"),
      spec("bounce_rate"),
      spec("avg_session_duration"),
    ]);
    const [visitors, pageviews, bounceRate, visitDuration] = items.map(unwrap);
    if (!visitors || !pageviews || !bounceRate || !visitDuration) {
      throw new FlatlyticsError(200, "bad_response", "Flatlytics returned fewer results than asked for");
    }
    return {
      visitors: figure(visitors),
      pageviews: figure(pageviews),
      bounceRate: figure(bounceRate),
      visitDuration: figure(visitDuration),
      range: { from: visitors.meta.from, to: visitors.meta.to },
    };
  }

  /** One number per hour or day. Empty buckets are 0. */
  async timeseries(
    siteId: string,
    options: { period: Period; metric?: Metric; granularity?: Granularity },
  ): Promise<SeriesPoint[]> {
    const granularity = options.granularity ?? (options.period === "today" ? "hour" : "day");
    const result = await this.query(siteId, {
      metric: options.metric ?? "visitors",
      dimension: "time",
      granularity,
      range: toRange(options.period),
    });
    const points = result.data.flatMap((p): SeriesPoint[] =>
      p.key === null ? [] : [{ at: p.key, value: p.value, ...(p.partial ? { partial: true } : {}) }],
    );
    return fillBuckets(points, granularity);
  }

  /** The top values of one dimension, biggest first: sources, pages, countries... */
  async breakdown(
    siteId: string,
    options: { period: Period; by: BreakdownBy; metric?: Metric; limit?: number },
  ): Promise<BreakdownRow[]> {
    const dimension: DimensionOrProp =
      options.by in BREAKDOWN_ALIASES ? BREAKDOWN_ALIASES[options.by as keyof typeof BREAKDOWN_ALIASES] : (options.by as DimensionOrProp);
    const result = await this.query(siteId, {
      metric: options.metric ?? "visitors",
      dimension,
      range: toRange(options.period),
      limit: options.limit ?? 10,
    });
    return result.data.map((p) => ({ key: p.key, value: p.value }));
  }

  /** The raw query. Use it for filters, goals, web vitals and comparisons. */
  async query(siteId: string, spec: QuerySpec): Promise<StatsResult> {
    return this.ctx.http.request("POST", `/v1/sites/${segment(siteId)}/stats/query`, { body: spec, safe: true });
  }

  /** Up to 40 queries in one call. A bad query fails only its own slot. */
  async batch(siteId: string, specs: QuerySpec[]): Promise<BatchItem[]> {
    const { results } = await this.ctx.http.request<{ results: BatchItem[] }>(
      "POST",
      `/v1/sites/${segment(siteId)}/stats/batch`,
      { body: { queries: specs }, safe: true },
    );
    return results;
  }
}

function unwrap(item: BatchItem): StatsResult {
  if (item.ok) return item.result;
  throw new FlatlyticsError(item.error.status, item.error.code, item.error.message);
}
