// Motion sensors to forward and sideways g, whatever angle the phone is mounted at.
// Readings are kept with their time, so the meter can show what the car did at the moment a picture was taken.
import { settings } from "./settings.js";
import { onTurn } from "./sync.js";

const G = 9.80665;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mul = (a, k) => a.map(x => x * k), add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(...a), unit = a => mul(a, 1 / (len(a) || 1));
const flat = (a, down) => sub(a, mul(down, dot(a, down)));       // the part of a that lies on the road plane
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * 180 / Math.PI;

// iPhones report every acceleration with the opposite sign to the web standard and Android
const SIGN = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? -1 : 1;
const ENOUGH = 25, FEW = 8, MEMORY = 60;   // speed changes needed to trust a direction, fewer when they all agree, and how many are remembered
const MOVED = 15, TURNED = 20;             // degrees of tilt, and of turn in the mount, that count as a moved phone
const SMOOTH = 70;                         // ms
const LATE = 700;                          // GPS reports a speed about this long after the car had it (ms)
const KEEP = 4500;                         // how long readings are kept (ms)
// Firefox numbers the turning axes differently from Chrome and Safari
const FIREFOX = /Firefox/.test(navigator.userAgent);

// Finding gravity. A phone cannot tell steady acceleration from being tilted: its own gravity-free reading fades during a long
// pull and then swings the other way when the pull ends. So the gyroscope carries gravity along here, and the drift is taken off
// with what GPS knows: the real change of speed, and speed times turning for the corners.
// `best` uses all of that and drives the meter. `calm` only corrects itself while the speed is steady, so it does not depend on
// knowing which way is forward. It is used to learn that direction.
const tracker = () => ({ up: null, moved: [0, 0, 0], goal: null, goals: 0 });
let best = tracker(), calm = tracker(), phoneUp = null, hasGyro = false, drift = [0, 0, 0], gpsAt = -1e9, taughtAt = 0;
let last = 0, seen = 0, born = 0, buffer = [];
let count = 0, countAt = 0, perSecond = 0;
let sum = [0, 0, 0], samples = 0, recent = [];
let mount = null, startedAt = 0, tiltedAt = 0, restAt = 0;
let tell = () => {};
export const onRecalibrated = fn => { tell = fn; };
const saved = settings.get("forward", null);
if (saved) { sum = saved.sum; samples = saved.samples; mount = saved.mount || null; }
const save = () => settings.set("forward", learned() ? { sum, samples: Math.max(samples, ENOUGH), mount } : null);

const agree = () => recent.length >= FEW && len(recent.reduce(add)) / recent.length > 0.9;
export const learned = () => samples >= ENOUGH || (samples >= FEW && agree());
const gravity = () => (learned() ? best : calm).up;
function forget() { sum = [0, 0, 0]; samples = 0; recent = []; }

function shift(k, by) { k.up = add(k.up, by); k.moved = add(k.moved, by); }
function onMotion(e) {
  onTurn(e);
  const r = e.accelerationIncludingGravity, l = e.acceleration, w = e.rotationRate;
  if (!r || r.x == null) return;
  const now = performance.now(), t = Math.abs(now - e.timeStamp) < 1000 ? e.timeStamp : now, dt = last ? Math.max(0, Math.min(0.2, (t - last) / 1000)) : 1 / 60; last = t;
  count++; if (now - countAt >= 1000) { perSecond = countAt ? count * 1000 / (now - countAt) : 0; count = 0; countAt = now; }
  // At rest the sensor reads 1 g pointing up, because the mount pushes the phone up against gravity
  const raw = mul([r.x, r.y, r.z], SIGN), own = l && l.x != null ? mul([l.x, l.y, l.z], SIGN) : null, guess = own ? sub(raw, own) : raw;
  const spin = w && w.alpha != null ? mul(FIREFOX ? [w.beta, w.gamma, w.alpha] : [w.alpha, w.beta, w.gamma], Math.PI / 180) : null, turn = spin && sub(spin, drift);
  hasGyro = !!spin; if (!born) born = now;
  const gps = now - gpsAt < 3000;
  for (const k of [best, calm]) {
    if (!k.up) k.up = guess;
    else if (now - born < 1500) k.up = add(k.up, mul(sub(guess, k.up), 1 - Math.exp(-dt / 0.3)));
    else {
      if (turn) k.up = sub(k.up, mul(cross(turn, k.up), dt));
      else if (own) k.up = add(k.up, sub(guess, phoneUp));
      if (gps && k.goal) shift(k, mul(sub(k.goal, k.moved), dt / Math.min(1.5 + k.goals / 2, hasGyro || !own ? 6 : 2.5)));   // quickly at first
      // Without GPS, or without a calm moment for a long time, the phone's own idea of gravity has to do
      if (!gps || k === calm) { if (own || Math.abs(len(raw) - 9.81) <= 0.6) shift(k, mul(sub(guess, k.up), dt / (gps ? 25 : own ? 3 : hasGyro ? 10 : 1.5))); }
    }
  }
  phoneUp = guess;
  // Standing still: what the gyroscope still reports is its own error
  if (spin && restAt && now - restAt > 3000 && len(spin) < 0.03) drift = add(drift, mul(sub(spin, drift), dt / 3));
  buffer.push({ t, lin: sub(raw, best.up), cal: sub(raw, calm.up), best: best.moved, calm: calm.moved, turn: turn ? dot(turn, unit(best.up)) : 0 });
  while (t - buffer[0].t > KEEP) buffer.shift();
  seen = now;

  // The phone was put at another angle: what was learned no longer fits, so start again by itself
  const up = gravity();
  if (!startedAt) startedAt = now;
  if (!mount) { if (now - startedAt > 2000) mount = unit(up); }
  else if (angle(up, mount) <= MOVED) tiltedAt = 0;
  else if (!tiltedAt) tiltedAt = now;
  else if (now - tiltedAt > 2000) { const had = learned(); forget(); mount = unit(up); tiltedAt = 0; save(); if (had) tell("Phone moved: the G-meter is recalibrating itself"); }
}

