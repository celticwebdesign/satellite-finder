/* Sat Finder: point the phone at the sky, see the satellites; plus a sky chart and the next visible passes. */
import * as sat from './vendor/satellite/index.js';
import * as S from './sky.js?v=5';
import * as L from './launches.js?v=1';
import * as A from './alerts.js?v=4';
import * as T from './tonight.js?v=1';
import { bodies } from './planets.js?v=1';
import { photoFor, isRocketBody } from './photos.js?v=1';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const R2D = 180 / Math.PI, D2R = Math.PI / 180, AU_KM = 149597870.7;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(`sf:${k}`)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`sf:${k}`, JSON.stringify(v)); return true; } catch { return false; } },
};

/* ------------------------------------------------------------------ orbit data */
// CelesTrak asks apps not to re-download a group more often than every 2 hours.
const FRESH_MS = 4 * 3600e3;
const GROUPS = ['stations', 'visual'];
const PASS_IDS = { 25544: 'ISS', 48274: 'Tiangong', 20580: 'Hubble' };
const NICE = { 25544: 'ISS (space station)', 48274: 'Tiangong (Chinese space station)', 20580: 'Hubble telescope' };

async function fetchJSON(url, timeout = 20000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`${r.status} from ${url}`);
    const text = await r.text();
    return JSON.parse(text); // CelesTrak answers errors in plain text, which fails here
  } finally { clearTimeout(t); }
}
const slimOrbit = ({ OBJECT_NAME, OBJECT_ID, EPOCH, MEAN_MOTION, ECCENTRICITY, INCLINATION, RA_OF_ASC_NODE, ARG_OF_PERICENTER, MEAN_ANOMALY,
  EPHEMERIS_TYPE, CLASSIFICATION_TYPE, NORAD_CAT_ID, ELEMENT_SET_NO, REV_AT_EPOCH, BSTAR, MEAN_MOTION_DOT, MEAN_MOTION_DDOT }) =>
  ({ OBJECT_NAME, OBJECT_ID, EPOCH, MEAN_MOTION, ECCENTRICITY, INCLINATION, RA_OF_ASC_NODE, ARG_OF_PERICENTER, MEAN_ANOMALY,
    EPHEMERIS_TYPE, CLASSIFICATION_TYPE, NORAD_CAT_ID, ELEMENT_SET_NO, REV_AT_EPOCH, BSTAR, MEAN_MOTION_DOT, MEAN_MOTION_DDOT });
