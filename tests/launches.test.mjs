// Run: node tests/launches.test.mjs
import assert from 'node:assert/strict';
import * as L from '../app/launches.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };

test('countdown: days, then clock, then T+ after lift-off', () => {
  const now = Date.UTC(2026, 11, 16, 12);
  assert.equal(L.countdown(now + (2 * 86400 + 4 * 3600 + 59 * 60) * 1000, now), 'T-2d 04h');
  assert.equal(L.countdown(now + (3 * 3600 + 12 * 60 + 45) * 1000, now), 'T-03:12:45');
  assert.equal(L.countdown(now + 500, now), 'T-00:00:00');
  assert.equal(L.countdown(now - (4 * 60 + 10) * 1000, now), 'T+00:04:10');
});

test('pickWebcast: official https first, never http or junk', () => {
  assert.equal(L.pickWebcast([
    { url: 'https://www.youtube.com/watch?v=x', type: { name: 'Unofficial Re-stream' }, priority: 8 },
    { url: 'https://x.com/i/broadcasts/1', type: { name: 'Official Webcast' }, priority: 10 },
  ]), 'https://x.com/i/broadcasts/1');
  assert.equal(L.pickWebcast([{ url: 'http://example.com', priority: 1 }, { url: 'javascript:alert(1)' }]), null);
  assert.equal(L.pickWebcast(null), null);
});

test('slimLaunches keeps the shown fields and drops launches with no time', () => {
  const out = L.slimLaunches({ results: [
    { id: 'a', name: 'Falcon 9 Block 5 | USSF-491', net: '2026-12-17T02:21:00Z', net_precision: { id: 1 }, status: { abbrev: 'Go' },
      mission: { name: 'USSF-491' }, rocket: { configuration: { full_name: 'Falcon 9 Block 5' } },
      launch_service_provider: { name: 'SpaceX' }, pad: { name: 'SLC-4E', location: { name: 'Vandenberg SFB, CA, USA' } },
      webcast_live: false, vid_urls: [{ url: 'https://x.com/i/broadcasts/1', type: { name: 'Official Webcast' } }] },
    { id: 'b', name: 'Mystery | Thing', net: null },
  ] });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { id: 'a', mission: 'USSF-491', rocket: 'Falcon 9 Block 5', provider: 'SpaceX', pad: 'SLC-4E',
    place: 'Vandenberg SFB, CA, USA', net: Date.UTC(2026, 11, 17, 2, 21), precision: 1, status: 'Go', live: false,
    watch: 'https://x.com/i/broadcasts/1' });
  assert.deepEqual(L.slimLaunches({}), []);
});

test('firmTime: only to-the-hour Go/TBC times tick', () => {
  assert.equal(L.firmTime({ precision: 1, status: 'Go' }), true);
  assert.equal(L.firmTime({ precision: 6, status: 'Go' }), false);
  assert.equal(L.firmTime({ precision: 1, status: 'TBD' }), false);
  assert.equal(L.statusText('TBD'), 'Date not fixed');
});

console.log(`${n} tests passed`);
