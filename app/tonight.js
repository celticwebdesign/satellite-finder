/* Tonight's viewing: when it's dark, which passes are the best, how cloudy it'll be, and the list of satellites you've spotted.
   No page or network code in here, so it's tested on its own (tests/tonight.test.mjs). */
const MIN = 60e3, HOUR = 3600e3;
export const DARK = -6; // the Sun this many degrees down: dark enough to see bright satellites

/** The night we're in, or the next one: { from, to, now: already dark }. Null if it doesn't get dark in the next 24 hours. */
export function nightWindow(now, sunEl) {
  const dark = (t) => sunEl(t) < DARK;
  const change = (t, end, want) => { // the first time darkness becomes `want`
    for (; t < end; t += 5 * MIN) {
      if (dark(t + 5 * MIN) !== want) continue;
      let a = t, b = t + 5 * MIN;
      while (b - a > 5000) { const m = (a + b) / 2; if (dark(m) === want) b = m; else a = m; }
      return b;
    }
    return null;
  };
  const already = dark(now), from = already ? now : change(now, now + 24 * HOUR, true);
  if (from === null) return null;
  return { from, to: change(from, from + 24 * HOUR, false) ?? from + 24 * HOUR, now: already };
}

/** Put passes in order of how good they should be: the space stations (by far the brightest), then the closest, as closer usually means brighter.
    Pieces docked together make the same pass, so they're listed once. Each pass is { s, vis: { from, maxEl, range } }. */
export function bestPasses(passes, stations) {
  const rank = [...passes].sort((a, b) => !!stations[b.s.id] - !!stations[a.s.id] || a.vis.range - b.vis.range), kept = [];
  for (const p of rank) if (!kept.some((k) => Math.abs(k.vis.from - p.vis.from) < 20e3 && Math.abs(k.vis.maxEl - p.vis.maxEl) < 1 && Math.abs(k.vis.range - p.vis.range) < 20)) kept.push(p);
  return kept;
}

/** Sent rounded to about 10 km: plenty for cloud, and it doesn't say where you live. */
export const cloudKey = (loc) => `${loc.lat.toFixed(1)},${loc.lon.toFixed(1)}`;
export const cloudURL = (loc) => { const [lat, lon] = cloudKey(loc).split(','); return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=cloud_cover&timeformat=unixtime&forecast_days=7`; };
/** Open-Meteo's reply, slimmed to { start, cover: [% each hour] }. */
export function slimCloud(r) {
  const h = r && r.hourly;
  if (!h || !Array.isArray(h.time) || !h.time.length || !Array.isArray(h.cloud_cover)) throw new Error('unexpected forecast');
  return { start: h.time[0] * 1000, cover: h.cloud_cover };
}
/** Cloud cover in % at a time, or null when the forecast doesn't reach it. */
export function cloudAt(c, t) {
  const v = c && c.cover[Math.round((t - c.start) / HOUR)];
  return Number.isFinite(v) ? v : null;
}
export const cloudText = (v) => (v === null ? '' : `${v <= 25 ? '✨ Clear' : v <= 60 ? '⛅ Some cloud' : '☁️ Cloudy'} (${Math.round(v)}%)`);

const SAME = 20 * MIN, MAX_LOG = 500;
export const justSpotted = (log, id, now) => log.some((x) => x.id === id && now - x.t < SAME);
/** Newest first. Tapping twice during one pass counts once. */
export const addSpotted = (log, s, now, place) => (justSpotted(log, s.id, now) ? log : [{ id: s.id, name: s.name, t: now, place }, ...log].slice(0, MAX_LOG));