/** A satellite ready to use, from its orbit record. Null if the record is bad. */
function makeSat(o, group) {
  try {
    const rec = sat.json2satrec(o);
    return rec.error ? null : { id: o.NORAD_CAT_ID, raw: String(o.OBJECT_NAME), name: NICE[o.NORAD_CAT_ID] || tidy(o.OBJECT_NAME), rec, group,
      tilt: +o.INCLINATION, orbit: o };
  } catch { return null; }
}
async function loadGroup(g) {
  const cached = store.get(`g:${g}`);
  if (cached && Date.now() - cached.t < FRESH_MS) return cached;
  try {
    const data = await fetchJSON(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(g)}&FORMAT=json`);
    if (!Array.isArray(data)) throw new Error('unexpected reply');
    const slim = data.map(slimOrbit);
    const entry = { t: Date.now(), data: slim };
    store.set(`g:${g}`, entry);
    return entry;
  } catch (e) {
    console.warn(g, e);
    return cached ? { ...cached, stale: true } : { t: 0, data: [], failed: true };
  }
}

const st = { loc: store.get('loc'), sats: [], now: [], sky: [], sun: null, selected: null, passes: null, dataT: 0,
  nudge: store.get('nudge') || 0, fov: store.get('fov') || 64, basis: null, compass: null };

async function loadSats() {
  const groups = [...GROUPS, ...($('#grpRecent').checked ? ['last-30-days'] : [])];
  const res = await Promise.all(groups.map(loadGroup));
  const seen = new Set(), sats = [];
  res.forEach((r, i) => {
    for (const o of r.data) {
      if (seen.has(o.NORAD_CAT_ID)) continue;
      seen.add(o.NORAD_CAT_ID);
      const x = makeSat(o, groups[i]); if (x) sats.push(x);
    }
  });
  for (const o of await followedOrbits(seen)) { const x = makeSat(o, 'followed'); if (x) sats.push(x); }
  st.sats = sats;
  const ok = res.filter((r) => r.t);
  st.dataT = ok.length ? Math.min(...ok.map((r) => r.t)) : 0;
  const failed = res.some((r) => r.failed || r.stale);
  $('#dataNote').textContent = !st.dataT ? 'Couldn’t download orbit data. Check your connection and reload.'
    : `${sats.length} satellites. Orbits downloaded ${ago(st.dataT)}${failed ? ' (couldn’t refresh just now)' : ''}.`;
}
const tidy = (n) => String(n).replace(/\s+/g, ' ').trim().replace(/\b([A-Z])([A-Z]+)\b/g, (m, a, b) => (m.length > 4 ? a + b.toLowerCase() : m));
const ago = (t) => { const m = (Date.now() - t) / 60e3; return m < 2 ? 'just now' : m < 120 ? `${Math.round(m)} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

/* ------------------------------------------------------------------ positions */
const observer = () => ({ latitude: st.loc.lat * D2R, longitude: st.loc.lon * D2R, height: 0.05 });

function sunAt(date, obs, gmst) {
  const rsun = sat.sunPos(sat.jday(date)).rsun; // ECI, AU
  const ecf = sat.eciToEcf({ x: rsun.x * AU_KM, y: rsun.y * AU_KM, z: rsun.z * AU_KM }, gmst);
  return { rsun, el: sat.ecfToLookAngles(obs, ecf).elevation * R2D };
}

/** Where one satellite is from here at a time. Null if the orbit can't be worked out. */
function look(s, date, obs, gmst, sun) {
  const pv = sat.propagate(s.rec, date);
  if (!pv || !pv.position || !Number.isFinite(pv.position.x)) return null;
  const la = sat.ecfToLookAngles(obs, sat.eciToEcf(pv.position, gmst));
  return { az: la.azimuth * R2D, el: la.elevation * R2D, range: la.rangeSat, eci: pv.position,
    lit: sun ? sat.shadowFraction(sun.rsun, pv.position) < 0.5 : null };
}

function computeNow() {
  if (!st.loc) return;
  st.sky = bodies(Date.now(), st.loc.lat, st.loc.lon).map((b) => ({ ...b, id: `sky:${b.name}` }));
  if (!st.sats.length) return;
  const date = new Date(), obs = observer(), gmst = sat.gstime(date);
  const sun = (st.sun = sunAt(date, obs, gmst));
  const out = [];
  for (const s of st.sats) {
    const l = look(s, date, obs, gmst, sun);
    if (!l || l.el < -3) continue;
    l.status = !l.lit ? 'dim' : sun.el < -6 ? 'vis' : 'lit';
    l.height = sat.eciToGeodetic(l.eci, gmst).height;
    out.push({ s, ...l });
  }
  out.sort((a, b) => b.el - a.el);
  st.now = out;
}

const MOON = '#f4efdc', PLANET = '#ff9d6e';
const bodyCol = (b) => (b.name === 'Moon' ? MOON : PLANET);
const bodyUp = (id) => st.sky.find((b) => b.id === id && b.el > 0);
const bodyNote = (b) => (b.name === 'Moon' ? `The ${b.phase}, ${Math.round(b.lit)}% lit`
  : b.fromSun < 12 ? 'Planet. Too close to the Sun to see: don’t look for it' : st.sun && st.sun.el > -4 ? 'Planet. The sky is too bright to see it now' : 'Planet. Looks like a bright star that doesn’t move');

/* ------------------------------------------------------------------ passes */
/** When a satellite passes over, and the part of each pass you could see (it's sunlit and the sky is dark). */
const passesOf = (s, days) => passesBetween(s, Date.now(), Date.now() + days * 86400e3);
function passesBetween(s, start, end, step = 30000) {
  const obs = observer();
  const elAt = (t) => { const d = new Date(t); const l = look(s, d, obs, sat.gstime(d), null); return l ? l.el : -90; };
  return S.findPasses(elAt, start, end, { minEl: 10, step }).map((p) => {
    let vis = null;
    for (let t = p.rise; t <= p.set; t += 15000) {
      const d = new Date(t), gmst = sat.gstime(d), sun = sunAt(d, obs, gmst), l = look(s, d, obs, gmst, sun);
      if (l && l.lit && sun.el < -6) {
        if (!vis) vis = { from: t, fromAz: l.az, maxEl: l.el, to: t, toAz: l.az, range: l.range };
        vis.to = t; vis.toAz = l.az; vis.maxEl = Math.max(vis.maxEl, l.el); vis.range = Math.min(vis.range, l.range);
      }
    }
    if (vis && vis.to - vis.from < 60e3) vis = null; // a few seconds isn't worth going outside for
    return { s, ...p, vis };
  });
}
function computePasses() {
  if (!st.loc || !st.sats.length) return;
  st.passes = st.sats.filter((x) => PASS_IDS[x.id]).flatMap((s) => passesOf(s, 3)).filter((p) => p.vis).sort((a, b) => a.vis.from - b.vis.from);
}

/* ------------------------------------------------------------------ tonight */
const HOUR = 3600e3, SPOT_AFTER = 30 * 60e3, TOP = 8; // you can still log a pass for half an hour after it ends
let tonight = null, tonightRun = 0, tonightAll = false, cloud = null;
/** Every bright satellite's passes until dawn. Worked out a few at a time, so the page doesn't freeze. */
async function computeTonight() {
  const run = ++tonightRun;
  if (!st.loc || !st.sats.length) return;
  const obs = observer(), sunEl = (t) => { const d = new Date(t); return sunAt(d, obs, sat.gstime(d)).el; };
  const night = T.nightWindow(Date.now(), sunEl);
  tonight = { night, list: null }; renderTonight();
  if (!night) return;
  const start = night.now ? night.from - SPOT_AFTER : night.from, list = [];
  let t0 = performance.now();
  for (const s of st.sats) {
    if (s.group !== 'visual' && s.group !== 'followed' && !PASS_IDS[s.id]) continue;
    list.push(...passesBetween(s, start, night.to, 60000).filter((p) => p.vis));
    if (performance.now() - t0 > 24) { await new Promise((go) => { setTimeout(go, 0); }); if (run !== tonightRun) return; t0 = performance.now(); }
  }
  tonight.list = T.bestPasses(list, PASS_IDS);
  renderTonight();
}
const cloudTag = (t) => { const c = T.cloudText(T.cloudAt(cloud, t)); return c && `<span class="sub">${c}</span>`; };
let tonightShown = '';
function renderTonight() {
  const now = Date.now(), n = tonight && tonight.night;
  let note = !st.loc ? 'Set your location in Settings to see tonight’s passes.' : !tonight ? 'Working it out…' : !n ? 'It doesn’t get dark enough here in the next 24 hours.' : '', html = '';
  if (n) {
    note = `Dark ${n.now ? 'now, until' : `from ${fmtTime(n.from)} to`} ${fmtTime(n.to)}. `;
    const left = tonight.list && tonight.list.filter((p) => p.vis.to > now - SPOT_AFTER);
    if (!left) note += 'Working out the passes…';
    else {
      const show = (tonightAll ? left : left.slice(0, TOP)).slice().sort((a, b) => a.vis.from - b.vis.from), log = getLog();
      note += left.length ? `${left.length} pass${left.length === 1 ? '' : 'es'} you could see${left.length > TOP && !tonightAll ? `. These ${TOP} should be the best` : ''}, if the sky is clear.` : 'No more passes you could see before dawn.';
      html = show.map((p) => `<li><span><span class="name">${esc(p.s.name)}</span>${p.vis.from <= now && p.vis.to >= now ? '<span class="tag vis">now</span>' : ''}
          <span class="sub">${isRocketBody(p.s.raw) ? 'Used rocket stage. ' : ''}${S.compass(p.vis.fromAz)} → ${S.compass(p.vis.toAz)}, up to ${Math.round(p.vis.maxEl)}°</span>${p.vis.from <= now ? spotHTML(p.s, log, now) : ''}</span>
        <span class="right">${fmtTime(p.vis.from)}<span class="sub">until ${fmtTime(p.vis.to)}</span>${cloudTag(p.vis.from)}</span></li>`).join('');
      $('#tonightMore').hidden = left.length <= TOP; $('#tonightMore').textContent = tonightAll ? 'Show only the best' : `Show all ${left.length}`;
    }
  }
  if (!html) $('#tonightMore').hidden = true;
  $('#tonightNote').textContent = note;
  if (html !== tonightShown) { tonightShown = html; $('#tonightList').innerHTML = html; } // left alone between changes, so buttons don't move under a finger
}
async function loadCloud() {
  if (!st.loc) return;
  const key = T.cloudKey(st.loc), saved = store.get('cloud'), ours = saved && saved.key === key ? saved : null;
  cloud = ours && Date.now() - ours.t < 12 * HOUR ? ours : null;
  if (!ours || Date.now() - ours.t > HOUR) {
    try { const c = { ...T.slimCloud(await fetchJSON(T.cloudURL(st.loc))), t: Date.now(), key }; if (key !== T.cloudKey(st.loc)) return; cloud = c; store.set('cloud', c); }
    catch (e) { console.warn('cloud', e.message); }
  }
  renderTonight(); renderMain(); if (found) renderFound();
}

/* ------------------------------------------------------------------ satellites you've spotted (kept on the phone) */
const getLog = () => store.get('log') || [];
let logAll = false;
const spotHTML = (s, log, now) => (T.justSpotted(log, s.id, now) ? '<span class="sub">✓ In your log</span>' : `<button type="button" class="off spot" data-spot="${s.id}">👁 Spotted it</button>`);
function spot(id) {
  const s = st.sats.find((x) => x.id === id); if (!s) return;
  if (!store.set('log', T.addSpotted(getLog(), s, Date.now(), st.loc && st.loc.name !== 'Your location' ? st.loc.name : ''))) $('#logNote').textContent = 'Couldn’t save that: this browser isn’t keeping data.';
  renderLog(); renderTonight(); renderSpot($('#pickSpot'), pickedNow()); renderSpot($('#camSpot'), camSat);
}
/** The button for one satellite: only while it's up and could be seen. */
function renderSpot(btn, x) {
  btn.hidden = !(x && x.s && x.status === 'vis'); if (btn.hidden) return;
  const done = T.justSpotted(getLog(), x.s.id, Date.now()), text = done ? '✓ In your log' : '👁 Spotted it';
  btn.dataset.spot = x.s.id; btn.disabled = done; if (btn.textContent !== text) btn.textContent = text;
}
function renderLog() {
  const log = getLog(), kinds = new Set(log.map((x) => x.id)).size;
  $('#logCount').textContent = log.length ? `(${log.length})` : '';
  $('#logNote').textContent = log.length ? `${kinds} different satellite${kinds === 1 ? '' : 's'} so far. Kept only on this phone.`
    : 'None yet. When you see one, tap “Spotted it”: under the sky map, in the camera view, or in the Tonight list.';
  $('#logList').innerHTML = (logAll ? log : log.slice(0, 5)).map((x) => `<li><span><span class="name">${esc(x.name)}</span><span class="sub">${fmtDay(x.t)} ${fmtTime(x.t)}${x.place ? `, ${esc(x.place)}` : ''}</span></span>
    <button type="button" class="off" data-unspot="${x.t}-${x.id}" aria-label="Remove ${esc(x.name)} from your log">Remove</button></li>`).join('');
  $('#logMore').hidden = log.length <= 5; $('#logMore').textContent = logAll ? 'Show fewer' : `Show all ${log.length}`;
}

/* ------------------------------------------------------------------ red night mode */
function setNight(on) {
  document.body.classList.toggle('night', on); store.set('night', on);
  for (const b of [$('#nightBtn'), $('#camNight')]) b.setAttribute('aria-pressed', on);
}

/* ------------------------------------------------------------------ main view */
const fmtTime = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const fmtDay = (t) => {
  const d = new Date(t), today = new Date(); const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / 86400e3);
  return diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
const km = (x) => `${Math.round(x).toLocaleString('en-GB')} km`;

function renderMain() {
  $('#where').textContent = st.loc ? st.loc.name : '';
  if (!st.loc) { $('#skyNote').textContent = 'Set your location below to see the sky.'; drawChart(); renderTonight(); return; }
  const up = st.now.filter((x) => x.el > 0);
  const sunEl = st.sun ? st.sun.el : 0;
  $('#skyNote').textContent = sunEl > -6
    ? 'The sky is too bright to see satellites now. Best within two hours of dusk or dawn, when satellites are still sunlit.'
    : `${up.filter((x) => x.status === 'vis').length} sunlit satellites up now. Those in Earth’s shadow are dark.`;
  drawChart();
  renderPick();
  $('#upCount').textContent = `(${up.length})`;
  $('#upList').innerHTML = up.slice(0, 30).map((x) => `<li><button type="button" data-id="${x.s.id}" aria-pressed="${x.s.id === st.selected}">
      <span><span class="name">${esc(x.s.name)}</span>${x.status === 'vis' ? '<span class="tag vis">visible</span>' : ''}
      <span class="sub">${lightText(x)} · ${km(x.height)} up · ${km(x.range)} away</span></span>
      <span class="right">${S.compass(x.az)}<span class="sub">${Math.round(x.el)}° up</span></span></button></li>`).join('')
    || '<li class="muted">Nothing from the list above the horizon right now.</li>';
  if (st.passes) {
    $('#passList').innerHTML = st.passes.slice(0, 8).map((p) => `<li>
        <span><span class="name">${esc(PASS_IDS[p.s.id])}</span> <span class="muted">${fmtDay(p.vis.from)}</span>
        <span class="sub">${S.compass(p.vis.fromAz)} → ${S.compass(p.vis.toAz)}, up to ${Math.round(p.vis.maxEl)}°, about ${Math.max(1, Math.round((p.vis.to - p.vis.from) / 60e3))} min</span></span>
        <span class="right">${fmtTime(p.vis.from)}<span class="sub">until ${fmtTime(p.vis.to)}</span>${cloudTag(p.vis.from)}</span></li>`).join('')
      || '<li class="muted">No visible passes in the next 3 days (they need a dark sky and a sunlit satellite).</li>';
  }
}

const lightText = (x) => (x.status === 'dim' ? 'in Earth’s shadow' : x.status === 'lit' ? 'sunlit, sky too bright' : 'sunlit');

/** Pick a satellite (from the map or the list); picking the same one again clears it. */
function select(id) { st.selected = id === st.selected ? null : id; renderMain(); }

/** The line under the map about the picked satellite. */
const pickedNow = () => st.now.find((n) => n.s.id === st.selected && n.el > 0);
function renderPick() {
  const b = st.sky.find((n) => n.id === st.selected);
  renderSpot($('#pickSpot'), pickedNow());
  if (b) {
    $('#pick').innerHTML = b.el > 0 ? `<b>${b.name}</b> · ${Math.round(b.el)}° up in the ${S.compass(b.az)}<span class="sub">${bodyNote(b)}</span>` : `<b>${b.name}</b> <span class="muted">has set.</span>`;
    renderPhoto(null); return;
  }
  const x = st.now.find((n) => n.s.id === st.selected && n.el > 0), s = x ? x.s : st.sats.find((n) => n.id === st.selected);
  $('#pick').innerHTML = x ? `<b>${esc(s.name)}</b> · ${Math.round(x.el)}° up in the ${S.compass(x.az)}
      <span class="sub">${lightText(x)} · ${km(x.height)} up · ${km(x.range)} away</span>
      <span class="sub">To find it, tap “Point at the sky” and follow the yellow arrow.</span>`
    : s ? `<b>${esc(s.name)}</b> <span class="muted">isn’t above your horizon right now.</span>`
      : '<span class="muted">Tap a dot to see which satellite it is.</span>';
  renderPhoto(s);
}

let photos = [], photoShown = null;
async function loadPhotos() {
  try { photos = await fetchJSON('data/photos.json'); photoShown = null; renderPick(); } catch (e) { console.warn('photos', e.message); }
}
/** The picked satellite's photo. Only redrawn when it changes, as the details above refresh every 2 seconds. */
function renderPhoto(s) {
  const id = s ? s.id : null;
  if (id === photoShown) return;
  photoShown = id;
  const box = $('#pickPhoto');
  box.hidden = !s;
  box.innerHTML = photoHTML(s);
}
function photoHTML(s) {
  const p = s && photoFor(photos, s.id, s.raw);
  return p ? `<img src="photos/${esc(p.k)}.jpg" alt="${esc(p.shows)}">
      <figcaption>${esc(p.shows)}${isRocketBody(s.raw) ? '. One of its used stages is what’s still in orbit' : ''}.
      <span class="sub">Picture: ${esc(p.by)}, <a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.lic)}</a></span></figcaption>`
    : s ? `<figcaption class="muted">No free photo found of this one${isRocketBody(s.raw) ? '. It’s a used rocket stage' : ''}.</figcaption>` : '';
}

let chartDots = []; // where each dot was last drawn, for taps
function drawChart() {
  const c = $('#chart'), g = c.getContext('2d'), W = c.width, cx = W / 2, cy = W / 2, r = W / 2 - 34;
  g.clearRect(0, 0, W, W); chartDots = [];
  g.fillStyle = st.sun && st.sun.el > -6 ? '#16264a' : '#070b18';
  g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.fill();
  g.strokeStyle = '#2a3658'; g.lineWidth = 1.5;
  for (const el of [0, 30, 60]) { g.beginPath(); g.arc(cx, cy, r * (1 - el / 90), 0, 2 * Math.PI); g.stroke(); }
  g.fillStyle = '#93a0bd'; g.font = '600 22px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [t, az] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) { const p = S.chartXY(az, -14, cx, cy, r); g.fillText(t, p.x, p.y); }
  if (!st.loc) return;
  const col = { vis: '#ffd34d', lit: '#cfd8ea', dim: '#4f6aa8' };
  // Track for the next 10 minutes of the selected satellite or the ISS.
  const tracked = st.now.find((x) => x.s.id === st.selected) || st.now.find((x) => x.s.id === 25544 && x.el > 0);
  if (tracked) {
    const obs = observer(); g.strokeStyle = 'rgba(255,211,77,.6)'; g.setLineDash([6, 6]); g.beginPath();
    let first = true;
    for (let k = 0; k <= 600; k += 20) {
      const d = new Date(Date.now() + k * 1000), l = look(tracked.s, d, obs, sat.gstime(d), null);
      if (!l || l.el < 0) break;
      const p = S.chartXY(l.az, l.el, cx, cy, r); first ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y); first = false;
    }
    g.stroke(); g.setLineDash([]);
  }
  g.font = '600 18px system-ui';
  for (const b of st.sky) {
    if (b.el < 0) continue;
    const p = S.chartXY(b.az, b.el, cx, cy, r), size = b.name === 'Moon' ? 12 : 6;
    chartDots.push({ ...p, id: b.id });
    g.fillStyle = bodyCol(b); g.beginPath(); g.arc(p.x, p.y, size, 0, 2 * Math.PI); g.fill();
    if (b.id === st.selected) { g.strokeStyle = '#ffd34d'; g.lineWidth = 3; g.beginPath(); g.arc(p.x, p.y, size + 8, 0, 2 * Math.PI); g.stroke(); }
    const gap = size + (b.id === st.selected ? 14 : 6), flip = p.x + gap + g.measureText(b.name).width > W - 4;
    g.textAlign = flip ? 'right' : 'left'; g.fillText(b.name, p.x + (flip ? -gap : gap), p.y);
  }
  for (const x of [...st.now].reverse()) {
    if (x.el < 0) continue;
    const p = S.chartXY(x.az, x.el, cx, cy, r), big = PASS_IDS[x.s.id] || x.s.id === st.selected;
    chartDots.push({ ...p, id: x.s.id });
    g.fillStyle = col[x.status]; g.beginPath(); g.arc(p.x, p.y, big ? 9 : 5, 0, 2 * Math.PI); g.fill();
    if (x.s.id === st.selected) { g.strokeStyle = '#ffd34d'; g.lineWidth = 3; g.beginPath(); g.arc(p.x, p.y, 16, 0, 2 * Math.PI); g.stroke(); }
    if (big) {
      const name = PASS_IDS[x.s.id] || x.s.name, gap = x.s.id === st.selected ? 22 : 12;
      g.fillStyle = '#fff'; g.font = '600 20px system-ui';
      const flip = p.x + gap + g.measureText(name).width > W - 4; // no room on the right
      g.textAlign = flip ? 'right' : 'left'; g.fillText(name, p.x + (flip ? -gap : gap), p.y);
    }
  }
}

/* ------------------------------------------------------------------ find a satellite */
const FIND_DAYS = 10, EXTRA_MAX = 10;
let found = null; // { s, passes, never } for the satellite being looked at
const words = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const matches = (q) => { const w = words(q).split(' '); return st.sats.filter((s) => { const n = ` ${words(s.name)} ${words(s.raw)} ${s.id}`; return w.every((x) => n.includes(x)); }); };

function renderFindList(list, note) {
  $('#findList').innerHTML = list.slice(0, 12).map((s) => `<li><button type="button" data-find="${s.id}"><span class="name">${esc(s.name)}</span><span class="right sub">no. ${s.id}</span></button></li>`).join('');
  $('#findNote').textContent = note || (list.length > 12 ? `${list.length} matches: showing the first 12. Type more to narrow it down.` : '');
}
function onFindType() {
  const q = $('#find').value.trim();
  if (words(q).length < 2) { renderFindList([]); return; }
  const list = matches(q);
  renderFindList(list, list.length ? '' : 'Not one of the bright ones the app follows. Tap Search to look through every satellite.');
}
/** Every satellite with a public orbit, by name or catalogue number. */
async function searchCatalogue(q) {
  const number = /^\d{1,9}$/.test(q);
  if (!number && words(q).length < 3) { renderFindList([], 'Type at least 3 letters.'); return; }
  if (/^starlink\D*$/i.test(q)) { renderFindList([], 'There are thousands of Starlinks. Add a number, such as “Starlink-1234”.'); return; }
  const local = matches(q);
  if (local.length) { renderFindList(local); if (local.length === 1) showFound(local[0]); return; }
  $('#findNote').textContent = 'Searching…';
  let data = [];
  try { data = await fetchJSON(`https://celestrak.org/NORAD/elements/gp.php?${number ? 'CATNR' : 'NAME'}=${encodeURIComponent(q)}&FORMAT=json`); }
  catch (e) { if (!(e instanceof SyntaxError) && !/^404 /.test(e.message)) { console.warn(e); $('#findNote').textContent = 'The search isn’t working just now. Try again in a minute.'; return; } } // no match comes back as a 404 or plain text
  const have = new Set(st.sats.map((s) => s.id));
  const list = (Array.isArray(data) ? data : []).slice(0, 12).map((o) => makeSat(slimOrbit(o), 'found')).filter(Boolean);
  st.sats.push(...list.filter((s) => !have.has(s.id)));
  renderFindList(list, list.length ? (data.length > 12 ? `${data.length} matches: showing the first 12. Type more to narrow it down.` : '') : `Nothing in orbit called “${q}” in the public catalogue.`);
  if (list.length === 1) showFound(list[0]);
}
function showFound(s) {
  $('#findNote').textContent = '';
  st.selected = s.id;
  if (!st.loc) { found = { s, noPlace: true }; renderFound(); return; }
  $('#findInfo').innerHTML = `<p class="muted">Working out when ${esc(s.name)} passes over…</p>`;
  setTimeout(() => {
    const apogee = (s.rec.alta || 0) * 6378.135, top = S.highestEver(st.loc.lat, s.tilt, apogee);
    found = { s, top, passes: top < 0.5 ? [] : passesOf(s, FIND_DAYS) };
    computeNow(); renderMain(); renderFound();
  }, 30);
}
function renderFound(message) {
  if (!found) return;
  const { s, top, passes, noPlace } = found, place = st.loc && st.loc.name !== 'Your location' ? st.loc.name : 'where you are';
  const seen = passes ? passes.filter((p) => p.vis && p.vis.to > Date.now()) : [], up = st.now.find((n) => n.s.id === s.id && n.el > 0);
  const on = A.isFollowed(s.id);
  $('#findInfo').innerHTML = `<h3>${esc(s.name)}</h3>
    ${noPlace ? '<p>Set your location in Settings to see when it passes over.</p>'
    : top < 0.5 ? `<p>This one <b>never rises above the horizon</b> from ${esc(place)}. Its orbit stays too near the equator: no further than ${Math.round(s.tilt <= 90 ? s.tilt : 180 - s.tilt)}° north or south.</p>`
    : !passes.length ? `<p>No passes over ${esc(place)} in the next ${FIND_DAYS} days${top < 10 ? ', and it never gets more than ' + Math.round(top) + '° up' : ''}.</p>`
    : `${up ? `<p>It’s up now: ${Math.round(up.el)}° up in the ${S.compass(up.az)}.</p>` : ''}
      ${seen.length ? `<p>Passes you could see in the next ${FIND_DAYS} days, if the sky is clear:</p>
      <ul class="list">${seen.slice(0, 5).map((p) => `<li><span><span class="name">${fmtDay(p.vis.from)}</span><span class="sub">${S.compass(p.vis.fromAz)} → ${S.compass(p.vis.toAz)}, up to ${Math.round(p.vis.maxEl)}°</span></span>
        <span class="right">${fmtTime(p.vis.from)}<span class="sub">until ${fmtTime(p.vis.to)}</span>${cloudTag(p.vis.from)}</span></li>`).join('')}</ul>${seen.length > 5 ? `<p class="small muted">And ${seen.length - 5} more.</p>` : ''}`
      : `<p>It passes over ${passes.length} time${passes.length === 1 ? '' : 's'} in the next ${FIND_DAYS} days, but none you could see: it’s either daylight or the satellite is in Earth’s shadow. The next is ${fmtDay(passes[0].rise)} at ${fmtTime(passes[0].rise)}.</p>`}
      ${s.group === 'found' ? '<p class="small muted">Many satellites are too faint to see without binoculars, even on a good pass.</p>' : ''}`}
    ${A.HELPER && !noPlace && (on || top >= 0.5) ? `<button type="button" class="btn" id="followBtn" aria-pressed="${on}">${on ? '🔔 Alerts on: tap to turn off' : '🔕 Alert me before passes I could see'}</button>` : ''}
    <p class="small" role="status" id="followNote">${esc(message || (on ? 'You’ll get an alert about 15 minutes before each one. Open the app at least once a week, so it can work out the next passes.' : ''))}</p>`;
}
const alertPasses = (s, passes) => passes.filter((p) => p.vis && p.vis.from > Date.now()).slice(0, 15)
  .map((p) => ({ sat: s.id, name: s.name, at: p.vis.from, to: p.vis.to, from: S.compass(p.vis.fromAz), dir: S.compass(p.vis.toAz), el: Math.round(p.vis.maxEl) }));
async function onFollow() {
  const btn = $('#followBtn'), { s, passes } = found; btn.disabled = true;
  $('#followNote').textContent = 'Setting up… the first time can take up to half a minute.';
  let message = '';
  try {
    await A.follow(s.id, s.name, alertPasses(s, passes));
    if (A.isFollowed(s.id)) saveExtra(s); else dropExtra(s.id);
  } catch (e) { message = e.message; }
  renderFound(message); renderAlertNote();
}
const dropExtra = (id) => store.set('extra', (store.get('extra') || []).filter((x) => x.o.NORAD_CAT_ID !== id));
/** Followed satellites that aren't in the usual groups keep their own orbit record, refreshed like the rest. */
function saveExtra(s) {
  if (s.group !== 'found') return;
  store.set('extra', [{ t: Date.now(), o: s.orbit }, ...(store.get('extra') || []).filter((x) => x.o.NORAD_CAT_ID !== s.id)].slice(0, EXTRA_MAX));
}
async function followedOrbits(seen) {
  const list = store.get('extra') || [];
  await Promise.all(list.map(async (x) => {
    if (Date.now() - x.t < FRESH_MS) return;
    try { const d = await fetchJSON(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${x.o.NORAD_CAT_ID}&FORMAT=json`); if (d[0]) { x.o = slimOrbit(d[0]); x.t = Date.now(); } } catch (e) { console.warn(e.message); }
  }));
  if (list.length) store.set('extra', list);
  return list.map((x) => x.o).filter((o) => !seen.has(o.NORAD_CAT_ID));
}
/** Work out the next passes of followed satellites and give the helper the times (never your location). */
async function refreshFollowed() {
  if (!A.HELPER || !st.loc || !A.followed().length) return;
  const sats = st.sats.filter((s) => A.isFollowed(s.id));
  if (sats.length < A.followed().length) return; // orbits didn't all load: keep the times we have
  const all = sats.flatMap((s) => alertPasses(s, passesOf(s, FIND_DAYS)));
  await A.setPasses(all).finally(() => renderAlertNote());
}

/* ------------------------------------------------------------------ rocket launches */
// Launch Library allows about 15 anonymous requests an hour: ask at most hourly, and wait 15 min after a failure.
const LAUNCH_FRESH_MS = 3600e3, LAUNCH_RETRY_MS = 15 * 60e3;
const syncAlerts = (data) => A.refresh(data).catch((e) => console.warn('alerts', e.message)).finally(() => renderAlertNote());
async function loadLaunches() {
  const cached = store.get('launches');
  const lastTry = store.get('launchTry') || 0;
  if (cached && Date.now() - cached.t < LAUNCH_FRESH_MS) { renderLaunches(cached); syncAlerts(cached.data); return; }
  if (Date.now() - lastTry < LAUNCH_RETRY_MS) { renderLaunches(cached, true); return; }
  store.set('launchTry', Date.now());
  try {
    const data = L.slimLaunches(await fetchJSON(L.LAUNCH_URL));
    const entry = { t: Date.now(), data };
    store.set('launches', entry);
    renderLaunches(entry);
    syncAlerts(data);
  } catch (e) {
    console.warn('launches', e.message);
    renderLaunches(cached, true);
  }
}
let launchShown = [null, false];
let rowNote = {}; // a message under the launch whose bell was tapped: { id, text }
function renderAlertNote(message) {
  $('#alertBox').hidden = !A.HELPER;
  const list = A.chosen();
  $('#alertCount').textContent = list.length ? `(${list.length})` : '';
  $('#alertList').innerHTML = list.map((x) => `<li><span><span class="name">${x.kind === 'launch' ? '🚀' : '🛰️'} ${esc(x.name)}</span>
    <span class="sub">${x.kind === 'launch' ? `Lift-off ${fmtDay(x.at)} ${fmtTime(x.at)}. Alert about an hour before.`
    : x.at < Infinity ? `Next pass ${fmtDay(x.at)} ${fmtTime(x.at)}. Alert about 15 minutes before each one.` : 'No passes you could see in the next few days. Open the app again to check.'}</span></span>
    <button type="button" class="off" data-off="${esc(x.id)}" aria-label="Turn off the alert for ${esc(x.name)}">Turn off</button></li>`).join('');
  $('#alertNote').textContent = message || (list.length ? '' : 'None yet. Tap the bell beside a rocket launch, or find a satellite and ask for alerts when it passes over.');
  $('#alertTest').hidden = !list.length;
}
async function onLaunchTap(e) {
  const btn = e.target.closest('button[data-bell]'); if (!btn) return;
  const l = launchShown[0].data.find((x) => x.id === btn.dataset.bell); if (!l) return;
  rowNote = { id: l.id, text: A.any() ? 'Saving…' : 'Setting up alerts… the first time can take up to half a minute.' };
  renderLaunches(...launchShown);
  let text;
  try { await A.toggle(l); text = A.isOn(l.id) ? 'Alert on. You’ll hear about an hour before lift-off.' : 'Alert off.'; } catch (err) { text = err.message; }
  rowNote = { id: l.id, text };
  renderLaunches(...launchShown); renderAlertNote();
}
async function onAlertOff(e) {
  const btn = e.target.closest('button[data-off]'); if (!btn) return;
  const x = A.chosen().find((c) => String(c.id) === btn.dataset.off); if (!x) return;
  btn.disabled = true;
  let message = '';
  try {
    if (x.kind === 'launch') await A.toggle({ id: x.id, ...x.item }); else { await A.follow(x.id, x.name, []); dropExtra(x.id); }
  } catch (err) { message = err.message; }
  rowNote = {}; renderAlertNote(message); if (launchShown[0]) renderLaunches(...launchShown); renderFound();
}
async function onAlertTest() {
  $('#alertTest').disabled = true;
  try { await A.sendTest(); renderAlertNote('Test sent. It should appear in a few seconds.'); }
  catch (e) { console.warn(e); renderAlertNote('The test didn’t send. Try again in a minute.'); }
  $('#alertTest').disabled = false;
}
function renderLaunches(entry, failed) {
  launchShown = [entry, failed];
  const now = Date.now();
  const list = entry ? entry.data.filter((l) => l.net > now - 3600e3).slice(0, 6) : [];
  $('#launchNote').textContent = !entry ? (failed ? 'Couldn’t get the launch list just now. It will try again later.' : 'Loading…')
    : `Updated ${ago(entry.t)}${failed ? ' (couldn’t refresh just now)' : ''}. Times are yours.`;
  $('#launchList').innerHTML = list.map((l) => {
    const firm = L.firmTime(l);
    const when = l.precision <= 2 ? `${fmtDay(l.net)} ${fmtTime(l.net)}` : `NET ${new Date(l.net).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
    return `<li>
      <span><span class="name">${esc(l.mission)}</span><span class="tag${l.status === 'Go' ? ' go' : ''}">${esc(L.statusText(l.status))}</span>
      <span class="sub">${esc([l.rocket, l.provider].filter(Boolean).join(' · '))}</span>
      <span class="sub">${esc([l.pad, l.place].filter(Boolean).join(', '))}</span>
      ${l.watch ? `<a class="watch small" href="${esc(l.watch)}" target="_blank" rel="noopener">${l.live ? '● Watch live' : 'Webcast'}</a>` : ''}</span>
      <span class="right">${A.HELPER && l.net > now ? `<button type="button" class="bell" data-bell="${esc(l.id)}" aria-pressed="${A.isOn(l.id)}" aria-label="Alert me before ${esc(l.mission)}"${rowNote.id === l.id && /…/.test(rowNote.text) ? ' disabled' : ''}>${A.isOn(l.id) ? '🔔' : '🔕'}</button>` : ''}${firm ? `<span class="mono cd" data-net="${l.net}">${L.countdown(l.net, now)}</span>` : ''}<span class="sub">${esc(when)}</span></span></li>${rowNote.id === l.id ? `<li class="rownote small" role="status">${esc(rowNote.text)}</li>` : ''}`;
  }).join('') || (entry ? '<li class="muted">No launches listed right now.</li>' : '');
}
function tickCountdowns() {
  const now = Date.now();
  for (const el of document.querySelectorAll('#launchList [data-net]')) el.textContent = L.countdown(+el.dataset.net, now);
}

/* ------------------------------------------------------------------ camera view */
let stream = null, raf = 0, listening = null;
const screenAngle = () => (screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : window.orientation || 0);

let fuse = S.headingFuser();
function onOrient(e) {
  let alpha = null;
  if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) {
    alpha = e.alpha == null || e.beta == null || e.gamma == null ? null
      : fuse({ alpha: e.alpha, beta: e.beta, gamma: e.gamma, heading: e.webkitCompassHeading, t: e.timeStamp });
    st.compass = 'ios';
  }
  else if ((e.absolute || e.type === 'deviceorientationabsolute') && e.alpha != null) { alpha = e.alpha; st.compass = 'abs'; }
  if (alpha == null || e.beta == null || e.gamma == null) return;
  const b = S.cameraBasis(S.deviceMatrix(alpha, e.beta, e.gamma), screenAngle());
  st.basis = S.smoothBasis(st.basis, b, S.smoothAmount(st.basis, b));
}

async function startCamera() {
  const msg = (m) => { $('#msg').textContent = m || ''; };
  msg('');
  // iPhone: motion & compass need permission, asked from this tap.
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') { msg('Motion & orientation access was refused, so the app can’t tell where you’re pointing. Allow it in Safari’s settings for this site.'); return; } }
    catch (e) { msg('Couldn’t ask for compass access. Try again.'); return; }
  }
  if (!st.loc) { await useGps(); if (!st.loc) return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    $('#video').srcObject = stream;
  } catch (e) {
    console.warn(e); stream = null;
    msg(window.isSecureContext ? 'Camera not available: showing the satellites on a dark sky instead.' : 'The camera only works on a secure (https) page.');
  }
  st.basis = null; st.compass = null; fuse = S.headingFuser(); camPick = null; pickInCamera(null);
  listening = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  window.addEventListener(listening, onOrient, true);
  $('#main').hidden = true; $('#cam').hidden = false;
  try { await screen.orientation.lock('portrait'); } catch { /* most browsers refuse outside full screen */ }
  loop();
}
function stopCamera() {
  cancelAnimationFrame(raf);
  if (listening) window.removeEventListener(listening, onOrient, true);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null; $('#video').srcObject = null;
  $('#cam').hidden = true; $('#main').hidden = false; $('#calib').hidden = true;
  renderMain();
}

let camSat = null; // the satellite the card is about, for "Spotted it"
let camDots = [], camPick = null; // dots as last drawn, and the satellite tapped in the camera view
/** Tap a dot to see what it is; tap it again, or an empty bit of sky, to close it. */
function tapCamera(e) {
  const box = $('#overlay').getBoundingClientRect();
  const hit = S.nearestPoint(camDots, e.clientX - box.left, e.clientY - box.top, 32); // the dots move, so reach a bit further
  pickInCamera(hit && hit.id !== camPick ? hit.id : null);
}
function pickInCamera(id) {
  if (id !== null) st.selected = id; else if (st.selected === camPick) st.selected = null;
  camPick = id;
  const s = st.sats.find((x) => x.id === id), box = $('#camPhoto');
  box.hidden = !s; box.innerHTML = photoHTML(s);
  $('#camClose').hidden = id === null;
  renderMain();
}
let camTextShown = '';
const camText = (html) => { if (html !== camTextShown) { camTextShown = html; $('#camText').innerHTML = html; } };

/** Set the compass nudge from something whose place we know exactly: the Moon if it's up, else the brightest planet. */
const alignTo = () => st.sky.find((b) => b.el > 5 && b.el < 75 && (b.name === 'Moon' ? b.lit > 3 : b.name !== 'Mercury' && b.fromSun > 20 && st.sun && st.sun.el < -6));
function renderAlign() {
  const b = alignTo();
  $('#alignBtn').hidden = !b; if (b) $('#alignBtn').textContent = `${b.name === 'Moon' ? 'The Moon' : b.name} is in my ring now`;
  $('#alignNote').textContent = b ? `Quickest way: point the ring at the real ${b.name === 'Moon' ? 'Moon' : b.name}, then tap this.` : 'Line up the N/E/S/W marks with a landmark you know. When the Moon is up you can line up with that instead.';
}
function setNudge(v) { st.nudge = v; $('#nudge').value = v; $('#nudgeOut').textContent = `${v}°`; store.set('nudge', v); }
function onAlign() {
  const b = alignTo(); if (!b || !st.basis) return;
  const off = Math.round(((b.az - S.azEl(st.basis.fwd).az + 540) % 360) - 180);
  if (Math.abs(off) > 30) { $('#alignNote').textContent = `That’s ${Math.abs(off)}° out, too far to be right. Check the ring is on ${b.name === 'Moon' ? 'the Moon' : b.name}, or wave the phone in a figure of eight and try again.`; return; }
  setNudge(off); $('#alignNote').textContent = `✓ Lined up (${off > 0 ? '+' : ''}${off}°).`;
}

function loop() {
  raf = requestAnimationFrame(loop);
  const cv = $('#overlay'), dpr = Math.min(devicePixelRatio || 1, 2);
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); camDots = [];
  if (!st.basis) {
    $('#aimText').textContent = 'Waiting for compass…';
    renderSpot($('#camSpot'), camSat = null);
    camText(`<p class="small">${st.compass === null ? 'Move the phone in a figure of eight to wake the compass. If nothing happens, this phone or browser doesn’t share its compass with web pages.' : ''}</p>`);
    return;
  }
  const b = S.turnBasis(st.basis, st.nudge), fov = st.fov;
  const P = (az, el) => S.project(S.enu(az, el), b, W, H, fov);
  const aim = S.azEl(b.fwd);
  $('#aimText').textContent = `${S.compass(aim.az)} ${Math.round(aim.az)}° · ${Math.round(aim.el)}° up`;

  // Horizon line and compass points.
  g.strokeStyle = 'rgba(120,200,255,.55)'; g.lineWidth = 1.5; g.beginPath();
  let pen = false;
  for (let az = 0; az <= 360; az += 3) { const p = P(az, 0); if (!p) { pen = false; continue; } pen ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); pen = true; }
  g.stroke();
  g.font = '700 15px system-ui'; g.textAlign = 'center'; g.textBaseline = 'bottom';
  for (let az = 0; az < 360; az += 45) {
    const p = P(az, 0); if (!p) continue;
    g.fillStyle = az === 0 ? '#ff8a7a' : 'rgba(180,225,255,.9)'; g.fillText(S.compass(az), p.x, p.y - 4);
  }
  // Centre ring.
  g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 1.5; g.beginPath(); g.arc(W / 2, H / 2, 22, 0, 2 * Math.PI); g.stroke();

  // The Moon and planets.
  let best = null;
  g.font = '700 14px system-ui'; g.textBaseline = 'middle';
  for (const m of st.sky) {
    if (m.el < -1) continue;
    const dir = S.enu(m.az, m.el), p = S.project(dir, b, W, H, fov), off = S.offAim(dir, b), size = m.name === 'Moon' ? 13 : 6;
    if (off < 8 && (!best || off < best.off)) best = { m, off };
    if (!p || !p.onScreen) continue;
    camDots.push({ x: p.x, y: p.y, id: m.id });
    // Rings, not discs, so the real Moon or planet shows through and you can see how well they line up.
    g.strokeStyle = bodyCol(m); g.lineWidth = 2.5; g.beginPath(); g.arc(p.x, p.y, size, 0, 2 * Math.PI); g.stroke();
    if (m.id === st.selected) { g.strokeStyle = '#ffd34d'; g.lineWidth = 2; g.beginPath(); g.arc(p.x, p.y, size + 7, 0, 2 * Math.PI); g.stroke(); }
    const gap = size + (m.id === st.selected ? 13 : 6), flip = p.x + gap + g.measureText(m.name).width > W - 4, lx = flip ? p.x - gap : p.x + gap;
    g.textAlign = flip ? 'right' : 'left';
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(m.name, lx + 1, p.y + 1); g.fillStyle = bodyCol(m); g.fillText(m.name, lx, p.y);
  }

  // Satellites.
  const col = { vis: '#ffd34d', lit: '#e6ecf8', dim: '#7f9ad8' };
  for (const x of st.now) {
    if (x.el < -1) continue;
    const dir = S.enu(x.az, x.el), p = S.project(dir, b, W, H, fov);
    const off = S.offAim(dir, b);
    if (off < 8 && (!best || off < best.off)) best = { x, off };
    if (!p || !p.onScreen) continue;
    const big = PASS_IDS[x.s.id] || x.s.id === st.selected;
    camDots.push({ x: p.x, y: p.y, id: x.s.id });
    g.fillStyle = col[x.status]; g.beginPath(); g.arc(p.x, p.y, big ? 7 : 4.5, 0, 2 * Math.PI); g.fill();
    if (x.s.id === st.selected) { g.strokeStyle = '#ffd34d'; g.lineWidth = 2; g.beginPath(); g.arc(p.x, p.y, 13, 0, 2 * Math.PI); g.stroke(); }
    if (big || x.status !== 'dim') {
      g.font = `${big ? 700 : 500} ${big ? 15 : 12}px system-ui`; g.textBaseline = 'middle';
      // Put the label on whichever side of the dot has room.
      const gap = x.s.id === st.selected ? 18 : 9, flip = p.x + gap + g.measureText(x.s.name).width > W - 4;
      g.textAlign = flip ? 'right' : 'left';
      const lx = flip ? p.x - gap : p.x + gap;
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(x.s.name, lx + 1, p.y + 1);
      g.fillStyle = big ? '#fff' : 'rgba(255,255,255,.85)'; g.fillText(x.s.name, lx, p.y);
    }
  }
  // Arrow to the selected satellite (or the ISS) when it's up but off-screen.
  const target = bodyUp(st.selected) || st.now.find((x) => x.s.id === st.selected && x.el > 0) || st.now.find((x) => x.s.id === 25544 && x.el > 0);
  if (target) {
    const dir = S.enu(target.az, target.el), p = S.project(dir, b, W, H, fov);
    if (!p || !p.onScreen) {
      const v = S.pointer(dir, b), R = Math.min(W, H) / 2 - 50, ax = W / 2 + v.x * R, ay = H / 2 + v.y * R, ang = Math.atan2(v.y, v.x);
      g.save(); g.translate(ax, ay); g.rotate(ang);
      g.fillStyle = '#ffd34d'; g.beginPath(); g.moveTo(18, 0); g.lineTo(-10, -12); g.lineTo(-4, 0); g.lineTo(-10, 12); g.closePath(); g.fill();
      g.restore();
      g.font = '700 14px system-ui'; g.textAlign = 'center'; g.fillStyle = '#ffd34d';
      g.fillText(target.s ? PASS_IDS[target.s.id] || target.s.name : target.name, ax - v.x * 30, ay - v.y * 30 + (v.y > 0 ? -12 : 14));
    }
  }
  // The card: whatever was tapped, else whatever is in the ring.
  const body = camPick !== null ? st.sky.find((n) => n.id === camPick) : best && best.m;
  if (body) {
    renderSpot($('#camSpot'), camSat = null);
    camText(body.el > 0 || camPick === null ? `<b>${body.name}</b><div class="small muted">${bodyNote(body)} · ${Math.round(body.el)}° up in the ${S.compass(body.az)}</div>` : `<b>${body.name} has set.</b>`);
    return;
  }
  const picked = camPick !== null && st.now.find((n) => n.s.id === camPick && n.el > 0), x = camPick !== null ? picked : best && best.x;
  renderSpot($('#camSpot'), camSat = x || null);
  if (camPick !== null && !picked) { camText('<b>That satellite has gone below the horizon.</b>'); return; }
  camText(x ? `<b>${esc(x.s.name)}</b> ${x.status === 'vis' ? '<span class="tag vis">should be visible</span>' : ''}
      <div class="small muted">${x.status === 'dim' ? 'In Earth’s shadow: dark, you won’t see it' : x.status === 'lit' ? 'Sunlit, but the sky is too bright' : 'Sunlit: look for a steady moving star'}
      · ${km(x.height)} up · ${km(x.range)} away · ${Math.round(x.el)}° up in the ${S.compass(x.az)}</div>`
    : `<span class="small muted">${st.now.filter((n) => n.el > 0).length} satellites above the horizon. Tap a dot, or put the ring over it, to see what it is.</span>`);
}

/* ------------------------------------------------------------------ location */
function setLoc(lat, lon, name) {
  st.loc = { lat: +lat.toFixed(3), lon: +lon.toFixed(3), name }; // ~100 m is plenty, and keeps less of where you live
  store.set('loc', st.loc);
  refresh(true);
}
/** Where the app thinks you are, or what's happening, beside the location button in Settings. */
function renderLocNote(message) {
  const l = st.loc;
  $('#locNote').textContent = message || (!l ? 'No location set yet.' : l.name === 'Your location' ? `Using your phone’s location: ${l.lat.toFixed(2)}, ${l.lon.toFixed(2)}.` : `Using ${l.name}.`);
}
const LOC_WHY = {
  1: 'Your phone isn’t sharing its location with this app. On an iPhone: Settings, Privacy & Security, Location Services, Safari Websites, then choose “While Using the App”. Or type a town instead.',
  2: 'Your phone couldn’t work out where it is just now. Try again, or type a town instead.',
  3: 'Finding you took too long. Try again, or type a town instead.',
};
function useGps() {
  const say = (top, near = top) => { $('#msg').textContent = top; renderLocNote(near); };
  return new Promise((res) => {
    if (!navigator.geolocation) { say('Location isn’t available here: type a town in Settings.'); return res(); }
    say('Finding you…'); $('#useGps').disabled = true;
    const done = () => { $('#useGps').disabled = false; res(); };
    navigator.geolocation.getCurrentPosition(
      (p) => { setLoc(p.coords.latitude, p.coords.longitude, 'Your location'); say('', `✓ Found you at ${fmtTime(Date.now())}: ${st.loc.lat.toFixed(2)}, ${st.loc.lon.toFixed(2)}. Everything here now uses that.`); done(); },
      (e) => { say(LOC_WHY[e.code] || LOC_WHY[2]); done(); },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
  });
}
async function findPlace(q) {
  renderLocNote(`Looking for ${q}…`);
  try {
    const r = await fetchJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=20&language=en&format=json`);
    // Same-named towns: prefer the one in the phone's own country (Falmouth in Cornwall, not Kentucky).
    const all = r.results || [], home = (/-([A-Z]{2})\b/.exec(navigator.language) || [])[1];
    const p = all.find((x) => x.country_code === home) || all[0];
    if (!p) { renderLocNote(`Couldn’t find “${q}”.`); return; }
    setLoc(p.latitude, p.longitude, [p.name, p.admin2 || p.admin1, p.country_code === home ? '' : p.country].filter(Boolean).join(', '));
    renderLocNote(`✓ Now using ${st.loc.name}.`);
  } catch (e) { console.warn(e); renderLocNote('Place search isn’t working right now.'); }
}

/* ------------------------------------------------------------------ boot */
let tick = 0;
async function refresh(passesToo) {
  computeNow(); renderMain();
  if (passesToo) { tonight = null; renderTonight(); loadCloud(); }
  if (passesToo) { st.passes = null; $('#passList').innerHTML = '<li class="muted">Working out passes…</li>'; setTimeout(() => { computePasses(); renderMain(); if (found) showFound(found.s); refreshFollowed().catch((e) => console.warn('alerts', e.message)); computeTonight(); }, 30); }
}
async function boot() {
  setNight(!!store.get('night'));
  for (const id of ['#nightBtn', '#camNight']) $(id).addEventListener('click', () => setNight(!document.body.classList.contains('night')));
  for (const id of ['#tonightList', '#pickSpot', '#camSpot']) $(id).addEventListener('click', (e) => { const b = e.target.closest('[data-spot]'); if (b) spot(+b.dataset.spot); });
  $('#tonightMore').addEventListener('click', () => { tonightAll = !tonightAll; renderTonight(); });
  $('#logMore').addEventListener('click', () => { logAll = !logAll; renderLog(); });
  $('#logList').addEventListener('click', (e) => { const b = e.target.closest('[data-unspot]'); if (b) { store.set('log', getLog().filter((x) => `${x.t}-${x.id}` !== b.dataset.unspot)); renderLog(); renderTonight(); renderPick(); } });
  renderLog();
  $('#grpRecent').checked = !!store.get('recent');
  $('#nudge').value = st.nudge; $('#nudgeOut').textContent = `${st.nudge}°`;
  $('#fov').value = st.fov; $('#fovOut').textContent = `${st.fov}°`;
  $('#startCam').addEventListener('click', startCamera);
  $('#camBack').addEventListener('click', stopCamera);
  $('#camSettings').addEventListener('click', () => { $('#calib').hidden = !$('#calib').hidden; renderAlign(); });
  $('#alignBtn').addEventListener('click', onAlign);
  $('#calibDone').addEventListener('click', () => { $('#calib').hidden = true; });
  $('#nudge').addEventListener('input', (e) => setNudge(+e.target.value));
  $('#fov').addEventListener('input', (e) => { st.fov = +e.target.value; $('#fovOut').textContent = `${st.fov}°`; store.set('fov', st.fov); });
  renderLocNote();
  $('#useGps').addEventListener('click', useGps);
  $('#placeForm').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#place').value.trim(); if (q) findPlace(q); });
  $('#grpRecent').addEventListener('change', async (e) => { store.set('recent', e.target.checked); $('#dataNote').textContent = 'Loading…'; await loadSats(); refresh(false); });
  $('#upList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-id]'); if (!btn) return;
    select(+btn.dataset.id);
  });
  $('#overlay').addEventListener('click', tapCamera);
  $('#camClose').addEventListener('click', () => pickInCamera(null));
  $('#chart').addEventListener('click', (e) => {
    const box = e.currentTarget.getBoundingClientRect(), k = e.currentTarget.width / box.width;
    const hit = S.nearestPoint(chartDots, (e.clientX - box.left) * k, (e.clientY - box.top) * k, 24 * k); // a fingertip's reach
    if (hit) select(hit.id);
  });
  if (!st.loc) {
    try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') useGps(); } catch { /* ask on a tap instead */ }
  }
  $('#find').addEventListener('input', onFindType);
  $('#findForm').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#find').value.trim(); if (q) searchCatalogue(q); });
  $('#findList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-find]'), s = btn && st.sats.find((x) => x.id === +btn.dataset.find);
    if (s) { renderFindList([]); showFound(s); }
  });
  $('#findInfo').addEventListener('click', (e) => { if (e.target.closest('#followBtn')) onFollow(); });
  $('#launchList').addEventListener('click', onLaunchTap);
  $('#alertTest').addEventListener('click', onAlertTest);
  $('#alertList').addEventListener('click', onAlertOff);
  renderAlertNote();
  if (A.HELPER) A.prepare().catch((e) => console.warn('alerts', e.message));
  loadLaunches();
  loadPhotos();
  $('#dataNote').textContent = 'Downloading orbits…';
  await loadSats();
  refresh(true);
  // Positions move fast: 4 times a second in camera view, every 2 s on the list page.
  setInterval(() => {
    tick++;
    if (!$('#cam').hidden) computeNow();
    else if (tick % 8 === 0) { computeNow(); renderMain(); }
    if ($('#cam').hidden && tick % 4 === 0) tickCountdowns();
    if (tick % 40 === 0) { renderTonight(); if (tonight && tonight.night && tonight.list && Date.now() > tonight.night.to) computeTonight(); }
    if (cloud && tick % 240 === 0 && Date.now() - cloud.t > HOUR) loadCloud();
    if (tick % 14400 === 0) loadLaunches(); // hourly while the app stays open
  }, 250);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
}
boot();
