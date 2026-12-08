# Changelog

## 0.1.0

First release.

- `Flatlytics` client: `sites`, `stats`, `goals`, `events`, `realtime`, `whoami`.
- `Flatlytics.server()` for server-side events and `Flatlytics.snippet()` for the tracker tag.
- Typed `FlatlyticsError`; retries for 429 and 502/503/504; per-request timeout.
- No runtime dependencies. Default and named exports; `import` and `require` both work, with types.
