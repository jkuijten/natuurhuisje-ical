# natuurhuisje-ical

Een lichte, zelfstandige service die de beschikbaarheidskalender van
natuurhuisje.nl-vakantiewoningen omzet naar publieke `.ics`-kalenderfeeds, te
abonneren in Google Calendar, Apple Calendar, Outlook en andere iCal/CalDAV-clients.

A lightweight, self-contained service that converts natuurhuisje.nl vacation-home
availability calendars into public `.ics` feeds, subscribable from Google Calendar,
Apple Calendar, Outlook, and other iCal/CalDAV clients.

> Zie [`DISCOVERY.md`](DISCOVERY.md) voor hoe de databron is achterhaald, en
> [`DECISIONS.md`](DECISIONS.md) voor architectuurkeuzes.
> See [`DISCOVERY.md`](DISCOVERY.md) for how the data source was reverse-engineered,
> and [`DECISIONS.md`](DECISIONS.md) for architecture decisions.

---

## NL — Nederlands

### Wat het doet

Elke geconfigureerde vakantiewoning krijgt een eigen publieke feed op
`/calendar/<slug>.ics`, plus een gecombineerde feed van alle woningen op
`/calendar/all.ics`. Elke bezette/geblokkeerde periode wordt één "Bezet / Booked"
event — er worden nooit gastnamen, prijzen of boekingsdetails getoond, alleen dat een
datumbereik niet beschikbaar is. De feed ververst zelf periodiek (standaard elke 6
uur) op de achtergrond; HTTP-requests worden altijd uit cache bediend.

### Een woning toevoegen of verwijderen

1. Kopieer `config.json.example` naar `config.json` (dit bestand wordt niet in git
   opgeslagen — het is jouw eigen configuratie).
2. Voeg een object toe per woning:
   ```json
   {
     "slug": "voorbeeld-huisje",
     "name": "Voorbeeld Vakantiehuisje",
     "houseId": "123456"
   }
   ```
   - `slug`: alleen kleine letters, cijfers en `-`. Bepaalt de feed-URL
     (`/calendar/<slug>.ics`).
   - `name`: vrije tekst, gebruikt in de agendanaam en (in de gecombineerde feed) in
     de titel van elk event.
   - `houseId`: het **numerieke** ID van de woning (zie hieronder hoe je dit vindt).
3. Herstart de container (`docker compose restart`) — `config.json` wordt alleen bij
   opstarten gelezen.
4. Om een woning te verwijderen: haal het object uit de array en herstart.

### Het huis-ID vinden vanaf een listing-URL

Open de vakantiewoning op natuurhuisje.nl. De publieke listing-URL bevat het
numerieke ID direct in het pad:

```
https://www.natuurhuisje.nl/vakantiehuisje/123456
                                            ^^^^^
                                          dit getal
```

Dat getal (`123456` in dit voorbeeld) is de waarde die je in `houseId` zet. De app
zet dit intern zelf om naar de dubbele base64-vorm die de bron-website verwacht
(zie `DISCOVERY.md`) — je hoeft zelf niets te encoderen.

### Abonneren in je agenda-app

Zodra de container draait, is elke feed bereikbaar op
`http://<jouw-nas-of-domein>:3000/calendar/<slug>.ics` (of `.../all.ics` voor alle
woningen samen). Gebruik overal de "abonneren op URL" / "subscribe by URL"-functie —
**niet** importeren, want dan ververst de agenda niet automatisch.

- **Google Calendar**: linkermenu → "Overige agenda's" (+) → "Via URL" → plak de
  `.ics`-URL.
- **Apple Calendar** (macOS): Agenda-app → Archief → "Nieuw agenda-abonnement…" →
  plak de URL.
- **Apple Calendar** (iOS): Instellingen → Agenda → Accounts → Account toevoegen →
  Overig → "Voeg agenda-abonnement toe" → plak de URL.
- **Outlook**: Agenda → "Agenda toevoegen" → "Abonneren vanaf internet" → plak de URL.

Elke client bepaalt zelf hoe vaak hij de URL opnieuw ophaalt (vaak elke paar uur tot
een dag) — dat kun je vanaf onze kant niet versnellen, alleen de eigen
verversingsinterval van de service instellen (zie hieronder).

### Verversingsinterval afstemmen & etiquette

- `REFRESH_INTERVAL_HOURS` in `.env` (standaard `6`) bepaalt hoe vaak de service zelf
  de brondata bij natuurhuisje.nl ophaalt. Dit wordt intern vertaald naar een
  cron-schema (`0 */N * * *`), dus het draait op hele-uur-grenzen deelbaar door N, niet
  exact N uur na de vorige run.
- Zet dit niet te agressief laag — het is iemand anders' website. Elke keer dat de
  container een fetch doet, stuurt hij een `User-Agent` met een contact-adres mee (zie
  `USER_AGENT_CONTACT` in `.env`), zodat afwijkend verkeer altijd naar ons te
  herleiden is.
- Eén mislukte fetch voor een woning blokkeert de andere woningen niet, en de laatst
  bekende goede feed blijft gewoon bediend worden — check `/health` voor de status per
  woning.

