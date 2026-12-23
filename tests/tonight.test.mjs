// Run: node tests/tonight.test.mjs
import assert from 'node:assert/strict';
import * as T from '../app/tonight.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };
const HOUR = 3600e3, day = Date.parse('2026-12-23T00:00Z');
// A pretend Sun: highest at noon, crossing -6° at 17:00 and 07:00.
const sun = (t) => { const h = (t / HOUR) % 24; return Math.cos(((h - 12) / 12) * Math.PI) * 40 - (6 + 40 * Math.cos((5 / 12) * Math.PI)); };
const at = (t) => new Date(t).toISOString().slice(8, 16);

test('mid-afternoon: tonight is the coming night', () => {
  const w = T.nightWindow(day + 15 * HOUR, sun);
  assert.equal(at(w.from), '23T17:00'); assert.ok(Math.abs(w.to - (day + 31 * HOUR)) < 60e3); assert.equal(w.now, false);
});
test('late evening and the small hours: the night we’re in, until dawn', () => {
  for (const h of [23, 26]) { const w = T.nightWindow(day + h * HOUR, sun); assert.equal(w.from, day + h * HOUR); assert.ok(Math.abs(w.to - (day + 31 * HOUR)) < 60e3); assert.equal(w.now, true); }
});
test('far north: no night in summer, all night in winter', () => {
  assert.equal(T.nightWindow(day, () => 5), null);
  assert.equal(T.nightWindow(day, () => -20).to, day + 24 * HOUR);
});
test('best passes: stations first, then the closest, and docked pieces once', () => {
  const p = (id, from, range, maxEl = 50) => ({ s: { id }, vis: { from, range, maxEl } });
  const r = T.bestPasses([p(1, 0, 900), p(2, 9e6, 600), p(25544, 5e6, 1200), p(7, 5e6 + 3000, 1201)], { 25544: 'ISS' });
  assert.deepEqual(r.map((x) => x.s.id), [25544, 2, 1]);
});
test('cloud: nearest hour, nothing outside the forecast, and a rounded location', () => {
  const c = T.slimCloud({ hourly: { time: [day / 1000, day / 1000 + 3600, day / 1000 + 7200], cloud_cover: [0, 50, null] } });
  assert.equal(T.cloudAt(c, day + 0.6 * HOUR), 50); assert.equal(T.cloudAt(c, day + 2 * HOUR), null);
  assert.equal(T.cloudAt(c, day + 90 * HOUR), null); assert.equal(T.cloudAt(c, day - 2 * HOUR), null); assert.equal(T.cloudAt(null, day), null);
  assert.equal(T.cloudText(null), ''); assert.match(T.cloudText(80), /Cloudy \(80%\)/);
  assert.match(T.cloudURL({ lat: 50.2634, lon: -5.0511 }), /latitude=50\.3&longitude=-5\.1&/);
  assert.throws(() => T.slimCloud({ error: true }));
});
test('spotted: newest first, once per pass', () => {
  const iss = { id: 25544, name: 'ISS' };
  let log = T.addSpotted([], iss, day, 'Truro'); log = T.addSpotted(log, iss, day + 5 * 60e3, 'Truro');
  assert.equal(log.length, 1);
  log = T.addSpotted(log, iss, day + 92 * 60e3, 'Truro'); assert.equal(log.length, 2); assert.equal(log[0].t, day + 92 * 60e3);
});
console.log(`${n} tests passed`);
