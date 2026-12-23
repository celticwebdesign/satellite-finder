# Sat Finder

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
```

## Data use

CelesTrak asks apps not to download the same group more than once every 2 hours; the app caches for 4. Your location is
rounded to about 100 m, kept only on the phone, and never sent anywhere (place search sends only the town you type to Open-Meteo).

## Licence

[MIT](LICENSE). The bundled satellite.js has its own MIT licence, in `app/vendor/satellite/LICENSE.txt`.
The pictures in `app/photos/` are not covered by it: each keeps its own licence, listed in `app/data/photos.json`.
