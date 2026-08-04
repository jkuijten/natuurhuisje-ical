# Design decisions — natuurhuisje-ical

Reference: `DISCOVERY.md` for the source data contract this is built against.

## Language / runtime: Node.js

One-line rationale: DISCOVERY.md shows the source is plain SSR HTML with no JS
execution needed, so the original reason to reach for a browser-automation-capable
stack is gone — the deciding factor becomes "smallest footprint that has a solid,
boring iCal library." Node's `ical-generator` (RFC 5545-correct, actively maintained,
zero native deps) plus a 20-line HTTP fetch/parse module beats hand-rolling iCal in
PHP. `node:20-alpine` is a small, genuinely multi-arch base image, which matters for
an unknown-architecture Synology target (see Docker section).

## Runtime dependencies (kept deliberately small)

- `express` — HTTP server.
- `ical-generator` — RFC 5545 VCALENDAR/VEVENT generation.
- `node-cron` — in-process refresh scheduling (no OS cron needed inside the container).
- `express-rate-limit` — per-IP rate limiting on the public endpoints.
- No Playwright/Puppeteer — confirmed unnecessary by DISCOVERY.md. Not installed in
  the shipped image.

## Availability → iCal mapping rules

### 1. DTEND is exclusive for all-day events — source ranges are inclusive

DISCOVERY.md confirms source `start`/`end` are inclusive on both ends (the day-grid
markup flags every day in range, including the last one, as `data-blocked="1"`;
single-day periods have `start === end`). RFC 5545 `DTEND;VALUE=DATE` is **exclusive**.
So every period's `end` gets `+1 day` before being written as `DTEND`:

```
source 2026-08-03 → 2026-08-06   (4 busy days, inclusive)
  ⇒ DTSTART;VALUE=DATE:20260803
  ⇒ DTEND;VALUE=DATE:20260807

source 2026-08-29 → 2026-08-29   (1 busy day)
  ⇒ DTSTART;VALUE=DATE:20260829
  ⇒ DTEND;VALUE=DATE:20260830
```

