// Puts the road picture, the cabin picture and the G-meter at the same moment.
//
// Every picture reaches the browser some time after it was taken, and the two cameras differ. That delay is measured on the phone
// itself: when the phone is turned, the gyroscope feels it at once and the picture shows it later. The shift that makes the two
// match is the delay. Pictures then wait in a short queue until road and cabin pictures of the same moment are both there.
import { settings } from "./settings.js";

const QUEUE = 8, HOLD = 160;               // pictures kept per camera; longest wait for the other camera (ms)
const canvas = (w, h) => { const c = Object.assign(document.createElement("canvas"), { width: w, height: h }); return { c, g: c.getContext("2d", { alpha: false }) }; };
const make = (w, h) => ({ w, h, ring: [], next: 0, queue: [], lens: "main", seen: null, pairs: [], found: [], fit: null });
const side = { rear: make(1280, 720), front: make(640, 360) };
const saved = settings.get("delays", {});

// ── Delay of each camera ──
// The extra delay on top of the time the browser stamps on a picture (ms). Until it is measured, a usual value stands in.
const known = which => saved[which + ":" + side[which].lens] ?? (which === "rear" ? saved["rear:main"] : undefined);
export const measured = which => known(which) != null;
const USUAL = 70;
function taken(which, meta, now) {
  const age = meta && meta.captureTime != null ? now - meta.captureTime : null, good = age != null && age >= -5 && age <= 500, stamp = good ? now - Math.max(0, age) : now;
  const d = known(which);
  // Some phones stamp a picture when it arrives, not when it was taken. None delivers one within 45 ms, so such a stamp is of that kind.
  return { stamp, at: stamp - (d ?? (good ? (age < 45 ? USUAL : 0) : USUAL + 30)) };
}
export function lens(which, key) { const s = side[which]; if (s.lens !== key) { s.lens = key; s.pairs = []; s.found = []; } s.queue = []; s.seen = null; }

// ── Gyroscope ──
let turns = [], angle = [0, 0, 0], lastTurn = 0, busyUntil = 0;
export function onTurn(e) {
  const r = e.rotationRate; if (!r || r.alpha == null) return;
  const now = performance.now(), t = Math.abs(now - e.timeStamp) < 1000 ? e.timeStamp : now, v = [r.alpha, r.beta, r.gamma], dt = lastTurn ? Math.max(0, Math.min(0.1, (t - lastTurn) / 1000)) : 0;
  if (dt === 0 && turns.length) return;
  const w = turns.length ? turns[turns.length - 1].v : v; lastTurn = t;
  angle = angle.map((a, i) => a + (v[i] + w[i]) / 2 * dt);
  turns.push({ t, v, a: angle }); while (t - turns[0].t > 9000) turns.shift();
  if (Math.hypot(...v) > 12) busyUntil = now + 700;                // only look at pictures while the phone is really being turned
}
function angleAt(t) {
  let lo = 0, hi = turns.length - 1; if (hi < 1 || t < turns[0].t || t > turns[hi].t) return null;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (turns[m].t <= t) lo = m; else hi = m; }
  const a = turns[lo], b = turns[hi], k = (t - a.t) / (b.t - a.t || 1); return a.a.map((x, i) => x + (b.a[i] - x) * k);
}

// ── How far the picture moved since the one before ──
const PW = 96, PH = 54, small = Object.assign(document.createElement("canvas"), { width: PW, height: PH }).getContext("2d", { willReadFrequently: true });
function profiles(video) {
  small.drawImage(video, 0, 0, PW, PH); const d = small.getImageData(0, 0, PW, PH).data, x = new Float32Array(PW), y = new Float32Array(PH);
  for (let j = 0, k = 0; j < PH; j++) for (let i = 0; i < PW; i++, k += 4) { const v = d[k] + 2 * d[k + 1] + d[k + 2]; x[i] += v / PH; y[j] += v / PW; }
  // Differences between neighbours, so a change of brightness does not look like movement
  const edge = p => p.map((v, i) => i ? v - p[i - 1] : 0); return [edge(x), edge(y)];
}
function moved(a, b, most) {                                       // b(i) = a(i - shift), to a fraction of a pixel
  const cost = s => { let c = 0, n = 0; for (let i = Math.max(1, 1 + s); i < Math.min(a.length, a.length + s); i++) { c += (b[i] - a[i - s]) ** 2; n++; } return c / n; };
  let best = 0, low = Infinity; const all = []; for (let s = -most; s <= most; s++) { const c = cost(s); all.push(c); if (c < low) { low = c; best = s; } }
  if (Math.abs(best) === most) return null;
  const l = all[best + most - 1], r = all[best + most + 1], mean = all.reduce((p, c) => p + c, 0) / all.length;
  return low > mean * 0.6 ? null : best + (l - r) / (2 * (l - 2 * low + r) || 1);      // null: nothing recognisable to follow
}

