/* When to alert, and what a phone is allowed to send us. No network or storage here, so it's easy to test. */
import { firmTime } from '../../app/launches.js';

export const HOUR = 3600e3, LEAD = HOUR;

/** Is it time to alert about this launch? `item` is what was saved; `fresh` is its latest entry in the launch list, if we have one.
    Alerts once, about an hour before; again only if the launch then slips by 45 minutes or more. */
export function isDue(item, fresh, now) {
  const l = fresh || item;
  if (!firmTime(l) || l.status === 'In Flight') return false;
  if (l.net <= now || l.net - now > LEAD) return false;
  return !item.sent || Math.abs(l.net - item.sent) >= 45 * 60e3;
}

/** How long to keep using the saved launch list: check more often when an alert is near. */
export function listMaxAge(items, now) {
  const next = Math.min(...items.map((i) => i.net).filter((t) => t > now - HOUR));
  return next - now < 3 * HOUR ? 14 * 60e3 : 59 * 60e3;
}

export const isOver = (item, now) => item.net < now - 24 * HOUR;

// Only the real push services, so nobody can use the helper to send requests elsewhere.
const PUSH_HOSTS = /^(web\.push\.apple\.com|[\w-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.notify\.windows\.com)$/;
const bytesIn = (s) => (typeof s === 'string' && /^[\w-]+=*$/.test(s) ? Math.floor(s.replace(/=+$/, '').length * 3 / 4) : 0);

export function cleanSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    if (u.protocol !== 'https:' || u.port || u.username || !PUSH_HOSTS.test(u.hostname) || s.endpoint.length > 1000) return null;
    if (bytesIn(s.keys.p256dh) !== 65 || bytesIn(s.keys.auth) !== 16) return null;
    return { endpoint: u.href, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
  } catch { return null; }
}

/** Satellite passes: alert once, up to 15 minutes before one starts. */
export const PASS_LEAD = 15 * 60e3;
export const passDue = (p, now) => !p.sent && p.at > now && p.at - now <= PASS_LEAD;

export function cleanPasses(list, now) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > 75) return null;
  const out = [];
  for (const p of list) {
    if (!p || !Number.isInteger(p.sat) || p.sat < 1 || !Number.isFinite(p.at) || !Number.isFinite(p.to) || p.at > now + 15 * 24 * HOUR || p.to < p.at) return null;
    if (p.at > now) out.push({ sat: p.sat, name: text(p.name), at: p.at, to: p.to, from: text(p.from, 3), dir: text(p.dir, 3), el: Math.round(Number(p.el)) || 0 });
  }
  return out;
}

const text = (v, n = 80) => String(v ?? '').slice(0, n);
export function cleanLaunches(list, now) {
  if (!Array.isArray(list) || list.length > 20) return null;
  const out = {};
  for (const l of list) {
    if (!l || !/^[0-9a-f-]{36}$/.test(l.id) || !Number.isFinite(l.net) || Math.abs(l.net - now) > 2 * 365 * 24 * HOUR) return null;
    out[l.id] = { net: l.net, precision: Number.isInteger(l.precision) ? l.precision : 9, status: text(l.status, 20),
      mission: text(l.mission), rocket: text(l.rocket), place: text(l.place) };
  }
  return out;
}