Verification (task #7) must check this by parsing the generated `.ics` back and
comparing the *set of busy calendar days* against the source range — not just that
the file parses.

**Pitfall hit during implementation, worth recording:** when independently
re-parsing the generated `.ics` with a third-party parser (`node-ical`) to check this,
an initial verification pass compared days via `date.toISOString()`. That's wrong for
`VALUE=DATE` fields — `node-ical` builds `Date` objects at *local* midnight for
date-only values, and `toISOString()` converts to UTC, which silently shifts the date
back a day on any host with `TZ` ahead of UTC (reproduced on a `Europe/Amsterdam`,
UTC+2, dev machine). The fix is to compare using **local** date components
(`getFullYear()/getMonth()/getDate()`), matching how the parser actually constructed
the value, never a UTC conversion. Confirmed correct once fixed: source
`2026-08-03→2026-08-06` round-trips to busy days `08-03,08-04,08-05,08-06` exactly.

### 2. Date handling: string-based, UTC-pinned, no Date-object arithmetic

`new Date("2026-08-03")` is parsed as UTC midnight; if the container's local TZ isn't
UTC and a library localizes on output, the date can shift by a day. Mitigation:
- Container runs with `TZ=UTC` (set in Dockerfile/compose).
- The `end + 1 day` calculation and all-day date formatting is done with plain
  `YYYY-MM-DD` string/integer arithmetic (year/month/day components), not by
  constructing a `Date` and trusting its timezone-sensitive formatting.
- Verification greps the generated `.ics` for the literal expected
  `DTSTART;VALUE=DATE:...` strings against the source dates (string equality), not a
  Date-object comparison, so a silent shift would actually fail the check.

### 3. No booking metadata leak — one uniform SUMMARY

DISCOVERY.md flagged that `type` (`booking` vs `block`) and `reason` (`own_use`) are
host-facing metadata technically present in the public page. Per the spec's rule
("only the fact that a date range is unavailable — no booking detail"), the feed
does **not** branch SUMMARY text on `type`/`reason`. Every VEVENT gets the same
`SUMMARY: Bezet / Booked` regardless of whether the source period was a guest booking
or an owner self-block. The internal `id` from the source is never used or exposed —
our own `UID` is independently derived (next section).

### 4. Stable UID

```
UID = sha256(`${houseId}:${start}:${end}`).hex().slice(0, 16) + "@natuurhuisje-ical.local"
```

Deterministic per (listing, date range) — re-generating from the same source data
always produces the same UID, so calendar clients treat it as the same event across
refreshes (update-in-place) rather than duplicating. If a period's start/end changes,
that's a *different* UID — the old event simply disappears from the next-generated
`.ics` on the client's next poll, and the new one appears. That's correct and requires
no explicit "cancel" handling — a subscribed feed is wholesale-replaced on every
client fetch, so there's no `SEQUENCE`/`METHOD:PUBLISH`/per-event diffing to build.

### 5. Change detection: DTSTAMP/ETag/Last-Modified must not fight the cache

Requirement conflict noted before implementation: "`DTSTAMP` set on every
regeneration" (functional spec) vs. "`ETag`/`Last-Modified` for conditional GETs"
(also functional spec) — if `DTSTAMP` bumps every refresh cycle regardless of content,
the output bytes change every cycle and conditional GETs never 304, defeating the
point of ETag support entirely.

Resolution:
- On each refresh tick, fetch and normalize the period list, then hash it
  (`sha256` of the sorted, normalized `(start,end)` tuples).
- If the hash is unchanged since the last successful generation, **do not**
  regenerate the `.ics` file, and do not touch its `DTSTAMP`/`LAST-MODIFIED`/`ETag`.
  Only `lastSyncAttempt` (for `/health`) advances.
- If the hash changed (or this is the first run), regenerate: new `DTSTAMP` /
  `LAST-MODIFIED` = now, new `ETag` = hash of the resulting `.ics` bytes.
- `/health`'s "last successful sync" timestamp and the feed's `Last-Modified` header
  are therefore two independently tracked clocks — the former answers "did we last
  talk to the origin OK," the latter answers "did the calendar content last change."

## Config shape

Two files, not one, matching the different *kinds* of config:

- `config.json` — the list of listings (array of objects), because it's naturally a
  list of records (id + friendly name + slug), which is awkward to express as flat
  `.env` keys and grows/shrinks independently of operational settings:
  ```json
  [
    { "slug": "voorbeeld-huisje", "name": "Voorbeeld Vakantiehuisje", "houseId": "123456" }
  ]
  ```
  `houseId` accepted as plain numeric (matches the functional spec); the app does the
  double-base64 encoding internally per DISCOVERY.md, so nobody has to hand-encode it
  in config.
- `.env` — scalar operational settings: `PORT`, `REFRESH_INTERVAL_HOURS` (default 6),
  `RATE_LIMIT_PER_MINUTE`, `USER_AGENT_CONTACT` (used to build a descriptive UA string
  per DISCOVERY.md's etiquette note), `TZ=UTC`.

## HTTP surface

- `GET /calendar/<slug>.ics` — one listing. 404 if `<slug>` isn't in the configured
  whitelist (no arbitrary-ID passthrough — closes the SSRF/open-proxy concern from the
  functional spec).
- `GET /calendar/all.ics` — combined feed, all configured listings merged into one
  VCALENDAR. `SUMMARY` in the combined feed is prefixed with the listing's own
  configured friendly name (e.g. `"Bezet / Booked — Voorbeeld Vakantiehuisje"`) so the merged
  feed is actually usable — this is the user's own configured label, not scraped
  booking detail, so it doesn't violate the no-leak rule above.
- `GET /health` — JSON: per-listing `{slug, lastSyncAttempt, lastSuccess, lastError}`
  plus overall `ok` boolean.
- Both `.ics` routes serve from the in-memory/on-disk cache only — never trigger a
  live fetch inline with a request (functional spec requirement; also avoids turning
  the endpoint into an on-demand scraper triggerable by whoever hits the URL).
- `express-rate-limit` in front of everything, default 60 req/min/IP, configurable.

## Refresh cycle

- `node-cron` job at `REFRESH_INTERVAL_HOURS` (default 6), plus one synchronous
  refresh-all-listings pass at process startup so the feed isn't empty on first boot.
- Per listing, independently: fetch → on failure, log and keep last-known-good file
  untouched, advance only `lastSyncAttempt`/`lastError` for `/health`; on success, run
  the change-detection hash check from above before deciding whether to regenerate.
- One listing's fetch failure doesn't block others in the same cycle.

## Docker / Synology

- Base image: `node:20-alpine` — small and genuinely multi-arch (amd64/arm64), needed
  because the target NAS architecture isn't confirmed. Build task will note the
  `docker buildx build --platform linux/amd64,linux/arm64` invocation so this doesn't
  silently produce an amd64-only image that fails at runtime on an ARM Synology.
- `docker-compose.yml` deliberately omits the `version:` key (unneeded in modern
  Compose, and its absence is also valid on the older Compose that ships with
  Synology's Container Manager) and avoids newer Compose-spec-only features
  (`profiles`, `depends_on` conditions, etc.).
- Named volume for the on-disk `.ics` cache, so a container restart serves
  last-known-good immediately rather than an empty feed until the first refresh
  completes.

## What's deliberately out of scope

- No `SEQUENCE`, `METHOD:PUBLISH`, or per-event update/cancel tracking — full
  regeneration + stable UID is the whole update mechanism a subscribed feed needs.
- No database — cache is just files on a mounted volume; state is small (a handful of
  listings × a `.ics` file each).
- No auth on the calendar endpoints (by design, per functional spec — they must be
  fetchable by external calendar apps); protection is whitelist-only-IDs + rate
  limiting, not auth.
