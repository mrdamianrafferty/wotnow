# Weather-first app: proposal

Status: draft for decision. **Decided 2026-12-21: new repo, name to be confirmed.** Prototype: `prototypes/weather-first/beaufort-scene.html` (draft PR #290), live preview at https://weather-first-prototype.vercel.app

## 1. What it is

A weather app that tells you the weather the way a person would, and shows it as a pencil drawing instead of charts.

- Illustrated rather than instrumented. Conversational rather than numerical. Playful rather than sarcastic. Simple by default, precise readings a tap away.
- Describe, never advise. It says what the weather is like, not what you should do about it. Activity-first presentation stays in Go Daisy.
- English and Spanish at launch.
- One scene per moment: a cottage, trees, a walker, sky, sun and moon, all driven by the forecast. Scrub through the day and the week; the details ledger underneath has the numbers in plain words.

### Positioning

**Lovely by default. Detailed when you need it.**

The appeal is to people who find conventional weather apps overwhelming, without giving up the sophisticated weather and marine data already built for Go Daisy. The default view is the illustrated scene and one plain sentence; the depth sits a tap away in the details ledger and, later, in Pro layers.

What this means in practice:

- The default screen never shows a chart or a bare number you have to interpret.
- Every number has a plain-words version first, and the precise reading one tap behind it (as the ledger does today).
- Marine and tide data from Go Daisy (waves, swell, tides, sea temperature) come in as extra ledger sections for coastal places, described in the same plain voice. They are the natural first Pro layer, since they are the depth most weather apps lack. Which supplier and which parts of the existing marine pipeline can be reused is to be checked when the repo starts.
- Keep "describe, never advise" for the marine sections too: say what the sea is like, not whether to go out in it.

## 2. Name and home

**Decided 2026-12-22: the name is wevva**, in a new private repo `mrdamianrafferty/wevva`. Availability of the name is **unchecked** (App Store, domains, trademarks); do that before any store or domain work. The options below are kept for the record.

| Option | For | Against |
|---|---|---|
| Daisy Weather | Sits in the family, easy to find, easy to explain | Generic; competes with Go Daisy's own weather |
| Pencil Sky | Describes the look, memorable | Says nothing about the sentences |
| Fair Weather | Warm, plain English | Crowded search term; harder in Spanish |
| Little Weather | Friendly, matches the tone | Vague |

Recommendation: **a new repo**, not a folder in WotNow. It is a different product with its own release rhythm, store listing and bundle ID, and the Go Daisy repo already carries a large Next.js app. Share the weather logic by copying the sentence engine and its tests in at first, and extract a package later only if both apps keep changing it.

Bundle ID, store name and domain follow the name. Suggested pattern: `io.godaisy.<name>` if it is meant to read as part of the family, a fresh reverse-domain if not.

## 3. Stack

Vite, React and TypeScript, wrapped with Capacitor. This is the Fly Cast Coach stack, so the build, signing, Xcode Cloud and TestFlight steps are already known (and its `npm run ios` lesson applies: always rebuild the web bundle before archiving).

Why not Next.js like the Daisy apps: the app is a static client with no pages to render on a server, it needs to work offline, and a static bundle is simpler to wrap. Server work is limited to one small forecast proxy (below).

Structure, replacing the single HTML file:

- `engine/`: sentences, summaries, outfit, plain-wording helpers, moon phase. Pure functions with tests. Starts from `lib/godaisy/weather/sentence.ts` and its 29 tests.
- `scene/`: the SVG scene as components, with the weather to visuals mapping (the `params()` curve tables) separated from the drawing. Characters, outfits, animals, pencil look as pieces.
- `data/`: provider interface, caching, places.
- `ui/`: scrubber, week strip, ledger, place picker.
- `i18n/`: en and es strings in one place, so a translator can review them without reading code.

## 4. Weather data

Both providers are already available to us. Neither should be called straight from the app, for three reasons:

1. **The Open-Meteo paid plan uses an API key.** A key inside an app bundle or web page can be copied by anyone.
2. **MET Norway asks every client to identify itself with a User-Agent and to respect its cache headers.** Browsers cannot set the User-Agent, and a web view is a browser.
3. A proxy gives one place to cache and one place to switch providers.

### Forecast proxy

A single endpoint, for example `/api/forecast?lat=&lon=`, deployed on Vercel:

- Rounds the position to about 1 km (two decimals). The app already does this, so cached answers are shared across nearby people and nothing precise is sent.
- Caches by grid cell for 15 to 30 minutes, using the runtime cache. This cuts provider calls sharply and keeps cost flat as users grow.
- Calls **Open-Meteo through the paid customer host with the API key** as the primary source. Falls back to **MET Norway** if Open-Meteo errors or is rate-limited.
- Returns one normalised shape (hourly temperature, cloud, precipitation, snow, weather code, wind, direction, gusts, UV, plus daily sunrise and sunset), so the app never knows which provider answered.
- Sends the User-Agent and honours `Expires` / `If-Modified-Since` for MET Norway.
- Logs no positions.

The app keeps its own on-device cache (30 minutes, last good forecast shown when offline) as it does in the prototype.

### Gaps to handle in the normaliser (MET Norway)

- It has no air quality, so the air section would simply not appear on fallback.
- Weather codes are symbol names, not WMO codes; map them to the same internal kinds (rain, snow, storm, fog, clear).
- Sunrise and sunset come from a separate MET endpoint, or can be computed locally from latitude, longitude and date.
- Attribution is required (CC BY 4.0). Put it in an About screen and the store notes.

### Supplier layer in the prototype (done)

The prototype already runs both suppliers behind one shape, as the proxy will. Open-Meteo first, MET Norway if it fails; `?src=met` forces MET Norway. The MET normaliser fills the gaps like this:

- Hourly values are interpolated from MET's mixed hourly and six-hourly series; rain is spread over each step.
- Symbol codes map to the same weather kinds (clear, cloud, fog, rain, sleet, snow, storm).
- Sunrise and sunset are computed locally and match Open-Meteo to the minute.
- Gusts and UV are **estimates** (MET's forecast has no gusts; UV is clear-sky UV thinned by cloud).
- MET has no past hours, so earlier hours today repeat the current hour.
- Air quality only appears when Open-Meteo answered.

Spot checks against Open-Meteo for the same place showed the same weather pattern with ordinary model differences (a few degrees, wind and cloud differing in places).

### Free and Pro tiers (direction, 2026-12-22)

Likely split: the **free tier runs on MET Norway** (free, attribution only) and **Pro uses Open-Meteo and possibly other suppliers**. The proxy chooses the supplier from the person's entitlement, with the other as a fallback for resilience. What this means for the design:

- Free must stand on its own: the scene, sentences, week and ledger all work on MET data (checked in the prototype).
- Pro's value is whatever MET cannot give: air quality, real gusts and UV, past hours today, longer or finer forecasts, and later extras the paid Open-Meteo plan covers (flood, marine, ensemble). Do not make free feel broken: estimates are labelled, not hidden.
- Entitlement is checked on the server (RevenueCat, as in the other apps), never trusted from the app.
- Call volume matters most on the free tier, which is why the 1 km grid cache sits in front of MET Norway first.
- Other suppliers slot in as one more function returning the same shape, as MET does today.

### Marine data and tides (prototype, 2026-12-22)

For coastal places the scene becomes a beach and the details gain a Sea section. What it uses and what it implies:

- **Waves and sea temperature:** Open-Meteo's marine API (wave height, period and direction, sea surface temperature, sea level), the same paid plan. The prototype asks for it per place and caches it for 30 minutes.
- **What counts as coastal:** the marine grid returns a point within 0.3 degrees (about 30 km) for the Sea section, and within 0.2 degrees (about 15 to 20 km) for the beach scene. It is a data test, not coastline geometry, so estuaries, bays and fjords can go either way and lakes never qualify. Worth a proper test across a spread of real places before launch.
- **Tides:** the prototype ships one fixed eight-day WorldTides snapshot for Colunga's exact coordinate, which stops being valid around 29 December 2026. It makes no live calls. Every other place falls back on the coarse model sea level, which is good enough for rising or falling but not for exact times. The real app must not call WorldTides per user or per place; see "One tide cache for all our apps" below.
- **WorldTides licence:** the service's own terms say the data must not be used where anyone could come to harm, navigation included. The app already describes rather than advises, and the tide tag and Sea section should carry a plain "not for navigation" line. Still to read before launch: whether the terms allow storing predictions and serving them to many users and to several apps.
- **The API key stays on the server.** Nothing in the prototype contains a key.
- **Spring and neap tides** are worked out on the device from the moon phase, so they cost nothing.
- **Not planned:** onshore and offshore wind. It needs the shoreline's facing direction per place, which means coastline data or hand entry, for one extra word.

### One tide cache for all our apps

There is already one shared cache, and the cheapest plan is to use it properly, not to build another. The `tide_cache` table lives in the shared Supabase project (migration `20251122000000_create_tide_cache.sql`). One function, `fetchWorldTides`, fills it. A copy sits in WotNow (Go Daisy) and another in `godaisy-core` (the Findr ingest). The weather-first app should call the same function and read the same table, so a tide is bought from WorldTides once and every app reuses it.

**What the code does today (read 2026-12-22, nothing changed)**

- **Key:** latitude and longitude rounded to 3 decimals (about 110 m), plus today's date, with a 24-hour life.
- **Findr** calls it once per coastal grid cell (about 324 cells on the 0.25° grid, roughly 28 km), using the cell's anchor point. That is already coarse. Its cost was about 7,600 credits a month.
- **A fix is written but not merged.** Branch `fix/worldtides-weekly-refresh` in `godaisy-core` (commit `a5b1254`) adds a `refreshDays` option: fetch the window plus a week, reuse the row for a week, and drop past extremes on read. Its message puts the Findr ingest at about 2 credits per cell per week instead of about 1 a day. It is on origin but not in `origin/main`, and WotNow's copy of the function does not have it.
- **Go Daisy's `/api/tides`** passes the user's exact coordinates, so each place gets its own row and its own call every day. Go Daisy's `/api/unified-weather` keys its in-memory tide cache by coastal rectangle where it has one. I have not traced which coordinates it then sends to WorldTides.

**Where the waste is**

1. Go Daisy refetches every place every day, for data that can be predicted years ahead.
2. Places a few kilometres apart each buy their own copy of nearly identical tide times.
3. Two copies of the function mean the weekly fix reaches only one app.
4. The in-memory caches reset with each serverless instance, so the same tide can be bought again on a cold start. The database table is the cache that counts.

**Plan, in order of saving**

1. **Merge the weekly refresh** into `godaisy-core` and port the same `refreshDays` logic to WotNow's copy. The largest saving, and the code already exists.
2. **Snap every caller to the coastal grid cell** before it calls `fetchWorldTides`: use the 0.25° cell's anchor point as the key. Go Daisy's `/api/tides` then shares rows with Findr and with weather-first, and a place never needs its own row. Where a bay or estuary differs from its neighbours, allow a finer override for that cell only.
3. **Use one copy of the function.** Move it into `godaisy-core` and have WotNow and weather-first import it, so a fix lands once.
4. **Read before you buy.** Check the table first, fetch only on a miss, and never let a client send an arbitrary coordinate. If a fetch fails or a cell has no data, use the Open-Meteo sea level and mark the tide approximate, and do not retry in a loop.
5. **Cache failures briefly.** If WorldTides returns nothing for a cell (inland, or an unsupported area), store that for a week so repeat requests do not each pay for a miss.
6. **Fetch only what is shown.** Eight days covers the week strip. Request half-hourly heights only if the scene needs them; extremes alone are enough for the tag and the Sea sentence, and they are the smaller response. The prototype's curve uses heights, so decide before building.
7. **Let usage decide the list.** Only cells someone has opened get fetched; the Findr ingest keeps its own list. Review spend by cell once a month and drop cells nobody opens.

**Keeping bots from spending credits**

What costs money is a cache miss, not a page view, so the controls sit on the miss path:

1. **Only known coastal cells can be fetched.** A request snaps to its grid cell, and a cell not on the coastal list never triggers a WorldTides call.
2. **The public route reads from `tide_cache` and does not buy.** Purchases happen in the server-side ingest or a protected fill route only.
3. **Rate limit per IP** on any route that can still miss.
4. **If a request looks automated, serve the last cached value and never fetch.** Use Vercel's bot detection (BotID) or a firewall rule to decide, and only on the route that could miss. The page is never refused. Tide predictions do not go stale the way a forecast does, so an older row is still correct for the times it covers. Serve the newest row for that cell, trimmed to the times still ahead. If the row has run out or the cell has none, return the Open-Meteo sea level marked approximate. Do not fetch for the suspected bot in either case.
5. **No blanket challenge.** A site-wide bot challenge breaks our own server-to-server calls, crons, uptime checks and link previews unless each has a bypass, so use detection on the tide route and not a challenge page.

User-agent matching alone is not enough, since a bot can send any browser string.

**Expected cost.** Calls follow the number of coastal cells in use, at about two credits per cell per week, and not users, places or apps. For scale, the Findr ingest's 324 cells at that rate is roughly 650 credits a week, compared with about 7,600 a month at the old daily rate. Go Daisy and weather-first add only cells that Findr does not already cover. Please confirm these figures against the WorldTides dashboard before quoting them.

**Care when changing keys.** A new key means old fine-grained rows expire and the first request in each cell misses once. The shared database needs explicit grants on anything a migration creates, so any new table or column carries its own. Go Daisy and Findr both depend on this table, so test both before merging.

**Still to check.** The WorldTides terms on storing predictions and serving them to many users and apps; whether Rise Daisy or Grewp call tides anywhere (I have not looked); and which coordinates Go Daisy's `/api/unified-weather` sends.

### Other data calls

- Place search uses Open-Meteo geocoding, which the paid plan covers. Search text is the only thing sent, never the saved places list.
- Air quality uses the same plan, through the proxy.
- Moon phase, sun and moon arcs are computed on the device.

To confirm before building: the plan's monthly call limit against projected use with caching, and whether the plan permits use in a distributed app (it should, being a commercial plan, but read the terms).

## 5. What is already done, and what the rebuild means

Done in the prototype and worth keeping exactly: the sentence engine, the Beaufort wind scene and tuning, characters (person, panda, frog, with a hidden comb-over gent), outfits by temperature and rain, weather layers, day ribbon and scrubber, sun and moon arcs, moon face and harvest moon, washing line, cat, birds and bats, midnight full-moon werewolf, the plain-words details ledger, place search with saved places and caching.

Also done since: the **beach scene** for coastal places (sea driven by the marine Beaufort sea states, sailing boats that run downwind at wind speed, a fishing boat that pitches and heaves with wave height, a tide that moves the waterline and uncovers rocks, the moon rising from the sea with a light path, and a mermaid in place of the werewolf), a plain wave word in the scrubber, a tide tag, and a wind arrow in the details.

The rebuild is a port, not a redesign. The risky part is keeping the feel (timings, curves, the pencil look) identical, so the first milestone is visual parity checked side by side with the prototype, not new features.

## 6. Plan

| Step | What | Rough size |
|---|---|---|
| 0 | Decide name, bundle ID, repo; check availability | a day of decisions |
| 1 | Repo, stack, CI, engine package with tests, i18n scaffold | 1 to 2 days |
| 2 | Forecast proxy with caching and MET fallback, normaliser tests | 1 to 2 days |
| 3 | Port the scene and characters; side-by-side parity check | 3 to 5 days |
| 4 | Port scrubber, week strip, ledger, place picker | 2 to 3 days |
| 5 | Capacitor wrap, icon, splash, privacy answers, TestFlight | 1 to 2 days |
| 6 | Spanish review by a native speaker; accessibility pass (reduced motion, text sizes, screen reader text for the scene) | 2 days plus reviewer time |

Estimates assume focused work and are for a first TestFlight build, not launch.

## 7. Risks and open questions

- **Performance on phones.** The scene has about 1,800 SVG elements and over 300 running animations. Desktop measurements show no slowdown, but a mid-range phone is the real test. Mitigation: pause everything while dragging (done), reduce animation count on low-power devices, respect reduced-motion.
- **Spanish.** Clock phrasing and the plain wording need a native reviewer, including the new sea, tide and wave words.
- **Tide data cost and licence.** WorldTides is paid per call and not for navigation. With the shared coastal-grid cache above, cost follows the number of coastal cells in use, not users. Read the terms on storing and re-serving predictions before launch, and add the "not for navigation" line.
- **Provider terms and limits.** See section 4.
- **Positioning.** Weather is crowded. The bet is that a calm, illustrated, plain-language app is different enough. A short test with real users on the preview link before step 3 would de-risk this cheaply.
- **Monetisation** is not decided here: one-off price, a small tip jar (as in Go Daisy), or free with a paid tier are all possible. It affects the Open-Meteo plan sizing and the store listing, so decide before step 5.

## 8. Decisions needed from you

1. ~~Name~~: decided, wevva. Still to do: check App Store, domain and trademark availability.
2. ~~New repo or a folder in an existing one~~: decided, new repo.
3. Bundle ID pattern.
4. Monetisation direction.
5. Whether to run a short round of real-user feedback on the preview link first.
