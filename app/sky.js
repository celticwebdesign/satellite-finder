/* Sky pointing maths: phone orientation → where the camera looks, and sky directions → screen pixels.
   World frame is East-North-Up (x east, y north, z up). Angles in degrees unless named *Rad.
   No dependencies, so it is tested on its own (tests/sky.test.mjs). */

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mulV = (m, v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
const mulM = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));

/** Unit vector for azimuth (from north, clockwise) and elevation (above horizon). */
export function enu(az, el) {
  const a = az * D2R, e = el * D2R;
  return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
}
export function azEl(v) {
  const n = norm(v);
  return { az: (Math.atan2(n[0], n[1]) * R2D + 360) % 360, el: Math.asin(Math.max(-1, Math.min(1, n[2]))) * R2D };
}

/** W3C deviceorientation (intrinsic Z-X'-Y'': alpha, beta, gamma) → matrix taking device axes to world (ENU).
    alpha must be relative to north (absolute), i.e. alpha = 0 when the top of the phone points north. */
export function deviceMatrix(alpha, beta, gamma) {
  const [a, b, g] = [alpha * D2R, beta * D2R, gamma * D2R];
  const Rz = [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];
  const Rx = [[1, 0, 0], [0, Math.cos(b), -Math.sin(b)], [0, Math.sin(b), Math.cos(b)]];
  const Ry = [[Math.cos(g), 0, Math.sin(g)], [0, 1, 0], [-Math.sin(g), 0, Math.cos(g)]];
  return mulM(mulM(Rz, Rx), Ry);
}

/** Where the back camera points, plus the screen's right and up directions, in the world frame.
    screenAngle is screen.orientation.angle (0 portrait, 90 landscape with the top of the phone to the left). */
export function cameraBasis(m, screenAngle = 0) {
  const fwd = mulV(m, [0, 0, -1]);
  const t = screenAngle * D2R;
  const right = mulV(m, [Math.cos(t), -Math.sin(t), 0]);
  const up = mulV(m, [Math.sin(t), Math.cos(t), 0]);
  return { fwd, right, up };
}

