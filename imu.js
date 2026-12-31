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

let up = null, smooth = [0, 0, 0], last = 0, seen = 0, buffer = [];
let count = 0, countAt = 0, perSecond = 0;
let sum = [0, 0, 0], samples = 0, recent = [], since = [0, 0, 0], sinceN = 0;
let mount = null, startedAt = 0, tiltedAt = 0, bias = [0, 0, 0], rest = null, restAt = 0;
let tell = () => {};
export const onRecalibrated = fn => { tell = fn; };
const saved = settings.get("forward", null);
if (saved) { sum = saved.sum; samples = saved.samples; mount = saved.mount || null; }
const save = () => settings.set("forward", learned() ? { sum, samples: Math.max(samples, ENOUGH), mount } : null);

const agree = () => recent.length >= FEW && len(recent.reduce(add)) / recent.length > 0.9;
export const learned = () => samples >= ENOUGH || (samples >= FEW && agree());
function forget() { sum = [0, 0, 0]; samples = 0; recent = []; since = [0, 0, 0]; sinceN = 0; bias = [0, 0, 0]; rest = null; }

function onMotion(e) {
  onTurn(e);
  const r = e.accelerationIncludingGravity, l = e.acceleration;
  if (!r || r.x == null) return;
  const now = performance.now(), t = Math.abs(now - e.timeStamp) < 1000 ? e.timeStamp : now, dt = last ? Math.max(0, Math.min(0.2, (t - last) / 1000)) : 1 / 60; last = t;
  count++; if (now - countAt >= 1000) { perSecond = countAt ? count * 1000 / (now - countAt) : 0; count = 0; countAt = now; }
  const raw = mul([r.x, r.y, r.z], SIGN), own = l && l.x != null ? mul([l.x, l.y, l.z], SIGN) : null;
  // At rest the sensor reads 1 g pointing up, because the mount pushes the phone up against gravity
  if (own) { const g = sub(raw, own); up = up ? add(up, mul(sub(g, up), 1 - Math.exp(-dt / 0.4))) : g; }
  else if (!up) up = raw;
  else if (Math.abs(len(raw) - 9.81) <= 0.6) up = add(up, mul(sub(raw, up), 1 - Math.exp(-dt / 1.5)));
  const lin = sub(own || sub(raw, up), bias);
  smooth = add(smooth, mul(sub(lin, smooth), 1 - Math.exp(-dt / 0.08)));
  since = add(since, smooth); sinceN++;
  if (restAt) rest = rest ? add(rest, mul(sub(add(lin, bias), rest), 1 - Math.exp(-dt / 1))) : add(lin, bias);
  buffer.push({ t, lin }); while (buffer.length && t - buffer[0].t > 1200) buffer.shift();
  seen = now;

  // The phone was put at another angle: what was learned no longer fits, so start again by itself
  if (!startedAt) startedAt = now;
  if (!mount) { if (now - startedAt > 2000) mount = unit(up); }
  else if (angle(up, mount) <= MOVED) tiltedAt = 0;
  else if (!tiltedAt) tiltedAt = now;
  else if (now - tiltedAt > 2000) { const had = learned(); forget(); mount = unit(up); tiltedAt = 0; save(); if (had) tell("Phone moved: the G-meter is recalibrating itself"); }
}

function axes() {
  const down = unit(mul(up, -1));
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
  for (const s of buffer) {
    const d = s.t - at; if (Math.abs(d) > SMOOTH * 3) continue;
    const w = Math.exp(-d * d / (2 * SMOOTH * SMOOTH));
    w0 += w; w1 += w * d; w2 += w * d * d; a = add(a, mul(s.lin, w)); b = add(b, mul(s.lin, w * d));
  }
  const k = w0 * w2 - w1 * w1;
  return w0 < 1e-6 ? null : k < 1 ? mul(a, 1 / w0) : mul(sub(mul(a, w2), mul(b, w1)), 1 / k);
}
// null when the phone has given no reading in the last second
export function reading(at = performance.now()) {
  if (!up || performance.now() - seen >= 1000) return null;
  const lin = around(Math.min(at, last)) || smooth, { forward, side } = axes();
  return { forward: dot(lin, forward) / G, side: dot(lin, side) / G };
}
// For the check: how often the sensor reports, and the gravity it measures (9.8 when it works properly)
export const health = () => up && performance.now() - seen < 1000 ? { perSecond, gravity: len(up) } : null;

// Called on every GPS fix with the speed (m/s) and the speed change since the fix before (m/s²)
export function teach(change, speed) {
  const mean = mul(since, 1 / (sinceN || 1)); since = [0, 0, 0]; sinceN = 0;
  // Standing still for a few seconds: whatever the sensor still reports is its own error, so take that off
  const now = performance.now();
  if (speed == null || speed > 0.4) { restAt = 0; rest = null; }
  else if (!restAt) restAt = now;
  else if (now - restAt > 4000 && rest && len(rest) < 0.6) bias = add(bias, mul(sub(rest, bias), 0.3));

  if (!up || tiltedAt || change == null || Math.abs(change) <= 1.2) return;
  const h = flat(mean, unit(up));
  if (len(h) < 0.8) return;                                       // the sensor did not feel it: no direction to learn
  const d = mul(unit(h), Math.sign(change));
  recent.push(d); if (recent.length > FEW) recent.shift();
  // The phone was turned in its mount, which gravity does not show: the last few speed changes all point another way
  if (learned() && agree() && angle(flat(sum, unit(up)), recent.reduce(add)) > TURNED) {
    sum = recent.reduce(add); samples = ENOUGH; save(); tell("G-meter recalibrated itself"); return;
  }
  if (samples >= MEMORY) sum = mul(sum, 1 - 1 / MEMORY);
  sum = add(sum, d); samples = Math.min(MEMORY, samples + 1);
  if (learned()) save();
}
export function recalibrate() { forget(); up = null; smooth = [0, 0, 0]; buffer = []; mount = null; startedAt = 0; tiltedAt = 0; settings.set("forward", null); }

// Must be called directly inside a tap: iPhone refuses the request otherwise
export function start() {
  const D = window.DeviceMotionEvent;
  if (!D) return Promise.resolve("unsupported");
  const asked = D.requestPermission ? D.requestPermission().catch(() => "denied") : Promise.resolve("granted");
  removeEventListener("devicemotion", onMotion); addEventListener("devicemotion", onMotion);
  return asked;
}
export function stop() { removeEventListener("devicemotion", onMotion); buffer = []; seen = 0; last = 0; startedAt = 0; tiltedAt = 0; restAt = 0; }
