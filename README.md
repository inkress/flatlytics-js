# @inkress/flatlytics

The JavaScript and TypeScript client for [Flatlytics](https://flatlytics.com). Create sites, read their numbers and send events from your server.

No dependencies. Works on Node 18+, Bun, Deno and edge runtimes. It uses the built-in `fetch`.

## Quickstart

```bash
npm install @inkress/flatlytics
```

Create an API key in **Org settings → API keys**. A key belongs to one organisation and can do what its creator can, up to admin (plus deleting sites, if an owner created it). Keep it on your server.

```ts
import Flatlytics from "@inkress/flatlytics";

const flat = new Flatlytics({ apiKey: process.env.FLATLYTICS_API_KEY! });

// 1. Add a site
const { site, secretKey, snippet } = await flat.sites.create({ domain: "shop.example.com" });
// snippet: <script defer src="https://in.flatlytics.com/f.js" data-site="fl_pub_..."></script>

// 2. Put the snippet in the site's pages, then check it arrived
const status = await flat.sites.installStatus(site.id);

// 3. Read the numbers
const overview = await flat.stats.overview(site.id, { period: "30d" });
console.log(overview.visitors.value, overview.visitors.changeRatio);
```

Every way of loading it works, with types:

```js
import Flatlytics from "@inkress/flatlytics";
import { Flatlytics } from "@inkress/flatlytics";
const Flatlytics = require("@inkress/flatlytics");
const { Flatlytics } = require("@inkress/flatlytics");
```

You never pass an organisation id. The client asks Flatlytics which organisation the key belongs to, once, and remembers it.

## Provisioning sites for your customers

One organisation, one site per customer.

1. Create the site with `flat.sites.create({ domain })`. The name defaults to the domain. Add `timezone` (an IANA zone such as `America/Jamaica`) if the customer's day should not end at midnight UTC.
2. Store `site.id` and `secretKey` with the customer. **The secret key is shown once.** If you lose it, `flat.sites.rotateSecret(site.id)` issues a new one and the old one stops working.
3. Put `snippet` in the customer's pages. You can rebuild it later from the site: `Flatlytics.snippet(site)`.
4. Poll `flat.sites.installStatus(site.id)`. `receivedRecently` turns true once events arrive. If events were turned away, `recentDrops` says why.
5. For a page of cards, `flat.sites.summary()` gives visitors for the last 30 days, the 30 before, and a daily series for every site, in one or two calls.

`flat.sites.delete(site.id)` removes the site and its data. It cannot be undone. Deleting is owner-only, so it needs a key created by an owner of the organisation; an admin's key gets a `403`.

## Reading stats

```ts
// Headline numbers, each against the period before
const o = await flat.stats.overview(siteId, { period: "30d" });
o.visitors;      // { value, previous, change, changeRatio }
o.pageviews;
o.bounceRate;    // 0 to 1, not a percentage
o.visitDuration; // seconds

// One number per day (per hour for "today"). Empty buckets are 0.
const days = await flat.stats.timeseries(siteId, { period: "30d", metric: "visitors" });
// [{ at: "2026-11-09T00:00:00.000Z", value: 41 }, ...]

// The top values of one dimension
const sources = await flat.stats.breakdown(siteId, { period: "30d", by: "source", limit: 10 });
// [{ key: "google.com", value: 120 }, ...]

// Right now
const live = await flat.realtime(siteId);
```

`period` is `"today"`, `"7d"`, `"30d"`, `"90d"`, `"mtd"`, or `{ from, to }` (ISO strings or Dates).

`by` takes `source`, `page`, `entry_page`, `exit_page`, `device` or `campaign`, or any raw dimension (`country`, `browser`, `os`, `utm_source`, `prop:plan`...).

For anything else, use the raw query. It takes the same spec the Flatlytics API takes, fully typed:

```ts
const result = await flat.stats.query(siteId, {
  metric: "events",
  eventName: "order_placed",
  dimension: "country",
  filters: [{ field: "device_type", op: "eq", value: "mobile" }],
  range: { preset: "30d" },
  compare: "previous_period",
});

const many = await flat.stats.batch(siteId, [spec1, spec2]); // up to 40, one failure does not fail the rest
```

Also available: `flat.goals.list / create / update / delete` and `flat.events.list` for raw events.

## Server events

Some things happen where the browser cannot see them: a payment clears, a webhook lands. Send those from your server with the site's own keys (not the API key):

```ts
const server = Flatlytics.server({
  siteKey: "fl_pub_...",   // the site's public key
  secretKey: "fl_sec_...", // shown once when the site was created
});

await server.track("order_placed", {
  url: "https://shop.example.com/checkout/done", // a full URL; its path appears in reports
  props: { plan: "pro", total: 49 },             // strings, numbers, booleans; under 4 KB
  visitorId: "user_42",                          // optional
});
```

`track` throws if Flatlytics turns the event away. It is not retried after a timeout or a 5xx, because the event may already have arrived and would then be counted twice. A 429 is retried.

## Errors

Every failure is a `FlatlyticsError` with `status`, `code` and `message`. `status` is 0 when no answer came back.

```ts
import { FlatlyticsError } from "@inkress/flatlytics";

try {
  await flat.sites.get(id);
} catch (error) {
  if (error instanceof FlatlyticsError && error.status === 404) { /* not in your org */ }
}
```

| Status | Code | Meaning |
|---|---|---|
| 401 | `unauthorized` | The key is wrong or has been revoked. |
| 403 | `api_key_not_allowed` | A key cannot do that. Keys manage sites, goals and stats only. |
| 404 | `not_found` | The site is not in your organisation. |
| 400 | `validation_error` | The request was not valid. The message says which part. |
| 429 | `too_many_queries` | Too many stats queries at once for this key. |
| 0 | `timeout`, `network_error` | No answer. |
| 0 | `validation_error` | A server event was checked before sending and was not valid. |

## Limits and good to know

- **Concurrency.** A key may run only a few stats queries at once. Past that, Flatlytics answers 429. The client waits and retries twice (it follows `Retry-After`). `stats.overview` sends its four numbers as one batch call. If you fan out over many sites, do a few at a time.
- **Rates are fractions.** `bounceRate` of `0.42` means 42%. Multiply by 100 yourself.
- **Empty buckets are 0.** A quiet day is in the series with a value of 0, not missing.
- **Time series are bounded.** Hourly series cover at most 14 days, and a series may have at most 500 buckets. Ask for a coarser `granularity` if Flatlytics says the range is too fine.
- **Retries.** 429, 502, 503 and 504 are retried up to twice, with a short wait that doubles. Reads, `PATCH`, `DELETE` and stats queries retry on all four. Creating a site or rotating a secret only retries a 429, so you never get two sites.
- **Your key stays private.** It is sent only as the `Authorization` header. It is never logged, and printing the client shows only the base URL.

## Options

```ts
new Flatlytics({
  apiKey,                                  // required
  baseUrl: "https://api.flatlytics.com",   // default
  ingestUrl: "https://in.flatlytics.com",  // where the tracker is served from; default
  timeoutMs: 15000,                        // per request
  retries: 2,
  fetch: customFetch,                      // bring your own
});
```

## License

MIT. Copyright (c) 2026 Inkress.