/** Blend two bases (simple low-pass filter to calm a jittery compass), keeping them square to each other. */
export function smoothBasis(prev, next, k = 0.25) {
  if (!prev) return next;
  // Snap rather than blend across a big jump (e.g. the phone flipped), or the blend can pass through zero.
  if (dot(prev.fwd, next.fwd) < 0.5) return next;
  const mix = (a, b) => norm([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
  const fwd = mix(prev.fwd, next.fwd);
  let up = mix(prev.up, next.up);
  const right = norm(cross(fwd, up)); // east = north × up
  up = norm(cross(right, fwd));       // up = east × north
  return { fwd, right, up };
}

/** Rotate a basis about the vertical (fix a compass that reads a few degrees off). */
export function turnBasis(b, degrees) {
  if (!degrees) return b;
  const t = -degrees * D2R; // positive = turn the view clockwise (as seen from above)
  const rz = (v) => [v[0] * Math.cos(t) - v[1] * Math.sin(t), v[0] * Math.sin(t) + v[1] * Math.cos(t), v[2]];
  return { fwd: rz(b.fwd), right: rz(b.right), up: rz(b.up) };
}

/** Pinhole projection of a world direction onto a w×h screen. vfov is the field of view across the screen height.
    Returns null when the direction is behind the camera. */
export function project(dir, basis, w, h, vfov) {
  const z = dot(dir, basis.fwd);
  if (z <= 0.01) return null;
  const f = (h / 2) / Math.tan((vfov * D2R) / 2);
  const x = w / 2 + (dot(dir, basis.right) / z) * f;
  const y = h / 2 - (dot(dir, basis.up) / z) * f;
  return { x, y, onScreen: x >= 0 && x <= w && y >= 0 && y <= h };
}

/** Screen-space direction (unit, y down) from the centre towards something off-screen or behind you. */
export function pointer(dir, basis) {
  const x = dot(dir, basis.right), y = -dot(dir, basis.up);
  const l = Math.hypot(x, y);
  return l < 1e-6 ? { x: 0, y: -1 } : { x: x / l, y: y / l };
}

/** Angle in degrees between the camera's aim and a direction. */
export const offAim = (dir, basis) => Math.acos(Math.max(-1, Math.min(1, dot(norm(dir), basis.fwd)))) * R2D;

/** iPhone: alpha isn't tied to north, but webkitCompassHeading is (degrees clockwise from north). */
export const alphaFromCompass = (heading) => (360 - heading) % 360;

const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;

/** iPhone: steady the direction. The phone's own alpha comes from the gyro: smooth, and consistent with beta and gamma,
    but not tied to north. The compass heading knows north but is noisy, and doesn't match alpha when the phone is upright.
    So turning follows alpha, and the compass only slowly corrects the fixed difference between the two.
    Returns update({ alpha, beta, gamma, heading, t in ms }) → alpha relative to north, or null until there's a heading. */
export function headingFuser({ settle = 400, slow = 5000 } = {}) {
  let offset = null, weight = 0, last = 0;
  return ({ alpha, beta, gamma, heading, t }) => {
    if (heading != null && heading >= 0) {
      const upright = Math.abs(Math.cos(beta * D2R)) < 0.5, past = Math.abs(beta) > 90;
      // Upright, alpha swings with the slightest roll, so compare the compass with where the camera points instead.
      const own = upright ? azEl(cameraBasis(deviceMatrix(alpha, beta, gamma)).fwd).az : -alpha;
      const measured = own - heading; // alpha + offset is relative to north
      if (offset === null) offset = measured;
      else {
        let diff = wrap180(measured - offset);
        // Tilted past upright, a compass may report the opposite direction: ignore a half-turn there.
        if (past && Math.abs(diff) > 90) diff = wrap180(diff + 180);
        const dt = Math.min(200, Math.max(0, t - last));
        // Quick at first (the first readings are the roughest) and after a big disagreement, slow once settled.
        if (Math.abs(diff) > 20) weight = 0;
        const tau = Math.min(slow, settle + weight);
        offset += diff * (1 - Math.exp(-dt / tau));
        weight += dt;
      }
      last = t;
    }
    return offset === null ? null : (((alpha + offset) % 360) + 360) % 360;
  };
}

/** How much of each new reading to take: little when nearly still (hides jitter), more in a fast turn (avoids lag). */
export const smoothAmount = (prev, next) => (prev ? Math.min(0.35, 0.12 + offAim(next.fwd, prev) / 25) : 1);

/** Sky chart (looking up, north at top, east on the LEFT as on a star map held overhead). */
export function chartXY(az, el, cx, cy, r) {
  const d = r * (1 - Math.max(el, 0) / 90);
  const a = az * D2R;
  return { x: cx - d * Math.sin(a), y: cy - d * Math.cos(a) };
}

/** The point nearest to (x, y), if any is within reach. Points are { x, y, ... }. */
export function nearestPoint(points, x, y, reach) {
  let best = null, d = reach;
  for (const p of points) { const h = Math.hypot(p.x - x, p.y - y); if (h <= d) { d = h; best = p; } }
  return best;
}

export function compass(az) {
  const names = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return names[Math.round(((az % 360) + 360) % 360 / 22.5) % 16];
}

/** The highest a satellite can ever get (degrees above the horizon) seen from a latitude, from its orbit's tilt and greatest height.
    An orbit tilted 28° never goes further north than 28°, so from far enough north it never rises (Hubble, from Cornwall). */
export function highestEver(lat, inclination, apogeeKm) {
  const reach = inclination <= 90 ? inclination : 180 - inclination;
  const gap = Math.max(0, Math.abs(lat) - reach) * D2R, R = 6371;
  return gap === 0 ? 90 : Math.atan2(Math.cos(gap) - R / (R + apogeeKm), Math.sin(gap)) * R2D;
}

/** Find passes above minEl between start and end, given elevation(tMs). Coarse steps, then bisection for rise/set.
    peak(t) can return extra details at the highest point. Returns [{rise, set, maxEl, maxAt}]. */
export function findPasses(elevation, startMs, endMs, { step = 30000, minEl = 10 } = {}) {
  const passes = [];
  const edge = (a, b, rising) => { // bisect between a (one side) and b (other side) to ~1 s
    for (let i = 0; i < 20 && b - a > 1000; i++) {
      const mid = (a + b) / 2;
      if ((elevation(mid) >= minEl) === rising) b = mid; else a = mid;
    }
    return b;
  };
  let prevT = startMs, prevUp = elevation(startMs) >= minEl, cur = null;
  if (prevUp) cur = { rise: startMs, maxEl: -90, maxAt: startMs, partial: true };
  for (let t = startMs + step; t <= endMs; t += step) {
    const e = elevation(t), up = e >= minEl;
    if (up && !prevUp) cur = { rise: edge(prevT, t, true), maxEl: -90, maxAt: t };
    if (up && cur && e > cur.maxEl) { cur.maxEl = e; cur.maxAt = t; }
    if (!up && prevUp && cur) { cur.set = edge(prevT, t, false); passes.push(cur); cur = null; }
    prevT = t; prevUp = up;
  }
  if (cur) { cur.set = endMs; cur.partial = true; passes.push(cur); }
  // Refine each peak (golden-section search within ±step).
  for (const p of passes) {
    let a = Math.max(p.rise, p.maxAt - step), b = Math.min(p.set, p.maxAt + step);
    for (let i = 0; i < 30 && b - a > 1000; i++) {
      const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618;
      if (elevation(m1) < elevation(m2)) a = m1; else b = m2;
    }
    p.maxAt = (a + b) / 2; p.maxEl = elevation(p.maxAt);
  }
  return passes;
}