function axes() {
  const down = unit(mul(gravity(), -1));
  let f = flat([0, 0, -1], down);                                 // out of the back of the phone
  if (len(f) < 0.2) f = flat([0, 1, 0], down);                    // phone lying flat
  if (learned()) { const l = flat(sum, down); if (len(l) > 0.5) f = l; }
  const forward = unit(f);
  return { forward, side: unit(cross(down, forward)) };           // side points to the right
}
// The acceleration at time `at`, smoothed with readings from before and after it, so smoothing adds no delay.
// A straight line is fitted through the nearby readings, which stays true when few of them are newer than `at`.
function around(at) {
  let w0 = 0, w1 = 0, w2 = 0, a = [0, 0, 0], b = [0, 0, 0];
  const key = learned() ? "lin" : "cal";
  for (let i = buffer.length - 1; i >= 0; i--) {
    const s = buffer[i], d = s.t - at; if (d > SMOOTH * 3) continue; if (d < -SMOOTH * 3) break;
    const w = Math.exp(-d * d / (2 * SMOOTH * SMOOTH));
    w0 += w; w1 += w * d; w2 += w * d * d; a = add(a, mul(s[key], w)); b = add(b, mul(s[key], w * d));
  }
  const k = w0 * w2 - w1 * w1;
  return w0 < 1e-6 ? null : k < 1 ? mul(a, 1 / w0) : mul(sub(mul(a, w2), mul(b, w1)), 1 / k);
}
// null when the phone has given no reading in the last second
export function reading(at = performance.now()) {
  if (!best.up || performance.now() - seen >= 1000) return null;
  const lin = around(Math.min(at, last)) || [0, 0, 0], { forward, side } = axes();
  return { forward: dot(lin, forward) / G, side: dot(lin, side) / G };
}
// For the check: how often the sensor reports, and the gravity it measures (9.8 when it works properly)
export const health = () => best.up && performance.now() - seen < 1000 ? { perSecond, gravity: len(gravity()) } : null;

// Called on every GPS fix with the speed (m/s), and the speed change (m/s²) and turn to the right (rad/s) since the fix before
export function teach(change, speed, turn = null) {
  const now = performance.now(), from = taughtAt - LATE, to = now - LATE; taughtAt = now;
  if (speed == null || speed > 0.4) restAt = 0; else if (!restAt) restAt = now;
  if (!best.up || change == null || speed == null || Math.abs(change) > 12 || now - born < 1500) return;
  const part = buffer.filter(s => s.t > from && s.t <= to); if (part.length < 5) return;
  const mean = key => mul(part.reduce((a, s) => add(a, s[key]), [0, 0, 0]), 1 / part.length);
  const { forward, side } = axes(), corner = hasGyro ? -speed * part.reduce((a, s) => a + s.turn, 0) / part.length : turn == null ? null : speed * turn;   // turning right is negative about "up"
  gpsAt = now;
  // Whatever was felt beyond the real acceleration is a wrong idea of gravity
  const felt = mean("cal"), wrong = sub(mean("lin"), add(mul(forward, change), mul(side, corner || 0)));
  const known = corner != null && Math.abs(corner) < 12;            // otherwise leave the sideways part alone
  best.goal = add(mean("best"), known ? wrong : sub(wrong, mul(side, dot(wrong, side)))); best.goals++;
  calm.goal = Math.abs(change) < 0.4 && (known ? Math.abs(corner) < 0.4 : speed < 1) ? add(mean("calm"), felt) : null; if (calm.goal) calm.goals++;

  const up = calm.up;
  if (tiltedAt || Math.abs(change) <= 1.2) return;
  const h = flat(felt, unit(up));
  if (len(h) < 0.8) return;                                       // the sensor did not feel it: no direction to learn
  const d = mul(unit(h), Math.sign(change)), before = learned();
  recent.push(d); if (recent.length > FEW) recent.shift();
  // The phone was turned in its mount, which gravity does not show: the last few speed changes all point another way
  if (learned() && agree() && angle(flat(sum, unit(up)), recent.reduce(add)) > TURNED) {
    sum = recent.reduce(add); samples = ENOUGH; save(); tell("G-meter recalibrated itself"); return;
  }
  if (samples >= MEMORY) sum = mul(sum, 1 - 1 / MEMORY);
  sum = add(sum, d); samples = Math.min(MEMORY, samples + 1);
  if (learned()) { save(); if (!before) { best = { ...calm, goal: null }; for (const r of buffer) { r.lin = r.cal; r.best = r.calm; } } }
}
function restart() { best = tracker(); calm = tracker(); phoneUp = null; born = 0; buffer = []; last = 0; gpsAt = -1e9; }
export function recalibrate() { forget(); restart(); mount = null; startedAt = 0; tiltedAt = 0; settings.set("forward", null); }

// Must be called directly inside a tap: iPhone refuses the request otherwise
export function start() {
  const D = window.DeviceMotionEvent;
  if (!D) return Promise.resolve("unsupported");
  const asked = D.requestPermission ? D.requestPermission().catch(() => "denied") : Promise.resolve("granted");
  removeEventListener("devicemotion", onMotion); addEventListener("devicemotion", onMotion);
  return asked;
}
export function stop() { removeEventListener("devicemotion", onMotion); restart(); seen = 0; startedAt = 0; tiltedAt = 0; restAt = 0; }
