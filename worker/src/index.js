/* Alerts for Sat Finder. Phones say which launches they want, and work out for themselves when the satellites they follow pass over.
   Every 5 minutes this checks the times and sends an alert: about an hour before a launch, about 15 minutes before a pass.
   Stored for each phone: its push address and keys, the launches picked and the pass times. No name, no location. */
import { slimLaunches } from '../../app/launches.js';
import { newVapid, sendPush } from './push.js';
import { isDue, isOver, listMaxAge, cleanSubscription, cleanLaunches, passDue, cleanPasses } from './rules.js';

const LIST_URL = 'https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=30&hide_recent_previous=true';
// Push services want a way to reach whoever runs this, as an https or mailto address.
const CONTACT = 'https://satellite-finder.pages.dev';
const MAX_SENDS = 40; // the free plan allows 50 outgoing requests a run

const phoneKey = async (endpoint) => 'phone:' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname, origin = req.headers.get('Origin');
    const headers = { 'Access-Control-Allow-Origin': env.SITE, Vary: 'Origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    const reply = (status, body) => Response.json(body, { status, headers });
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
    }
    if (req.method === 'GET' && path === '/') return reply(200, { ok: true, ready: !!(await env.STORE.get('vapid')) });
    if (req.method === 'GET' && path === '/key') {
      const v = await env.STORE.get('vapid', 'json');
      return v ? reply(200, { key: v.publicKey }) : reply(503, { error: 'starting' });
    }
    if (req.method !== 'POST' || !['/alerts', '/test'].includes(path)) return reply(404, { error: 'not found' });
    if (origin !== env.SITE) return reply(403, { error: 'wrong site' });

    let body;
    try { const raw = await req.text(); if (raw.length > 30000) return reply(413, { error: 'too big' }); body = JSON.parse(raw); } catch { return reply(400, { error: 'bad request' }); }
    const sub = cleanSubscription(body && body.subscription);
    if (!sub) return reply(400, { error: 'bad subscription' });
    if (path === '/test') {
      const vapid = await env.STORE.get('vapid', 'json');
      if (!vapid) return reply(503, { error: 'starting' });
      const status = await sendPush({ sub, vapid, contact: CONTACT, ttl: 300, message: { test: true } });
      return reply(status < 300 ? 200 : 502, { status });
    }
    const key = await phoneKey(sub.endpoint), old = await env.STORE.get(key, 'json');
    const items = cleanLaunches(body.launches, Date.now());
    const passes = cleanPasses(body && body.passes, Date.now());
    if (!items || !passes) return reply(400, { error: 'bad list' });
    if (!Object.keys(items).length && !passes.length) { if (old) await env.STORE.delete(key); return reply(200, { count: 0, passes: 0 }); }
    for (const id in items) if (old && old.items[id] && old.items[id].sent) items[id].sent = old.items[id].sent;
    // The phone works the times out afresh, so the same pass can shift by seconds: don't alert twice.
    for (const p of passes) if (old && (old.passes || []).some((o) => o.sent && o.sat === p.sat && Math.abs(o.at - p.at) < 20 * 60e3)) p.sent = true;
    const next = JSON.stringify({ sub, items, passes });
    if (next !== JSON.stringify(old)) await env.STORE.put(key, next);
    return reply(200, { count: Object.keys(items).length, passes: passes.length });
  },

  async scheduled(event, env) { await run(env, Date.now()); },
};

/** Latest launch times, by id. Null when we've none recent enough to trust (then the times the phone saved are used). */
async function launchTimes(env, items, now) {
  const saved = (await env.STORE.get('launches', 'json')) || { tried: 0, t: 0, list: [] };
  if (now - saved.tried >= listMaxAge(items, now)) {
    saved.tried = now;
    try {
      const r = await fetch(env.LIST_URL || LIST_URL, { headers: { 'User-Agent': 'SatFinderAlerts/1.0' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`launch list ${r.status}`);
      const list = slimLaunches(await r.json());
      if (list.length) { saved.t = now; saved.list = list; }
    } catch (e) { console.warn(e.message); }
    await env.STORE.put('launches', JSON.stringify(saved));
  }
  return now - saved.t < 6 * 3600e3 ? new Map(saved.list.map((l) => [l.id, l])) : null;
}

export async function run(env, now) {
  // The sender's key is made here only, never on a request, so two can't be made at once.
  let vapid = await env.STORE.get('vapid', 'json');
  if (!vapid) { vapid = await newVapid(); await env.STORE.put('vapid', JSON.stringify(vapid)); return; }

  const phones = [];
  let cursor;
  do {
    const page = await env.STORE.list({ prefix: 'phone:', cursor });
    for (const k of page.keys) { const p = await env.STORE.get(k.name, 'json'); if (p) phones.push({ key: k.name, ...p }); }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const all = phones.flatMap((p) => Object.values(p.items));
  const times = all.length ? await launchTimes(env, all, now) : null;

  // The list is in date order, so a launch missing from the stretch it covers has been called off (or has already gone).
  const covers = times ? Math.max(...[...times.values()].map((l) => l.net)) : 0;
  let sends = 0;
  for (const p of phones) {
    let changed = false, gone = false;
    for (const [id, item] of Object.entries(p.items)) {
      const fresh = times && times.get(id);
      if (fresh && (fresh.net !== item.net || fresh.status !== item.status || fresh.precision !== item.precision)) {
        Object.assign(item, { net: fresh.net, status: fresh.status, precision: fresh.precision }); changed = true;
      }
      if (isOver(item, now)) { delete p.items[id]; changed = true; continue; }
      if (!fresh && item.net < covers) continue;
      if (sends >= MAX_SENDS || !isDue(item, fresh, now)) continue;
      sends++;
      try {
        const status = await sendPush({ sub: p.sub, vapid, contact: CONTACT, ttl: (item.net - now) / 1000, topic: id.replace(/-/g, ''),
          message: { id, net: item.net, status: item.status, mission: item.mission, rocket: item.rocket, place: item.place, moved: !!item.sent } });
        if (status === 404 || status === 410) { gone = true; break; }
        if (status < 300) { item.sent = item.net; changed = true; } // otherwise try again in 5 minutes
      } catch (e) { console.warn('push', e.message); }
    }
    const passes = p.passes || [];
    for (const x of passes) {
      if (gone || sends >= MAX_SENDS || !passDue(x, now)) continue;
      sends++;
      try {
        const status = await sendPush({ sub: p.sub, vapid, contact: CONTACT, ttl: (x.to - now) / 1000, topic: `pass${x.sat}`, message: { pass: true, ...x } });
        if (status === 404 || status === 410) gone = true;
        else if (status < 300) { x.sent = true; changed = true; }
      } catch (e) { console.warn('push', e.message); }
    }
    const left = passes.filter((x) => x.to > now);
    if (left.length !== passes.length) changed = true;
    if (gone || (!Object.keys(p.items).length && !left.length)) await env.STORE.delete(p.key);
    else if (changed) await env.STORE.put(p.key, JSON.stringify({ sub: p.sub, items: p.items, passes: left }));
  }
}