// Least squares with the three turning axes and a constant; returns how much of the movement the turning explains (0 to 1)
function explained(rows, ys) {
  const n = 4, m = Array.from({ length: n }, () => new Float64Array(n + 1)); let sum = 0, sq = 0;
  rows.forEach((r, k) => { const x = [...r, 1], y = ys[k]; sum += y; sq += y * y; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) m[i][j] += x[i] * x[j]; m[i][n] += x[i] * y; } });
  const right = m.map(r => r[n]); for (let i = 0; i < 3; i++) m[i][i] += 0.05 * rows.length * 0.01;
  for (let i = 0; i < n; i++) {
    let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(m[j][i]) > Math.abs(m[p][i])) p = j; [m[i], m[p]] = [m[p], m[i]]; if (Math.abs(m[i][i]) < 1e-9) return { left: sq, all: sq };
    for (let j = 0; j < n; j++) if (j !== i) { const f = m[j][i] / m[i][i]; for (let k = i; k <= n; k++) m[j][k] -= f * m[i][k]; }
  }
  let fit = 0; for (let i = 0; i < n; i++) fit += m[i][n] / m[i][i] * right[i];
  return { left: sq - fit, all: sq - sum * sum / ys.length };
}
function match(pairs, d) {
  const rows = [], xs = [], ys = [];
  for (const p of pairs) { const a = angleAt(p.from - d), b = angleAt(p.to - d); if (a && b) { rows.push(b.map((v, i) => v - a[i])); xs.push(p.x); ys.push(p.y); } }
  if (rows.length < 50) return 0;
  const x = explained(rows, xs), y = explained(rows, ys); return 1 - (x.left + y.left) / (x.all + y.all || 1);
}
export let news = null; export const onMeasured = fn => { news = fn; };
function measure(which) {
  const s = side[which], now = performance.now(); s.pairs = s.pairs.filter(p => now - p.to < 7000);
  if (s.pairs.length < 70) return;
  let best = -1, at = 0; const f = []; for (let d = -60; d <= 320; d += 5) { const v = match(s.pairs, d); f.push(v); if (v > best) { best = v; at = f.length - 1; } }
  s.fit = best; if (best < 0.75 || at < 8 || at > f.length - 9 || best - Math.max(f[at - 8], f[at + 8]) < 0.04) return;
  const l = f[at - 1], r = f[at + 1], d = -60 + 5 * (at + (l - r) / (2 * (l - 2 * best + r) || 1));
  s.found.push(d); if (s.found.length > 5) s.found.shift();
  const last = s.found.slice(-3); if (last.length < 3 || Math.max(...last) - Math.min(...last) > 12) return;     // three results in a row must agree
  const fresh = !measured(which); saved[which + ":" + s.lens] = [...last].sort((a, b) => a - b)[1]; settings.set("delays", saved);
  if (fresh && news) news(which);
}
let measuredAt = 0, quiet = false;
export const pause = on => { quiet = on; };                        // no measuring while recording: the phone has enough to do
function follow(which, video, stamp, now) {
  const s = side[which]; if (quiet || now > busyUntil || !turns.length) { s.seen = null; return; }
  const p = profiles(video);
  if (s.seen && stamp > s.seen.stamp && stamp - s.seen.stamp < 150) { const x = moved(s.seen.p[0], p[0], 22), y = moved(s.seen.p[1], p[1], 14); if (x != null && y != null) s.pairs.push({ from: s.seen.stamp, to: stamp, x, y }); }
  s.seen = { p, stamp };
}
export function work() { const now = performance.now(); if (quiet || now - measuredAt < 900) return; measuredAt = now; measure("rear"); measure("front"); }

// ── Queue ──
// Called for every new camera picture; paint(g, w, h) draws it, already cropped
export function add(which, video, meta, paint) {
  const s = side[which], now = performance.now(), { stamp, at } = taken(which, meta, now);
  follow(which, video, stamp, now);
  if (s.ring.length < QUEUE) s.ring.push(canvas(s.w, s.h));
  const slot = s.ring[s.next % s.ring.length]; s.next++;
  s.queue = s.queue.filter(f => f.slot !== slot); paint(slot.g, s.w, s.h); s.queue.push({ slot, at, came: now });
}
let shown = null;
export const clear = () => { shown = null; for (const s of Object.values(side)) { s.queue = []; s.seen = null; } };
// The next moment to draw: { road, cabin, at }, or null when nothing new is ready. main is the camera that fills the picture.
export function next(main, second) {
  const s = side[main], now = performance.now(), after = shown && shown.main === main ? shown.at : -Infinity;
  const waiting = s.queue.filter(f => f.at > after), f = waiting[0]; if (!f) return null;
  let mate = null;
  if (second) {
    const q = side[second].queue, last = q[q.length - 1];
    if (q.length > 1 && last.at < f.at - (last.at - q[0].at) / (q.length - 1) / 2 && now - f.came < HOLD && waiting.length < QUEUE - 2) return null;       // the picture that belongs with it is still on its way
    for (const c of q) if (!mate || Math.abs(c.at - f.at) < Math.abs(mate.at - f.at)) mate = c;
  }
  shown = { main, at: f.at, picture: f.slot.c, mate: mate && mate.slot.c, apart: mate ? mate.at - f.at : null, late: now - f.at }; return shown;
}
export const current = () => shown;
export const state = which => ({ delay: known(which), fit: side[which].fit, found: side[which].found });
