// The launch-alert helper, run against a pretend store, launch list and push service. Run: node tests/alerts.test.mjs
import assert from 'node:assert/strict';
import worker, { run } from '../worker/src/index.js';
import { b64u, unb64u, encrypt, vapidHeader, newVapid } from '../worker/src/push.js';
import { cleanSubscription } from '../worker/src/rules.js';

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const SITE = 'https://satellite-finder.pages.dev', MIN = 60e3, HOUR = 60 * MIN;
const ID = '11111111-2222-3333-4444-555555555555', ID2 = '99999999-2222-3333-4444-555555555555';

// Decrypts what a phone would receive (the reverse of push.js).
async function open(body, phone, auth) {
  const salt = body.slice(0, 16), theirs = body.slice(21, 21 + body[20]), sealed = body.slice(21 + body[20]), e = new TextEncoder();
  const join = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
  const derive = async (s, k, i, len) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info: i },
    await crypto.subtle.importKey('raw', k, 'HKDF', false, ['deriveBits']), len * 8));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, phone.privateKey, 256));
  const ikm = await derive(auth, shared, join(e.encode('WebPush: info\0'), new Uint8Array(await crypto.subtle.exportKey('raw', phone.publicKey)), theirs), 32);
  const key = await crypto.subtle.importKey('raw', await derive(salt, ikm, e.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const out = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await derive(salt, ikm, e.encode('Content-Encoding: nonce\0'), 12) }, key, sealed));
  return new TextDecoder().decode(out.slice(0, -1));
}
const phone = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), auth = crypto.getRandomValues(new Uint8Array(16));
const subscription = { endpoint: 'https://web.push.apple.com/abc123', keys: { p256dh: b64u(await crypto.subtle.exportKey('raw', phone.publicKey)), auth: b64u(auth) } };

// A pretend Cloudflare: storage, the launch list and the push service.
function world({ net, status = 'Go', precision = 1 } = {}) {
  const data = new Map(), w = { data, sent: [], listCalls: 0, listOk: true, pushStatus: 201, net, status, precision, present: true };
  w.env = { SITE, STORE: {
    get: async (k, t) => (data.has(k) ? (t === 'json' ? JSON.parse(data.get(k)) : data.get(k)) : null),
    put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async ({ prefix }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) } };
  globalThis.fetch = async (url, o) => {
    if (String(url).startsWith('https://ll.thespacedevs.com/')) {
      w.listCalls++;
      if (!w.listOk) return new Response('slow down', { status: 429 });
      const l = { id: ID, name: 'Falcon 9 | Test', net: new Date(w.net).toISOString(), net_precision: { id: w.precision }, status: { abbrev: w.status } };
      return Response.json({ results: [...(w.present ? [l] : []), { ...l, id: ID2, net: new Date(w.net + 90 * 24 * HOUR).toISOString() }] });
    }
    if (w.pushStatus < 300) w.sent.push({ url, headers: o.headers, message: JSON.parse(await open(new Uint8Array(o.body), phone, auth)) });
    return new Response(null, { status: w.pushStatus });
  };
  w.post = (path, body, origin = SITE) => worker.fetch(new Request('https://helper.test' + path, { method: 'POST', headers: { Origin: origin }, body: JSON.stringify(body) }), w.env);
  w.pick = (net2 = w.net) => w.post('/alerts', { subscription, launches: [{ id: ID, net: net2, precision: w.precision, status: w.status, mission: 'Test', rocket: 'Falcon 9', place: 'Florida' }] });
  return w;
}
const T0 = Date.now();