### Draaien

```bash
cp config.json.example config.json   # en vul je eigen woning(en) in
cp .env.example .env                 # en vul o.a. USER_AGENT_CONTACT in
docker compose up -d --build
```

Bouw bij voorkeur **direct op de Synology NAS** (via Container Manager, of `docker
compose up -d --build` over SSH) — dan bouwt Docker automatisch voor de juiste
CPU-architectuur van je NAS en hoef je niets te weten over ARM vs. x86. Wil je juist
op een ander apparaat bouwen en dan verplaatsen: het basis-image (`node:20-alpine`)
is multi-arch, dus een cross-build met
`docker buildx build --platform linux/amd64,linux/arm64 -t natuurhuisje-ical .` werkt
ook.

### Health check

`GET /health` geeft per woning de laatste sync-poging, laatste succesvolle sync en
eventuele laatste fout terug, plus een algemene `ok`-vlag. HTTP-status is `200` als
alles ok is, anders `503`.

### Licentie

MIT — zie [`LICENSE`](LICENSE).

---

## EN — English

### What it does

Each configured listing gets its own public feed at `/calendar/<slug>.ics`, plus a
combined feed for all listings at `/calendar/all.ics`. Every booked/blocked period
becomes one "Bezet / Booked" event — guest names, prices, and booking details are
never shown, only the fact that a date range is unavailable. The feed refreshes
itself periodically in the background (every 6 hours by default); HTTP requests are
always served from cache.

### Adding or removing a listing

1. Copy `config.json.example` to `config.json` (this file is gitignored — it's your
   own configuration).
2. Add one object per listing:
   ```json
   {
     "slug": "voorbeeld-huisje",
     "name": "Voorbeeld Vakantiehuisje",
     "houseId": "123456"
   }
   ```
   - `slug`: lowercase letters, digits, and `-` only. Determines the feed URL
     (`/calendar/<slug>.ics`).
   - `name`: free text, used in the calendar name and, in the combined feed, in each
     event's title.
   - `houseId`: the listing's **numeric** ID (see below for how to find it).
3. Restart the container (`docker compose restart`) — `config.json` is only read at
   startup.
4. To remove a listing: delete its object from the array and restart.

### Finding the house ID from a listing URL

Open the vacation home on natuurhuisje.nl. The public listing URL contains the
numeric ID directly in the path:

```
https://www.natuurhuisje.nl/vakantiehuisje/123456
                                            ^^^^^
                                         this number
```

That number (`123456` in this example) is what goes in `houseId`. The app internally
converts this to the double-base64 form the source site expects (see
`DISCOVERY.md`) — no manual encoding needed.

### Subscribing in your calendar app

Once the container is running, each feed is reachable at
`http://<your-nas-or-domain>:3000/calendar/<slug>.ics` (or `.../all.ics` for all
listings combined). Always use "subscribe by URL", **not** a one-off import — import
won't auto-refresh.

- **Google Calendar**: left sidebar → "Other calendars" (+) → "From URL" → paste the
  `.ics` URL.
- **Apple Calendar** (macOS): Calendar app → File → "New Calendar Subscription…" →
  paste the URL.
- **Apple Calendar** (iOS): Settings → Calendar → Accounts → Add Account → Other →
  "Add Subscribed Calendar" → paste the URL.
- **Outlook**: Calendar → "Add calendar" → "Subscribe from web" → paste the URL.

Each client decides its own re-fetch cadence (often every few hours to a day) — you
can't speed that up from our side, only tune how often *this service* re-fetches the
origin (see below).

### Refresh interval tuning & etiquette

- `REFRESH_INTERVAL_HOURS` in `.env` (default `6`) controls how often the service
  itself re-fetches source data from natuurhuisje.nl. This is translated internally
  into a cron schedule (`0 */N * * *`), so it runs on hour-of-day boundaries divisible
  by N, not exactly N hours after the previous run.
- Don't set this too aggressively low — it's someone else's site. Every fetch sends a
  `User-Agent` with a contact address (see `USER_AGENT_CONTACT` in `.env`), so any
  anomalous traffic is traceable back to us.
- One listing's failed fetch never blocks the others, and the last-known-good feed
  keeps being served regardless — check `/health` for per-listing status.

### Running it

```bash
cp config.json.example config.json   # fill in your own listing(s)
cp .env.example .env                 # fill in USER_AGENT_CONTACT etc.
docker compose up -d --build
```

Prefer building **directly on the Synology NAS** (via Container Manager, or `docker
compose up -d --build` over SSH) — Docker then builds natively for your NAS's CPU
architecture and you don't need to think about ARM vs. x86. If you'd rather build
elsewhere and move the image: the base image (`node:20-alpine`) is multi-arch, so a
cross-build with
`docker buildx build --platform linux/amd64,linux/arm64 -t natuurhuisje-ical .` also
works.

### Health check

`GET /health` returns, per listing, the last sync attempt, last successful sync, and
any last error, plus an overall `ok` flag. HTTP status is `200` when everything's ok,
`503` otherwise.

### License

MIT — see [`LICENSE`](LICENSE).
