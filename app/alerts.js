/* Launch alerts: which launches this phone wants to hear about, and telling the alert helper (worker/).
   HELPER is the helper's address in Cloudflare. While it's empty the bells don't show. */
export const HELPER = location.hostname === 'localhost' ? 'http://localhost:8787' : '';

const KEY = 'sf:alerts', DAY = 86400e3;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode: lasts for this visit only */ } };
let picked = read(), serverKey = null;

export const isOn = (id) => !!picked[id];
export const count = () => Object.keys(picked).length;

/** Why alerts can't be used here, in plain words, or '' if they can. */
export function blocked() {
  if ('PushManager' in window && 'Notification' in window && 'serviceWorker' in navigator) {
    return Notification.permission === 'denied' ? 'Notifications are turned off for Sat Finder. Turn them on in your phone’s settings, then try again.' : '';
  }
  return /iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 0 && !navigator.standalone
    ? 'To get alerts on an iPhone, add Sat Finder to your Home Screen first: in Safari tap Share, then “Add to Home Screen”. Open it from there and tap the bell again.'
    : 'This browser can’t show notifications.';
}

const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const same = (a, b) => a && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);

async function call(path, body) {
  const r = await fetch(HELPER + path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`helper ${r.status}`);
  return r.json();
}
/** Fetched ahead of the tap: iPhones only show the permission question straight after a tap. */
export async function prepare() { if (HELPER && !serverKey) serverKey = bytes((await call('/key')).key); }

// Shared by overlapping calls, and given up on after 30 seconds, as a phone's first registration can be slow.
let pending = null;
function subscription() {
  pending ||= Promise.race([subscribe(), new Promise((_, no) => { setTimeout(() => no(new Error('registration timed out')), 30000); })]).finally(() => { pending = null; });
  return pending;
}
async function subscribe() {
  await prepare();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !same(sub.options.applicationServerKey, serverKey)) { await sub.unsubscribe(); sub = null; } // the helper was set up afresh
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
}
const send = async (list) => call('/alerts', { subscription: (await subscription()).toJSON(), launches: Object.entries(list).map(([id, l]) => ({ id, ...l })) });
const keep = ({ net, precision, status, mission, rocket, place }) => ({ net, precision, status, mission, rocket, place });

/** Turn one launch's alert on or off. Throws a message to show if it can't. */
export async function toggle(l) {
  const why = blocked(); if (why) throw new Error(why);
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error(blocked() || 'Alerts need your permission. Tap the bell again and choose Allow.');
  const next = { ...picked };
  if (next[l.id]) delete next[l.id];
  else if (count() >= 20) throw new Error('That’s the most alerts you can have at once (20).');
  else next[l.id] = keep(l);
  try { await send(next); } catch (e) { console.warn(e); throw new Error('Couldn’t reach the alert service. Check your connection and try again.'); }
  picked = next; write(picked);
}
export async function sendTest() {
  const test = async () => call('/test', { subscription: (await subscription()).toJSON() });
  try { await test(); } catch (e) { // the phone's registration may have expired: make a new one and try once more
    console.warn(e);
    const old = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (old) await old.unsubscribe();
    await send(picked); await test();
  }
}

/** When the app opens or the launch list refreshes: drop old launches, and make sure the helper has this phone and the latest times. */
export async function refresh(list) {
  if (!HELPER || !count()) return;
  const now = Date.now();
  for (const id of Object.keys(picked)) {
    const l = list.find((x) => x.id === id);
    if (l) picked[id] = keep(l); else if (picked[id].net < now - DAY) delete picked[id];
  }
  write(picked);
  if ('Notification' in window && Notification.permission === 'granted') await send(picked);
}
