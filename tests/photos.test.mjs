// Run: node tests/photos.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { photoFor, isRocketBody } from '../app/photos.js';

const app = new URL('../app/', import.meta.url), photos = JSON.parse(readFileSync(new URL('data/photos.json', app)));
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };
const key = (id, name) => photoFor(photos, id, name)?.k ?? null;

test('a satellite gets its own photo', () => {
  assert.equal(key(25544, 'ISS (ZARYA)'), 'iss'); assert.equal(key(20580, 'HST'), 'hubble');
});
test('otherwise one of its type', () => {
  for (const [name, k] of [['SL-16 R/B', 'zenit'], ['SL-14 R/B', 'tsyklon'], ['SL-12 R/B(2)', 'proton'], ['IDEFIX & ARIANE 42P R/B', 'ariane4'],
    ['ARIANE 5 R/B', 'ariane5'], ['STARLINK-31234', 'starlink'], ['SZ-21 MODULE', 'shenzhou'], ['CREW DRAGON 13', 'crewdragon'], ['CZ-8A R/B', 'cz8']]) assert.equal(key(1, name), k, name);
});
test('and none when there is nothing suitable', () => {
  for (const name of ['COSMOS 1743', 'DELTA 1 R/B', 'YAOGAN-29']) assert.equal(key(1, name), null, name);
});
test('rocket bodies are recognised', () => { assert.ok(isRocketBody('SL-6 R/B(2)')); assert.ok(!isRocketBody('TERRA')); });
test('every photo has its file, a caption, a credit, a licence and a Commons page', () => {
  for (const p of photos) {
    assert.ok(existsSync(new URL(`photos/${p.k}.jpg`, app)), p.k);
    assert.ok(p.shows && p.by && p.lic && p.page.startsWith('https://commons.wikimedia.org/'), p.k);
  }
});
console.log(`${n} tests passed`);
