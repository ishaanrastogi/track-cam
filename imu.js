// Motion sensors to forward and sideways g, whatever angle the phone is mounted at.
import { settings } from "./settings.js";

const G = 9.80665;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mul = (a, k) => a.map(x => x * k), add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(...a), unit = a => mul(a, 1 / (len(a) || 1));
const flat = (a, down) => sub(a, mul(down, dot(a, down)));       // the part of a that lies on the road plane

// iPhones report every acceleration with the opposite sign to the web standard and Android
const SIGN = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? -1 : 1;
const ENOUGH = 25;

let up = null, smooth = [0, 0, 0], last = 0, seen = 0, latest = null;
let count = 0, countAt = 0, perSecond = 0;
let sum = [0, 0, 0], samples = 0, since = [0, 0, 0], sinceN = 0;
const saved = settings.get("forward", null);
if (saved) { sum = saved.sum; samples = saved.samples; }

function onMotion(e) {
  const r = e.accelerationIncludingGravity, l = e.acceleration;
  if (!r || r.x == null) return;
  const t = performance.now(), dt = last ? Math.min(0.2, (t - last) / 1000) : 1 / 60; last = t;
  count++; if (t - countAt >= 1000) { perSecond = countAt ? count * 1000 / (t - countAt) : 0; count = 0; countAt = t; }
  const raw = mul([r.x, r.y, r.z], SIGN), own = l && l.x != null ? mul([l.x, l.y, l.z], SIGN) : null;
  // At rest the sensor reads 1 g pointing up, because the mount pushes the phone up against gravity
  if (own) { const now = sub(raw, own); up = up ? add(up, mul(sub(now, up), 1 - Math.exp(-dt / 0.4))) : now; }
  else if (!up) up = raw;
  else if (Math.abs(len(raw) - 9.81) <= 0.6) up = add(up, mul(sub(raw, up), 1 - Math.exp(-dt / 1.5)));
  smooth = add(smooth, mul(sub(own || sub(raw, up), smooth), 1 - Math.exp(-dt / 0.08)));
  since = add(since, smooth); sinceN++;

  const down = unit(mul(up, -1));
  let f = flat([0, 0, -1], down);                                 // out of the back of the phone
  if (len(f) < 0.2) f = flat([0, 1, 0], down);                    // phone lying flat
  if (samples >= ENOUGH) { const learned = flat(sum, down); if (len(learned) > 0.5) f = learned; }
  const forward = unit(f), side = unit(cross(down, forward));     // side points to the right
  latest = { forward: dot(smooth, forward) / G, side: dot(smooth, side) / G };
  seen = t;
}

// null when the phone has given no reading in the last second
export const reading = () => latest && performance.now() - seen < 1000 ? latest : null;
// For the check: how often the sensor reports, and the gravity it measures (9.8 when it works properly)
export const health = () => reading() ? { perSecond, gravity: len(up) } : null;
export const learned = () => samples >= ENOUGH;

// Called on every GPS fix with the speed change GPS measured since the one before (m/s²)
export function teach(change) {
  const mean = mul(since, 1 / (sinceN || 1)); since = [0, 0, 0]; sinceN = 0;
  if (!up || change == null || Math.abs(change) <= 1.2) return;
  const h = flat(mean, unit(up));
  if (len(h) < 0.8) return;                                       // the sensor did not feel it: no direction to learn
  sum = add(sum, mul(unit(h), Math.sign(change))); samples++;
  if (samples >= ENOUGH) settings.set("forward", { sum, samples });
}
export function recalibrate() {
  sum = [0, 0, 0]; samples = 0; up = null; smooth = [0, 0, 0]; latest = null;
  settings.set("forward", null);
}

// Must be called directly inside a tap: iPhone refuses the request otherwise
export function start() {
  const D = window.DeviceMotionEvent;
  if (!D) return Promise.resolve("unsupported");
  const asked = D.requestPermission ? D.requestPermission().catch(() => "denied") : Promise.resolve("granted");
  removeEventListener("devicemotion", onMotion); addEventListener("devicemotion", onMotion);
  return asked;
}
export function stop() { removeEventListener("devicemotion", onMotion); latest = null; }
