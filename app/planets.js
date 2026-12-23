/* Where the Moon and the bright planets are, worked out on the phone. No dependencies: tested against NASA's Horizons
   figures in tests/planets.test.mjs (Moon within 0.5°, planets within 0.3°, which is far better than a phone compass).
   Planets: JPL's approximate orbital elements for 1800–2050. Moon: Paul Schlyter's method, seen from where you stand. */
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const sin = (d) => Math.sin(d * D2R), cos = (d) => Math.cos(d * D2R);
const mod = (d) => ((d % 360) + 360) % 360;

// [a, e, inclination, mean longitude, longitude of perihelion, ascending node], then the change in each per century (J2000 ecliptic)
const ORBITS = {
  Earth: [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]],
  Mercury: [[0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  Venus: [[0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]],
  Mars: [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  Jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  Saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
};
export const PLANETS = ['Venus', 'Jupiter', 'Mars', 'Saturn', 'Mercury'];

/** Eccentric anomaly (degrees) from mean anomaly (degrees). */
function kepler(M, e) {
  let E = M + e * R2D * sin(M);
  for (let i = 0; i < 8; i++) E -= (E - e * R2D * sin(E) - M) / (1 - e * cos(E));
  return E;
}
/** Around the Sun, in the ecliptic, in AU. */
function fromSun(name, T) {
  const [base, rate] = ORBITS[name], [a, e, i, L, peri, node] = base.map((x, k) => x + rate[k] * T);
  const E = kepler(mod(L - peri + 180) - 180, e), x = a * (cos(E) - e), y = a * Math.sqrt(1 - e * e) * sin(E), w = peri - node;
  const u = x * cos(w) - y * sin(w), v = x * sin(w) + y * cos(w);
  return [u * cos(node) - v * sin(node) * cos(i), u * sin(node) + v * cos(node) * cos(i), v * sin(i)];
}
const len = (v) => Math.hypot(...v);
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (len(a) * len(b))))) * R2D;

/** From the centre of the Earth, in the ecliptic of the date, in Earth radii. */
function moonFromEarth(d) {
  const N = 125.1228 - 0.0529538083 * d, w = 318.0634 + 0.1643573223 * d, M = mod(115.3654 + 13.0649929509 * d), e = 0.0549, i = 5.1454;
  const Ms = mod(356.047 + 0.9856002585 * d), Ls = Ms + 282.9404 + 4.70935e-5 * d, L = N + w + M, D = L - Ls, F = L - N;
  const E = kepler(M, e), x = 60.2666 * (cos(E) - e), y = 60.2666 * Math.sqrt(1 - e * e) * sin(E);
  const r0 = Math.hypot(x, y), u = Math.atan2(y, x) * R2D + w;
  let lon = Math.atan2(sin(N) * cos(u) + cos(N) * sin(u) * cos(i), cos(N) * cos(u) - sin(N) * sin(u) * cos(i)) * R2D, lat = Math.asin(sin(u) * sin(i)) * R2D;
  lon += -1.274 * sin(M - 2 * D) + 0.658 * sin(2 * D) - 0.186 * sin(Ms) - 0.059 * sin(2 * M - 2 * D) - 0.057 * sin(M - 2 * D + Ms) + 0.053 * sin(M + 2 * D)
    + 0.046 * sin(2 * D - Ms) + 0.041 * sin(M - Ms) - 0.035 * sin(D) - 0.031 * sin(M + Ms) - 0.015 * sin(2 * F - 2 * D) + 0.011 * sin(M - 4 * D);
  lat += -0.173 * sin(F - 2 * D) - 0.055 * sin(M - F - 2 * D) - 0.046 * sin(M + F - 2 * D) + 0.033 * sin(F + 2 * D) + 0.017 * sin(2 * M + F);
  const r = r0 - 0.58 * cos(M - 2 * D) - 0.46 * cos(2 * D);
  return [r * cos(lon) * cos(lat), r * sin(lon) * cos(lat), r * sin(lat)];
}

const phaseName = (lit, growing) => (lit > 97 ? 'full Moon' : lit < 3 ? 'new Moon' : lit > 45 && lit < 55 ? 'half Moon' : `${growing ? 'growing' : 'shrinking'} ${lit < 50 ? 'crescent' : 'Moon'}`);

/** The Moon and the bright planets from a place at a time: [{ name, az, el, lit (% of the disc), fromSun (degrees in the sky), phase }]. */
export function bodies(ms, lat, lon) {
  const d2000 = ms / 86400e3 - 10957.5, T = d2000 / 36525, tilt = 23.4393 - 0.0130042 * T, local = mod(280.46061837 + 360.98564736629 * d2000 + lon);
  const turn = 1.39697 * T; // the equinox has moved this far since 2000
  const toDate = ([x, y, z]) => [x * cos(turn) - y * sin(turn), x * sin(turn) + y * cos(turn), z];
  /** Ecliptic → equator → east, north, up; less the observer's own place for something as near as the Moon. */
  const place = ([x, y, z], near) => {
    let q = [x, y * cos(tilt) - z * sin(tilt), y * sin(tilt) + z * cos(tilt)];
    if (near) q = [q[0] - cos(lat) * cos(local), q[1] - cos(lat) * sin(local), q[2] - sin(lat)];
    const e = -q[0] * sin(local) + q[1] * cos(local), m = q[0] * cos(local) + q[1] * sin(local), n = q[2] * cos(lat) - m * sin(lat), u = m * cos(lat) + q[2] * sin(lat);
    return { az: mod(Math.atan2(e, n) * R2D), el: Math.asin(u / Math.hypot(e, n, u)) * R2D };
  };
  const earth = fromSun('Earth', T), sun = toDate(earth.map((x) => -x));
  const moon = moonFromEarth(d2000 + 1.5), sep = angle(moon, sun), lit = (1 - cos(sep)) * 50;
  const out = [{ name: 'Moon', ...place(moon, true), lit, fromSun: sep, phase: phaseName(lit, sun[0] * moon[1] - sun[1] * moon[0] > 0) }];
  for (const name of PLANETS) {
    let p = fromSun(name, T), v = p.map((x, k) => x - earth[k]);
    p = fromSun(name, T - (len(v) * 0.0057755) / 36525); v = p.map((x, k) => x - earth[k]); // where it was when its light set off
    out.push({ name, ...place(toDate(v)), lit: (1 + cos(angle(p, v))) * 50, fromSun: angle(toDate(v), sun) });
  }
  return out;
}
