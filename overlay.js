// Everything drawn on the 1280x720 video: road picture, cabin inset, title panel and data panel.
// The app shows this same canvas on screen, so the driver sees exactly what is recorded.
export const W = 1280, H = 720;
const FONT = 'system-ui, -apple-system, Roboto, "Segoe UI", sans-serif';
const pad = n => String(n).padStart(2, "0");
const logo = new Image(); logo.src = new URL("./logo.svg", import.meta.url).href;

function box(g, x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }
function glass(g, x, y, w, h, r) { box(g, x, y, w, h, r); g.fillStyle = "rgba(8,12,20,.58)"; g.fill(); g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = 1.5; g.stroke(); }
function text(g, t, x, y, size, color = "#fff", weight = 700, align = "left") { g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.fillText(t, x, y); }

// Fills the box with the source, cropped to fit and never stretched
export function cover(g, src, sw, sh, x, y, w, h, zoom = 1) {
  const k = Math.max(w / sw, h / sh) * zoom, cw = w / k, ch = h / k;
  g.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h);
}
// The cabin picture is drawn small so the road ahead stays clear
export function inset(g, src, sw, sh, w = 347, h = 195) {
  const x = W - w - 27, y = 27;
  g.save(); box(g, x, y, w, h, 18); g.clip(); cover(g, src, sw, sh, x, y, w, h); g.restore();
  box(g, x, y, w, h, 18); g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 3; g.stroke();
}
export function duration(s) { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600); return (h ? h + ":" : "") + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60); }

const layer = (w, h) => { const c = Object.assign(document.createElement("canvas"), { width: w, height: h }); return { c, g: c.getContext("2d"), key: null }; };
const top = layer(420, 106), bottom = layer(602, 127), logoAt72 = layer(72, 72);
export const ready = () => logo.decode().then(() => { logoAt72.g.drawImage(logo, 0, 0, 72, 72); logoAt72.key = 1; top.key = null; }).catch(() => {});
const dot = layer(18, 18); dot.g.beginPath(); dot.g.arc(9, 9, 9, 0, 7); dot.g.fillStyle = "#5BD8FF"; dot.g.fill();

// Repaints a panel only when its text changed. Painting text is the slow part, and it changes a few times a second at most.
function paint(l, key, fn) {
  if (l.key === key) return;
  l.key = key; l.g.clearRect(0, 0, l.c.width, l.c.height); l.g.save(); l.g.translate(1, 1); fn(l.g); l.g.restore();
}

// d: { now: Date, recording, seconds, gps: { lat, lon, acc, speed } | null, imu: { forward, side } | null, trail: [[side, forward]], trip, total }
export function panels(g, d) {
  const n = d.now, time = duration(d.seconds), lit = !d.recording ? 0 : Math.floor(d.seconds) % 2 ? 1 : 2;
  const line = `${d.recording ? "Recording" : "Ready"} · ${n.getDate()}/${n.getMonth() + 1}/${n.getFullYear()} ${pad(n.getHours())}:${pad(n.getMinutes())}:${pad(n.getSeconds())}`;
  const place = d.gps ? `${d.gps.lat.toFixed(6)}, ${d.gps.lon.toFixed(6)}  ±${Math.round(d.gps.acc)} m` : "No GPS";
  paint(top, [time, lit, line, place].join("|"), g => {
    glass(g, 0, 0, 418, 104, 18);
    if (logoAt72.key) g.drawImage(logoAt72.c, 14, 16);
    text(g, "Track Cam", 101, 35, 25, "#fff", 800);
    g.beginPath(); g.arc(315, 27, 7, 0, 7); g.fillStyle = ["rgba(255,255,255,.3)", "rgba(255,90,110,.35)", "#ff5a6e"][lit]; g.fill();
    text(g, time, 402, 35, 23, "#fff", 700, "right");
    text(g, line, 101, 61, 16, "rgba(255,255,255,.85)", 500);
    text(g, place, 101, 86, 16, d.gps ? "rgba(255,255,255,.85)" : "#ff9aa6", 500);
  });
  g.drawImage(top.c, 26, 26);

  const x = 27, h = 125, y = H - h - 27, cy = y + h / 2, cx = x + 230, R = 51;
  const speed = d.gps && d.gps.speed != null ? String(Math.round(d.gps.speed * 3.6)) : "--", trip = d.trip.toFixed(1);
  const force = d.imu ? Math.hypot(d.imu.side, d.imu.forward).toFixed(2) + " g" : "-- g", total = (d.total < 100 ? d.total.toFixed(1) : Math.round(d.total)) + " km total";
  // The digits of the g figure change too fast to read at 30 a second: every other picture is enough
  const now = performance.now(); if (now - forceAt >= 50 || !d.imu) { shown = force; forceAt = now; }
  paint(bottom, [speed, shown, trip, total].join("|"), g => {
    glass(g, 0, 0, 600, h, 20);
    text(g, speed, 80, 73, 60, "#fff", 800, "center");
    text(g, "KM/H", 80, 104, 17, "rgba(255,255,255,.8)", 600, "center");
    g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = 1.5;
    for (const r of [R, R / 2]) { g.beginPath(); g.arc(230, h / 2, r, 0, 7); g.stroke(); }
    g.beginPath(); g.moveTo(230 - R, h / 2); g.lineTo(230 + R, h / 2); g.moveTo(230, h / 2 - R); g.lineTo(230, h / 2 + R); g.stroke();
    text(g, shown, 325, 61, 33, "#fff", 800);
    text(g, "G-force", 325, 87, 16, "rgba(255,255,255,.8)", 500);
    text(g, trip, 465, 61, 33, "#fff", 800);
    text(g, "km trip", 465, 87, 16, "rgba(255,255,255,.8)", 500);
    text(g, total, 465, 109, 15, "rgba(255,255,255,.7)", 500);
  });
  g.drawImage(bottom.c, x - 1, y - 1);
  if (!d.imu) return;
  // The dot shows the force felt in the seat: back when speeding up, forward when braking, right in a left turn
  const put = (side, fwd, r) => { const k = Math.min(1, 0.8 / (Math.hypot(side, fwd) || 1)) * R / 0.8; g.drawImage(dot.c, cx - side * k - r, cy + fwd * k - r, r * 2, r * 2); };
  d.trail.forEach(([s, f], i) => { g.globalAlpha = i / d.trail.length * .45; put(s, f, 3 + i / 9); });
  g.globalAlpha = 1; put(d.imu.side, d.imu.forward, 9);
}
let shown = "-- g", forceAt = 0;