await test('encryption matches the worked example in RFC 8291', async () => {
  const x = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u(unb64u(x).slice(1, 33)), y: b64u(unb64u(x).slice(33)) }, alg = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = { publicKey: await crypto.subtle.importKey('jwk', jwk, alg, true, []), privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, alg, true, ['deriveBits']) };
  const out = await encrypt('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { pair, salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
await test('the sender signs in correctly', async () => {
  const v = await newVapid(), h = await vapidHeader(v, subscription.endpoint, SITE), [, t, k] = h.match(/^vapid t=(.+), k=(.+)$/), [a, b, c] = t.split('.');
  const key = await crypto.subtle.importKey('raw', unb64u(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(c), new TextEncoder().encode(`${a}.${b}`)));
  assert.equal(JSON.parse(new TextDecoder().decode(unb64u(b))).aud, 'https://web.push.apple.com');
});
await test('makes its key on the first run, then shares only the public half', async () => {
  const w = world({ net: T0 }), get = (p) => worker.fetch(new Request('https://helper.test' + p), w.env);
  assert.equal((await get('/key')).status, 503);
  await run(w.env, T0);
  const r = await get('/key'), j = await r.json();
  assert.equal(r.status, 200); assert.equal(unb64u(j.key).length, 65); assert.deepEqual(Object.keys(j), ['key']);
});
await test('alerts once, about an hour before', async () => {
  const w = world({ net: T0 + 3 * HOUR }); await run(w.env, T0);
  assert.equal((await (await w.pick()).json()).count, 1);
  for (let t = T0; t < T0 + 4 * HOUR; t += 5 * MIN) { const had = w.sent.length; await run(w.env, t); if (w.sent.length > had) w.at = t; }
  assert.equal(w.sent.length, 1);
  assert.ok(w.net - w.at <= HOUR && w.net - w.at > 54 * MIN);
  assert.equal(w.sent[0].message.mission, 'Test'); assert.equal(w.sent[0].message.net, w.net); assert.equal(w.sent[0].headers.Topic.length, 32);
});
await test('a delayed launch alerts at the new time, and a late slip alerts again', async () => {
  const w = world({ net: T0 + 3 * HOUR }); await run(w.env, T0); await w.pick();
  w.net = T0 + 6 * HOUR; const at = [];
  for (let t = T0; t < T0 + 12 * HOUR; t += 5 * MIN) {
    const had = w.sent.length; await run(w.env, t); if (w.sent.length > had) at.push((w.net - t) / MIN);
    if (at.length === 1 && w.net === T0 + 6 * HOUR) w.net = T0 + 9 * HOUR;
  }
  assert.equal(at.length, 2); assert.ok(at.every((m) => m <= 60 && m > 44), at.join()); assert.equal(w.sent[1].message.moved, true);
});
await test('no alert while the time is only a rough date, or once a launch is called off', async () => {
  for (const change of [{ precision: 5 }, { status: 'TBD' }, { present: false }]) {
    const w = world({ net: T0 + 2 * HOUR }); await run(w.env, T0); await w.pick(); Object.assign(w, change);
    for (let t = T0; t < T0 + 3 * HOUR; t += 5 * MIN) await run(w.env, t);
    assert.equal(w.sent.length, 0, JSON.stringify(change));
  }
});
await test('still alerts if the launch list is down, and asks it no more than 5 times an hour', async () => {
  const w = world({ net: T0 + 2 * HOUR }); w.listOk = false; await run(w.env, T0); await w.pick();
  for (let t = T0; t < T0 + 2 * HOUR; t += 5 * MIN) await run(w.env, t);
  assert.equal(w.sent.length, 1); assert.ok(w.listCalls <= 10, String(w.listCalls));
});
await test('a push that fails is tried again; a phone that has gone is forgotten', async () => {
  const w = world({ net: T0 + 50 * MIN }); await run(w.env, T0); await w.pick();
  w.pushStatus = 500; await run(w.env, T0); w.pushStatus = 201; await run(w.env, T0 + 5 * MIN); assert.equal(w.sent.length, 1);
  const g = world({ net: T0 + 50 * MIN }); await run(g.env, T0); await g.pick(); g.pushStatus = 410; await run(g.env, T0);
  assert.equal([...g.data.keys()].filter((k) => k.startsWith('phone:')).length, 0);
});
await test('old launches are cleared, and turning off the last alert deletes the phone', async () => {
  const w = world({ net: T0 + HOUR }); await run(w.env, T0); await w.pick(); const phones = () => [...w.data.keys()].filter((k) => k.startsWith('phone:')).length;
  w.present = false; await run(w.env, T0 + 26 * HOUR); assert.equal(phones(), 0);
  await w.pick(); assert.equal(phones(), 1); await w.post('/alerts', { subscription, launches: [] }); assert.equal(phones(), 0);
});
await test('alerts once about 15 minutes before each pass, even if the phone sends the times again', async () => {
  const w = world({ net: T0 }); await run(w.env, T0);
  const pass = (at) => ({ sat: 25544, name: 'ISS (space station)', at, to: at + 5 * MIN, from: 'WSW', dir: 'E', el: 62 });
  const times = [T0 + 3 * HOUR, T0 + 4.6 * HOUR], put = (d = 0) => w.post('/alerts', { subscription, launches: [], passes: times.map((t) => pass(t + d)) });
  assert.deepEqual(await (await put()).json(), { count: 0, passes: 2 });
  const lead = [];
  for (let t = T0; t < T0 + 6 * HOUR; t += 5 * MIN) { const had = w.sent.length; await run(w.env, t); if (w.sent.length > had) { lead.push((w.sent.at(-1).message.at - t) / MIN); if (lead.length === 1) await put(9000); } }
  assert.equal(lead.length, 2, lead.join()); assert.ok(lead.every((m) => m <= 15.2 && m > 9), lead.join());
  assert.equal(w.sent[0].message.pass, true); assert.equal(w.listCalls, 0);
  assert.equal([...w.data.keys()].filter((k) => k.startsWith('phone:')).length, 0); // nothing left, so the phone is forgotten
  assert.equal((await w.post('/alerts', { subscription, launches: [], passes: [{ sat: 'x' }] })).status, 400);
});
await test('refuses other sites, other addresses and junk', async () => {
  const w = world({ net: T0 }); await run(w.env, T0);
  assert.equal((await w.post('/alerts', { subscription, launches: [] }, 'https://evil.example')).status, 403);
  for (const endpoint of ['https://example.com/x', 'http://web.push.apple.com/x', 'https://web.push.apple.com.evil.example/x', 'https://web.push.apple.com:8443/x', 'nope']) assert.equal(cleanSubscription({ ...subscription, endpoint }), null, endpoint);
  assert.equal((await w.post('/alerts', { subscription, launches: [{ id: 'x', net: 1 }] })).status, 400);
  assert.equal((await w.post('/alerts', null)).status, 400);
});
await test('sends a test alert', async () => {
  const w = world({ net: T0 }); assert.equal((await w.post('/test', { subscription })).status, 503);
  await run(w.env, T0); assert.equal((await w.post('/test', { subscription })).status, 200); assert.equal(w.sent[0].message.test, true);
});
console.log(`${n} tests passed`);
