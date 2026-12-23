// Run: node tests/planets.test.mjs
import assert from 'node:assert/strict';
import { bodies } from '../app/planets.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };
// NASA JPL Horizons, seen from 50.26 N, 5.05 W, no refraction: [azimuth, elevation, % lit] at each time
const TIMES = ['2026-12-23T18:00Z', '2027-06-15T03:00Z', '2028-10-02T21:30Z'];
const NASA = {
  Moon: [[71.61, 19.94, 99.8], [256.10, -14.57, 85.1], [140.67, 37.50, 99.3]],
  Mercury: [[254.30, -19.00, 99.1], [25.94, -14.51, 5.5], [311.32, -35.22, 0.4]],
  Venus: [[297.19, -37.16, 44.0], [51.45, -3.08, 96.2], [356.45, -28.00, 73.1]],
  Mars: [[17.57, -27.05, 91.7], [313.94, -21.82, 89.3], [9.55, -22.47, 93.5]],
  Jupiter: [[29.33, -21.80, 99.4], [337.03, -22.02, 99.3], [312.69, -32.04, 100.0]],
  Saturn: [[165.42, 39.75, 99.7], [91.84, 11.44, 99.8], [98.50, 22.89, 99.9]],
};
const D2R = Math.PI / 180;
const apart = (a, b) => Math.acos(Math.min(1, Math.sin(a.el * D2R) * Math.sin(b.el * D2R) + Math.cos(a.el * D2R) * Math.cos(b.el * D2R) * Math.cos((a.az - b.az) * D2R))) / D2R;

for (const [name, rows] of Object.entries(NASA)) {
  test(`${name} is where NASA says it is`, () => rows.forEach(([az, el, lit], i) => {
    const b = bodies(Date.parse(TIMES[i]), 50.26, -5.05).find((x) => x.name === name), off = apart(b, { az, el });
    if (process.env.SHOW) console.log(name, TIMES[i], off.toFixed(3), (b.lit - lit).toFixed(1));
    assert.ok(off < (name === 'Moon' ? 0.5 : 0.3), `${TIMES[i]}: ${off.toFixed(2)}° out`);
    assert.ok(Math.abs(b.lit - lit) < 2, `${TIMES[i]}: ${b.lit.toFixed(1)}% lit, not ${lit}%`);
  }));
}
test('phases have the right names', () => {
  const phase = (t) => bodies(Date.parse(t), 50.26, -5.05)[0].phase;
  assert.equal(phase('2026-12-24T01:30Z'), 'full Moon'); assert.equal(phase('2027-01-07T20:30Z'), 'new Moon');
  assert.equal(phase('2026-12-13T18:00Z'), 'growing crescent'); assert.equal(phase('2027-01-04T06:00Z'), 'shrinking crescent');
});
console.log(`${n} tests passed`);
