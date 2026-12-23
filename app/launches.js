/* Rocket launches coming up, from Launch Library 2 (The Space Devs). Pure helpers, tested in tests/launches.test.mjs. */

// Anonymous use is limited to about 15 requests an hour, so the app asks at most once an hour.
// "detailed" is the only mode with webcast links; limit keeps it to about 250 KB, slimmed before it's stored.
export const LAUNCH_URL = 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=8&mode=detailed&hide_recent_previous=true';

const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);

/** The best https webcast: official ones first, then the API's priority (lower first). */
export function pickWebcast(vids) {
  if (!Array.isArray(vids)) return null;
  const ok = vids.filter((v) => v && https(v.url));
  const official = (v) => /^official/i.test((v.type && (v.type.name || v.type)) || '') ? 0 : 1;
  ok.sort((a, b) => official(a) - official(b) || (a.priority ?? 99) - (b.priority ?? 99));
  return ok.length ? ok[0].url : null;
}

/** Keep only what the list shows. Launches with no usable time are dropped. */
export function slimLaunches(reply) {
  const rs = reply && Array.isArray(reply.results) ? reply.results : [];
  return rs.map((r) => {
    const parts = String(r.name || '').split(' | ');
    const net = Date.parse(r.net);
    return {
      id: r.id,
      mission: (r.mission && r.mission.name) || parts[1] || parts[0] || 'Launch',
      rocket: (r.rocket && r.rocket.configuration && r.rocket.configuration.full_name) || parts[0] || '',
      provider: (r.launch_service_provider && r.launch_service_provider.name) || '',
      pad: (r.pad && r.pad.name) || '',
      place: (r.pad && r.pad.location && r.pad.location.name) || '',
      net,
      precision: (r.net_precision && r.net_precision.id) || 1, // 0 second, 1 minute, 2 hour, 3+ coarser (day, month…)
      status: (r.status && r.status.abbrev) || 'TBD',
      live: !!r.webcast_live,
      watch: pickWebcast(r.vid_urls),
    };
  }).filter((l) => Number.isFinite(l.net));
}

const pad2 = (n) => String(n).padStart(2, '0');

/** Countdown text for a launch time: "T-2d 04h", "T-03:12:45", "T+00:04:10". */
export function countdown(net, now) {
  const ms = net - now, s = Math.floor(Math.abs(ms) / 1000), sign = ms >= 0 ? 'T-' : 'T+';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${sign}${d}d ${pad2(h)}h`;
  return `${sign}${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
}

/** Plain-words status, and whether the time is firm enough for a ticking countdown. */
export const STATUS = {
  Go: 'Go', TBC: 'To be confirmed', TBD: 'Date not fixed', Hold: 'On hold', 'In Flight': 'In flight',
  Success: 'Launched', Failure: 'Failed', 'Partial Failure': 'Partly failed',
};
export const statusText = (abbrev) => STATUS[abbrev] || abbrev || 'Date not fixed';
export const firmTime = (l) => l.precision <= 2 && (l.status === 'Go' || l.status === 'TBC' || l.status === 'In Flight' || l.status === 'Hold');
