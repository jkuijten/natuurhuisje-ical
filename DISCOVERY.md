# Discovery: natuurhuisje.nl availability data source

Date of investigation: 2026-08-04
Method: headless Chromium (Playwright) network capture, followed by plain `curl` verification.

## TL;DR

The spec assumed a JS-rendered widget backed by a hidden XHR/fetch API. That assumption
was **wrong** — the availability data is **server-side rendered directly into the HTML**
of the availability page. A plain, unauthenticated `curl` GET (no JS execution, no
cookies, no special headers) returns the full booked/blocked date list embedded as an
HTML attribute. No headless browser is required at runtime.

This massively simplifies the implementation: the fetch module only needs an HTTP
client + HTML attribute extraction + HTML-entity decode + JSON parse. No Playwright/
Puppeteer dependency in the shipped service.

## URL pattern

```
https://www.natuurhuisje.nl/house/availability?id=<double-base64-house-id>
```

### House ID encoding — confirmed **double base64**

The `id` query param is the numeric house ID, base64-encoded **twice**. Example using
a placeholder ID (`123456` — not a real listing; substitute your own house ID from
`config.json`):

```
123456  --base64-->  MTIzNDU2  --base64-->  TVRJek5EVTI=
```

Verified by direct request against the live site (using a real listing ID during
investigation — not reproduced here, see note below):

| `id` value sent            | Result                          |
|-----------------------------|----------------------------------|
| double base64-encoded       | `200 OK`, data present           |
| single base64-encoded       | `404 Not Found`, no data         |
| raw numeric                 | `404 Not Found`, no data         |
| garbage/invalid              | `404 Not Found`, no data         |

> Note: this table was verified against a real, live natuurhuisje.nl listing at the
> time of investigation. The specific listing ID and its booking data are
> intentionally not included in this document — only the general, reusable finding
> (double-base64 required; anything else 404s) is recorded. Re-run the same check
> against any listing ID from `config.json` to reconfirm if the site's behavior ever
> changes.

**Implication for the app:** given a house ID from config (accepted as plain numeric,
per the functional spec), the fetcher must base64-encode it twice before building the
request URL. A `404` response is the clean signal for "bad/unknown house ID" or
"listing removed" — treat as a fetch failure (keep last-known-good feed, log it).

## Request requirements

- **Method:** `GET`
- **Headers:** none required. Verified with the *default* curl User-Agent (no browser
  UA spoofing needed) and with no cookies/referer set.
- **Auth:** none.
- Still recommend sending a descriptive `User-Agent` identifying the tool (see
  "Etiquette" below) even though it isn't required, out of courtesy to the source site.

## Response shape

`Content-Type: text/html; charset=UTF-8`, `200 OK`. Response is a small, mostly-empty
HTML shell (header/logo + calendar widget markup), ~35 KB, containing a custom element.
Structure, with fabricated placeholder values standing in for the real (not reproduced
here) response observed during investigation:

```html
<calendar-component
  blockedperiods="[{&quot;id&quot;:1000001,&quot;start&quot;:&quot;2026-01-10&quot;,&quot;end&quot;:&quot;2026-01-13&quot;,&quot;type&quot;:&quot;booking&quot;,&quot;editable&quot;:false,&quot;reason&quot;:null}, ...]"
  endpoint="/vakantiehuisje/123456">
```

The `blockedperiods` attribute value is **HTML-entity-encoded JSON**
(`&quot;` → `"`, etc.). After un-escaping, it's a plain JSON array — shape (with
fabricated example values):

```json
[
  {
    "id": 1000001,
    "start": "2026-01-10",
    "end": "2026-01-13",
    "type": "booking",
    "editable": false,
    "reason": null
  },
  {
    "id": 1000002,
    "start": "2026-03-01",
    "end": "2026-03-15",
    "type": "block",
    "editable": true,
    "reason": "own_use"
  }
]
```

### Field notes

- `start` / `end`: `YYYY-MM-DD`, inclusive on both ends (confirmed against the rendered
  day-grid markup further down the same HTML, which flags each date in range with
  `data-blocked="1"`).
- `type`: two observed values —
  - `"booking"` — a guest reservation. `reason` is `null`, `editable` is `false`.
  - `"block"` — the owner manually blocking dates (e.g. personal use). `editable` is
    `true`, `reason` seen as `"own_use"`.
  - Both make the property unavailable; for the public iCal feed both should become a
    `VEVENT`. No page legend text distinguishes them for guests — this is host-facing
    metadata leaking into a technically-public endpoint. **We should not surface `id`,
    `type`, or `reason` in the public feed** — only the fact that the range is
    unavailable (per the spec's "no personal booking detail" rule). Internally, `type`/
    `reason` can inform the `SUMMARY` text (e.g. distinguish "Bezet" vs "Geblokkeerd")
    without exposing raw internal booking IDs.
- `id` (per period): an internal booking/block record ID. Not stable across
  re-scrapes in the sense of a public contract — don't rely on it for our own `UID`
  generation. We derive our own stable `UID` from `house_id + start + end` as the spec
  already requires.
- Lookahead window observed: the test listing returned roughly a dozen periods
  spanning several months ahead in a single response — the full known-availability
  horizon is returned up front, no pagination/month-by-month interaction needed to
  reach it. (Real observed period count/dates not reproduced here — see note above.)

## Fallback (not needed, but documented per Step 0 instructions)

DOM scraping of the rendered day grid (`<li class="day day--blocked" data-date="...">`)
was also confirmed present in the same response as a secondary signal — the two data
sources (the `blockedperiods` JSON attribute and the per-day `data-blocked` grid) agree.
**We don't need this fallback**: the JSON attribute is strictly better (structured,
already range-based, no need to coalesce consecutive day cells). Documented here only
so a future maintainer knows it exists if natuurhuisje.nl ever removes the
`blockedperiods` attribute and only ships the day grid.

## Etiquette / rate-limiting notes for the app

- No auth or session needed, so no risk of session/cookie churn.
- Response has `Cache-Control: max-age=0, must-revalidate, private` — the origin
  doesn't want *browsers* caching it, which is irrelevant to us since we do our own
  server-side caching and only hit the origin once per refresh cycle (default 6h,
  per-listing).
- Response is served via Cloudflare (`server: cloudflare`, `cf-cache-status: DYNAMIC`) —
  keep polling conservative (default 6h/listing) and send an identifying `User-Agent`
  (e.g. `natuurhuisje-ical-bridge/1.0 (+personal calendar sync; contact: <your email>)`)
  so any anomaly is traceable back to us rather than looking like generic scraping
  traffic.

## Conclusion / impact on architecture

- **No Playwright/Puppeteer dependency needed in the shipped app.** Drop it entirely
  from the runtime dependency list — plain HTTP client (`fetch`/`undici` in Node) +
  regex or lightweight HTML parsing to pull the `blockedperiods` attribute is
  sufficient and far lighter for a Synology NAS container.
- Confirms Node.js as a good fit (see DECISIONS.md) — no need for a heavier scraping
  stack.
