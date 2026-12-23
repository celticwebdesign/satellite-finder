/* Web Push with nothing but WebCrypto: VAPID sign-in (RFC 8292) and aes128gcm message encryption (RFC 8291 / 8188). */
const enc = new TextEncoder();
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
export const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const CURVE = { name: 'ECDH', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', namedCurve: 'P-256' };

/** A new key pair that identifies this sender to the push services. */
export async function newVapid() {
  const pair = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']);
  return { publicKey: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

export async function vapidHeader(vapid, endpoint, contact, now = Date.now()) {
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`;
  const key = await crypto.subtle.importKey('jwk', vapid.jwk, SIGN, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `vapid t=${body}.${b64u(sig)}, k=${vapid.publicKey}`;
}

async function hkdf(salt, secret, info, bytes) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** Encrypt a message so only the subscribed phone can read it. `fixed` (salt and key pair) is for the RFC test only. */
export async function encrypt(text, { p256dh, auth }, fixed) {
  const theirs = unb64u(p256dh);
  const pair = (fixed && fixed.pair) || await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
  const salt = (fixed && fixed.salt) || crypto.getRandomValues(new Uint8Array(16));
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, CURVE, false, []) }, pair.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), shared, cat(enc.encode('WebPush: info\0'), theirs, ours), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(text), [2])));
  return cat(salt, [0, 0, 16, 0], [ours.length], ours, sealed); // header: salt, record size 4096, key
}

/** Send one message. Returns the push service's HTTP status (404 and 410 mean the phone has unsubscribed). */
export async function sendPush({ sub, message, vapid, contact, ttl, topic, fetcher = fetch }) {
  const r = await fetcher(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(vapid, sub.endpoint, contact), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: String(Math.max(60, Math.round(ttl))), Urgency: 'high', ...(topic ? { Topic: topic } : {}),
    },
    body: await encrypt(JSON.stringify(message), sub.keys),
  });
  if (!r.ok) console.warn(`push refused by ${new URL(sub.endpoint).hostname}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status;
}
