// Run: node tests/sky.test.mjs
import assert from 'node:assert/strict';
import * as S from '../app/sky.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };
const near = (a, b, tol = 0.5, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b}, got ${a}`);
const nearAz = (a, b, tol = 0.5) => near(((a - b + 540) % 360) - 180, 0, tol, `az ${a} vs ${b}`);
const aim = (alpha, beta, gamma, angle = 0) => S.azEl(S.cameraBasis(S.deviceMatrix(alpha, beta, gamma), angle).fwd);

test('enu and azEl round-trip', () => {
  for (const [az, el] of [[0, 0], [90, 30], [225, 60], [359, -5]]) {
    const r = S.azEl(S.enu(az, el));
    nearAz(r.az, az); near(r.el, el);
  }
});

test('phone held upright, top pointing up, facing north: camera looks at the northern horizon', () => {
  const r = aim(0, 90, 0);
  nearAz(r.az, 0); near(r.el, 0);
});

test('turning to face east (alpha 270) aims the camera east', () => {
  const r = aim(270, 90, 0);
  nearAz(r.az, 90); near(r.el, 0);
});

test('lying flat, screen up: camera points straight down; screen down: straight up', () => {
  near(aim(0, 0, 0).el, -90);
  near(aim(0, 180, 0).el, 90);
});

test('tilting back to beta 135 aims 45° up', () => {
  const r = aim(0, 135, 0);
  nearAz(r.az, 0); near(r.el, 45);
});

test('upright facing south, the screen right is west and up is up', () => {
  const b = S.cameraBasis(S.deviceMatrix(180, 90, 0));
  nearAz(S.azEl(b.fwd).az, 180);
  nearAz(S.azEl(b.right).az, 270); near(S.azEl(b.right).el, 0);
  near(S.azEl(b.up).el, 90);
});

test('landscape (screen angle 90): screen right becomes the phone\'s bottom edge direction', () => {
  // Phone upright facing north, turned anticlockwise into landscape: the camera still faces north, the scene's "up" stays up.
  const m = S.deviceMatrix(0, 90, 0);
  const rot = [[0, -1, 0], [1, 0, 0], [0, 0, 1]]; // rotate the device 90° about its own z
  const m2 = m.map((row) => [0, 1, 2].map((j) => row[0] * rot[0][j] + row[1] * rot[1][j] + row[2] * rot[2][j]));
  const b = S.cameraBasis(m2, 90);
  nearAz(S.azEl(b.fwd).az, 0); near(S.azEl(b.fwd).el, 0);
  near(S.azEl(b.up).el, 90);
  nearAz(S.azEl(b.right).az, 90);
});

test('projection: the aim point lands in the centre, things above land higher, behind is null', () => {
  const b = S.cameraBasis(S.deviceMatrix(0, 90, 0));
  const c = S.project(S.enu(0, 0), b, 400, 800, 60);
  near(c.x, 200, 0.01); near(c.y, 400, 0.01);
  const top = S.project(S.enu(0, 30), b, 400, 800, 60); // half the 60° field → the top edge
  near(top.x, 200, 0.01); near(top.y, 0, 0.5);
  const right = S.project(S.enu(10, 0), b, 400, 800, 60);
  assert.ok(right.x > 200, 'east of north appears to the right');
  assert.equal(S.project(S.enu(180, 0), b, 400, 800, 60), null);
});

test('pointer: something behind and to the right points right', () => {
  const b = S.cameraBasis(S.deviceMatrix(0, 90, 0));
  const p = S.pointer(S.enu(120, 10), b);
  assert.ok(p.x > 0.9);
});

test('turnBasis nudges the aim clockwise', () => {
  const b = S.turnBasis(S.cameraBasis(S.deviceMatrix(0, 90, 0)), 10);
  nearAz(S.azEl(b.fwd).az, 10);
});

test('smoothBasis stays orthonormal and moves towards the new aim', () => {
  const a = S.cameraBasis(S.deviceMatrix(0, 120, 0)), c = S.cameraBasis(S.deviceMatrix(20, 120, 0));
  const s = S.smoothBasis(a, c, 0.5);
  near(S.dot(s.fwd, s.up), 0, 1e-9); near(S.dot(s.fwd, s.right), 0, 1e-9); near(S.dot(s.right, s.up), 0, 1e-9);
  assert.ok(S.offAim(a.fwd, s) > 1 && S.offAim(c.fwd, s) > 1, 'between the two');
});

test('turning right brings something on the right to the centre, through the smoothing', () => {
  for (const tilt of [90, 130]) {
    // As the app does it: iPhone heading → basis → smoothing on every reading, turning clockwise from north to 20°.
    let b = null; const xs = [];
    const dir = S.enu(20, tilt - 90);
    for (let heading = 0; heading <= 20; heading += 1) {
      for (let i = 0; i < 20; i++) b = S.smoothBasis(b, S.cameraBasis(S.deviceMatrix(S.alphaFromCompass(heading), tilt, 0)), 0.3);
      xs.push(S.project(dir, b, 400, 800, 64).x);
      const raw = S.cameraBasis(S.deviceMatrix(S.alphaFromCompass(heading), tilt, 0));
      assert.ok(S.dot(b.right, raw.right) > 0.99 && S.dot(b.up, raw.up) > 0.99, 'smoothing keeps left/right and up/down');
    }
    assert.ok(xs[0] > 250, 'starts on the right');
    assert.ok(xs.every((x, i) => i === 0 || x < xs[i - 1]), 'drifts left all the way');
    near(xs.at(-1), 200, 5);
    assert.ok(S.pointer(S.enu(60, tilt - 90), b).x > 0, 'the arrow points right to something further right');
  }
});

test('iPhone compass heading converts to absolute alpha', () => {
  assert.equal(S.alphaFromCompass(0), 0);
  assert.equal(S.alphaFromCompass(90), 270);
  nearAz(aim(S.alphaFromCompass(90), 90, 0).az, 90);
});

// A simulated iPhone: true camera azimuth and elevation plus roll → its alpha (with an arbitrary zero), beta, gamma.
const phone = (az, el, roll, zero) => {
  const f = S.enu(az, el), r0 = S.enu(az + 90, 0), u0 = S.enu(az, el + 90), c = Math.cos(roll * Math.PI / 180), s = Math.sin(roll * Math.PI / 180);
  const X = r0.map((v, i) => v * c + u0[i] * s), Y = u0.map((v, i) => v * c - r0[i] * s), Z = f.map((v) => -v);
  const deg = 180 / Math.PI, sg = Z[2] < 0 ? -1 : 1; // keep gamma within ±90, as phones do
  const beta = Math.atan2(Y[2], sg * Math.hypot(X[2], Z[2])) * deg;
  return { alpha: Math.atan2(-Y[0] * sg, Y[1] * sg) * deg + zero, beta, gamma: Math.atan2(-X[2] * sg, Z[2] * sg) * deg };
};
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

test('the simulated phone aims where it should', () => {
  for (const [az, el, roll] of [[40, 0, 5], [200, 40, -8], [300, -30, 4]]) {
    const p = phone(az, el, roll, 0), r = aim(p.alpha, p.beta, p.gamma);
    nearAz(r.az, az, 0.01); near(r.el, el, 0.01);
  }
});

test('a shaky compass no longer makes the view wiggle, and a turn does not lag', () => {
  for (const el of [-20, 3, 40]) {
    const run = (fused) => {
      seed = 7;
      const fuse = S.headingFuser(); let b = null, back = 0, worst = 0, prev = null;
      for (let i = 0; i < 900; i++) { // 15 s at 60 readings a second: 5 s still, then turn right at 12° a second
        const az = 80 + Math.max(0, i - 300) * 0.2, p = phone(az, el, 4 * Math.sin(i / 25), 137);
        const heading = (az + 8 * Math.sin(i / 9) + 4 * rnd() + 360) % 360;
        const alpha = fused ? fuse({ ...p, heading, t: i * 16.7 }) : S.alphaFromCompass(heading);
        const n = S.cameraBasis(S.deviceMatrix(alpha, p.beta, p.gamma));
        b = S.smoothBasis(b, n, fused ? S.smoothAmount(b, n) : 0.3);
        const got = S.azEl(b.fwd).az;
        if (i > 300) { const step = ((got - prev + 540) % 360) - 180; if (step < 0) back -= step; worst = Math.max(worst, Math.abs(((got - az + 540) % 360) - 180)); }
        prev = got;
      }
      return { back, worst };
    };
    const old = run(false), now = run(true);
    console.log(`   aim ${el}°: backwards wiggle ${old.back.toFixed(0)}° → ${now.back.toFixed(1)}°, worst error ${old.worst.toFixed(1)}° → ${now.worst.toFixed(1)}°`);
    assert.ok(now.back < old.back / 20, 'hardly ever moves backwards during a turn');
    assert.ok(now.worst < 6, 'stays close to the true direction');
  }
});

test('tilting past upright does not swing the view round if the compass flips', () => {
  const fuse = S.headingFuser(); let got;
  for (let i = 0; i < 1200; i++) {
    const el = -40 + Math.min(90, i * 0.1), p = phone(150, el, 2, 60);
    got = aim(fuse({ ...p, heading: el > 0 ? 330 : 150, t: i * 16.7 }), p.beta, p.gamma);
    nearAz(got.az, 150, 6);
  }
});

test('a wrong first reading is corrected', () => {
  const fuse = S.headingFuser(); let p, a;
  for (let i = 0; i < 300; i++) { p = phone(20, -30, 0, 10); a = fuse({ ...p, heading: i < 5 ? 120 : 20, t: i * 16.7 }); }
  nearAz(aim(a, p.beta, p.gamma).az, 20, 3);
});

test('sky chart: zenith in the centre, north at the top, east on the left', () => {
  const z = S.chartXY(0, 90, 100, 100, 80); near(z.x, 100); near(z.y, 100);
  const nn = S.chartXY(0, 0, 100, 100, 80); near(nn.y, 20);
  const e = S.chartXY(90, 0, 100, 100, 80); near(e.x, 20);
});

test('a tap picks the nearest dot within reach, or nothing', () => {
  const dots = [{ x: 10, y: 10, id: 1 }, { x: 30, y: 10, id: 2 }];
  assert.equal(S.nearestPoint(dots, 22, 12, 24).id, 2);
  assert.equal(S.nearestPoint(dots, 12, 12, 24).id, 1);
  assert.equal(S.nearestPoint(dots, 90, 90, 24), null);
});

test('highest ever: Hubble never clears the horizon in Cornwall, the space station goes overhead', () => {
  assert.ok(S.highestEver(50.26, 28.47, 480) < 1); assert.ok(S.highestEver(40.4, 28.47, 480) > 10);
  assert.equal(S.highestEver(50.26, 51.6, 420), 90); assert.equal(S.highestEver(-60, 97.5, 700), 90);
});

test('compass names', () => {
  assert.equal(S.compass(0), 'N'); assert.equal(S.compass(359), 'N'); assert.equal(S.compass(100), 'E'); assert.equal(S.compass(225), 'SW');
});

test('findPasses finds rise, set and peak of a synthetic pass', () => {
  // A 10-minute pass peaking at 50° at t = 30 min, and another peaking at 15° at t = 120 min.
  const bump = (t, at, peak, half) => peak - ((t - at) / half) ** 2 * (peak + 20);
  const el = (t) => Math.max(bump(t, 30 * 60e3, 50, 5 * 60e3), bump(t, 120 * 60e3, 15, 3 * 60e3), -30);
  const ps = S.findPasses(el, 0, 180 * 60e3);
  assert.equal(ps.length, 2);
  near(ps[0].maxEl, 50, 0.1); near(ps[0].maxAt / 60e3, 30, 0.05);
  // Above 10° when 50 - x²·70 >= 10 → |x| <= 0.756 of the half-width (5 min) → ±3.78 min
  near(ps[0].rise / 60e3, 30 - 3.78, 0.05); near(ps[0].set / 60e3, 30 + 3.78, 0.05);
  near(ps[1].maxEl, 15, 0.1);
});

test('findPasses marks a pass already under way at the start', () => {
  const ps = S.findPasses((t) => 40 - t / 10000, 0, 600000);
  assert.equal(ps.length, 1); assert.equal(ps[0].partial, true);
});

console.log(`${n} tests passed`);
