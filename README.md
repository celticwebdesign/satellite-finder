# Sat Finder

**Use it here: https://satellite-finder.pages.dev** (best on a phone)

Point your phone at the sky and see which satellites are there, labelled over the camera view.
Also: a sky chart of everything overhead now, and the next times the ISS, Tiangong and Hubble pass over
while you can actually see them (sunlit satellite, dark sky).

## How it works

- **Orbits:** CelesTrak's free orbit data (groups `stations` and `visual`, the brightest ~150 satellites; optionally
  `last-30-days`, which includes new Starlink trains). Downloaded at most every 4 hours and kept on the phone, so it works
  offline for a few days. Positions are good to a fraction of a degree for a few days after a download.
- **Maths:** [satellite.js](https://github.com/shashwatak/satellite-js) 7.2.0 (MIT) works out positions, the Sun and Earth's
  shadow. It's copied into `app/vendor/satellite/` (the library's own module files from npm, without its optional WASM
  part, about 170 KB), so the app needs no outside script host.
- **Pointing:** `app/sky.js` turns the phone's compass and tilt into where the camera is looking, and sky directions into
  screen positions. On iPhone, turning follows the motion sensors, which are smooth, and the noisier compass only slowly
  corrects them towards true north, so satellites don't wiggle. Tested in `tests/sky.test.mjs`.
- **Sky map:** tap a dot (or a name in the list) to pick a satellite: it's ringed, its details show under the map, a dotted
  line shows its next 10 minutes, and the camera view's yellow arrow points to it. Tap it again to clear.
- **Camera view:** tap a dot (or put the ring over it) to see what it is; tapping also shows its photo.
- **Photos:** picking a satellite shows a picture of it, or of its type (most of the list is used rocket stages, so those show
  the rocket). They're small copies from Wikimedia Commons, bundled in `app/photos/` with credits in `app/data/photos.json`,
  so no other site learns what you tap. Rebuild or add more with `python3 tools/build_photos.py` (macOS).
- **Tonight:** every pass of the bright satellites you could see from now until dawn (sunlit, dark sky, 10° up, a minute or
  longer). The data has no brightness figures, so the best 8 are picked by rule: the space stations first, then the closest.
  The calculations are in `app/tonight.js`, tested in `tests/tonight.test.mjs`.
- **Cloud cover:** [Open-Meteo](https://open-meteo.com/)'s hourly forecast (no key) beside each pass in the next 7 days,
  downloaded at most hourly.
- **Moon and planets:** on the map and in the camera view, worked out on the phone in `app/planets.js` from JPL's approximate
  orbits. `tests/planets.test.mjs` checks them against NASA's Horizons: all within 0.1° on the dates tried.
- **Lining up the compass:** in the camera view, tap ⚙︎, put the ring on the real Moon (or a bright planet) and tap the button.
- **Red night mode:** a red layer over everything, camera included, so the screen doesn't spoil your night vision.
- **Spotted it:** logs a satellite you've seen, while it's up or for 30 minutes after a pass in the Tonight list. Kept only on the
  phone, so deleting the app or clearing its data loses it.
- **Find a satellite:** searches the bright ones by name, then CelesTrak's whole public catalogue (by name or number), and lists
  the passes you could see in the next 10 days (sunlit, dark sky, at least 10° up, a minute or longer). If its orbit never
  reaches your sky, it says so: Hubble, for example, never rises over Cornwall.
- **Rocket launches:** the next six launches worldwide from [Launch Library 2](https://thespacedevs.com/llapi)
  (The Space Devs, no key), with mission, rocket, provider, pad, status in plain words, a live countdown (only when the
  time is fixed to the hour or better and the status is Go/TBC/Hold), and a link to the webcast (official first, https only).
  Anonymous use allows about 15 requests an hour, so the list is downloaded at most once an hour (`detailed` mode, the only
  one with webcast links, slimmed to about 2.5 KB in localStorage). After a failure or a 429 it keeps showing the saved list
  and waits 15 minutes before trying again. The helpers are in `app/launches.js`, tested in `tests/launches.test.mjs`.
- **Visible or not:** a satellite shows as visible when it's sunlit and the Sun is more than 6° below your horizon.
  Best viewing is within about two hours of dusk or dawn.

## Run it

```bash
cd app && python3 -m http.server 8769
```

Or use the `satellite-finder` entry in `.claude/launch.json`. On a computer you get the sky chart and pass list.

**The camera view needs a phone and an https address**: browsers only allow the camera and compass on secure pages
(localhost counts, but only on the computer itself). So try the camera view on the Cloudflare site.

## Put it online (Cloudflare Pages)

Connect this repo with production branch `master`, no framework preset, an empty build command and `app` as the build
output directory. Every push to `master` then redeploys the site. Security and cache headers are in `app/_headers`.

## Alerts (the helper in `worker/`)

A phone can't be woken by a web page that's closed, so a small Cloudflare Worker sends the alerts. Every 5 minutes it checks the
launches people have picked and sends a notification about an hour before lift-off, following any delay (it alerts again if a
launch slips by 45 minutes or more after the first alert). It re-reads Launch Library at most every 15 minutes near a launch,
hourly otherwise, and falls back on the last known times. It makes its own sending key on its first run, so there are no secrets
to set up. For each phone it stores the push address and keys and the launches picked, and deletes them when the last bell is off.

It runs at https://satellite-finder-alerts.green-math-3622.workers.dev (opening that shows whether it's ready).

Set-up, once (done): in Cloudflare create a **Worker** (not Pages) from this repo, named `satellite-finder-alerts`, with root directory
`worker`, no build command and `npx wrangler deploy` as the deploy command. Then put its address in `HELPER` in `app/alerts.js`
and in `connect-src` in `app/_headers`. Until then the bells are hidden.

The **Your alerts** card in the app lists everything picked, with a button to turn each one off and one to send a test.

Satellite passes: the phone works out the times for up to 5 followed satellites and sends only those, never the location; the
helper alerts about 15 minutes before each. Times are for the next 10 days, so the app needs opening about once a week.

On an iPhone, alerts only work once the app is on the Home Screen and opened from there.

## Using it on a phone

1. Tap **Point at the sky**. On iPhone, allow Motion & Orientation, then the camera and location.
2. Hold the phone up. Dots are satellites: **yellow** should be visible, **white** is sunlit but the sky's too bright,
   **blue** is in Earth's shadow. Put the ring over a dot to see what it is.
3. A yellow arrow points to the ISS (or a satellite you tapped in the list) when it's up but off-screen.
4. If the labels sit a little left or right of where they should be, tap ⚙︎ and use **Compass nudge**.
   **Camera view width** fixes labels that drift apart as you pan (phones differ).

Phone compasses are often 5–15° out, especially near metal, cars or speakers. Wave the phone in a figure of eight to recalibrate.

## Tests

```bash
node tests/sky.test.mjs
node tests/launches.test.mjs
node tests/photos.test.mjs
node tests/alerts.test.mjs
node tests/planets.test.mjs
node tests/tonight.test.mjs
```

## Data use

CelesTrak asks apps not to download the same group more than once every 2 hours; the app caches for 4. Your location is kept on
the phone, rounded to about 100 m. The only place it's sent is Open-Meteo, for the cloud forecast, rounded to 0.1° (about 10 km).
Place search sends Open-Meteo the town you type.

## Licence

[MIT](LICENSE). The bundled satellite.js has its own MIT licence, in `app/vendor/satellite/LICENSE.txt`.
The pictures in `app/photos/` are not covered by it: each keeps its own licence, listed in `app/data/photos.json`.
