// Everything drawn on the 1280x720 video: road picture, cabin inset, title panel and data panel.
// The app shows this same canvas on screen, so the driver sees exactly what is recorded.
export const W = 1280, H = 720;
const FONT = 'system-ui, -apple-system, Roboto, "Segoe UI", sans-serif';
const pad = n => String(n).padStart(2, "0");
const logo = new Image(); logo.src = new URL("./logo.svg", import.meta.url).href;
export const ready = () => logo.decode().catch(() => {});

function box(g, x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }
function glass(g, x, y, w, h, r) { box(g, x, y, w, h, r); g.fillStyle = "rgba(8,12,20,.58)"; g.fill(); g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = 1.5; g.stroke(); }
function text(g, t, x, y, size, color = "#fff", weight = 700, align = "left") { g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.fillText(t, x, y); }

// Fills the box with the source, cropped to fit and never stretched
export function cover(g, src, sw, sh, x, y, w, h) {
  const k = Math.max(w / sw, h / sh), cw = w / k, ch = h / k;
  g.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h);
}
// The cabin picture is drawn small so the road ahead stays clear
export function inset(g, src, sw, sh, w = 347, h = 195) {
  const x = W - w - 27, y = 27;
  g.save(); box(g, x, y, w, h, 18); g.clip(); cover(g, src, sw, sh, x, y, w, h); g.restore();
  box(g, x, y, w, h, 18); g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 3; g.stroke();
}
export function duration(s) { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600); return (h ? h + ":" : "") + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60); }

// d: { now: Date, recording, seconds, gps: { lat, lon, acc, speed } | null, imu: { forward, side } | null, trail: [[side, forward]], trip, total }
export function panels(g, d) {
  g.textBaseline = "alphabetic";
  const n = d.now;
  glass(g, 27, 27, 418, 104, 18);
  if (logo.complete && logo.naturalWidth) g.drawImage(logo, 41, 43, 72, 72);
  text(g, "Track Cam", 128, 62, 25, "#fff", 800);
  g.beginPath(); g.arc(342, 54, 7, 0, 7); g.fillStyle = !d.recording ? "rgba(255,255,255,.3)" : Math.floor(d.seconds) % 2 ? "rgba(255,90,110,.35)" : "#ff5a6e"; g.fill();
  text(g, duration(d.seconds), 429, 62, 23, "#fff", 700, "right");
  text(g, `${d.recording ? "Recording" : "Ready"} · ${n.getDate()}/${n.getMonth() + 1}/${n.getFullYear()} ${pad(n.getHours())}:${pad(n.getMinutes())}:${pad(n.getSeconds())}`, 128, 88, 16, "rgba(255,255,255,.85)", 500);
  text(g, d.gps ? `${d.gps.lat.toFixed(6)}, ${d.gps.lon.toFixed(6)}  ±${Math.round(d.gps.acc)} m` : "No GPS", 128, 113, 16, d.gps ? "rgba(255,255,255,.85)" : "#ff9aa6", 500);

  const x = 27, h = 125, y = H - h - 27, cy = y + h / 2, cx = x + 230, R = 51;
  glass(g, x, y, 600, h, 20);
  text(g, d.gps && d.gps.speed != null ? String(Math.round(d.gps.speed * 3.6)) : "--", x + 80, y + 73, 60, "#fff", 800, "center");
  text(g, "KM/H", x + 80, y + 104, 17, "rgba(255,255,255,.8)", 600, "center");
  g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = 1.5;
  for (const r of [R, R / 2]) { g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke(); }
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
  if (d.imu) {
    const at = (side, fwd) => { const k = Math.min(1, 0.8 / (Math.hypot(side, fwd) || 1)) * R / 0.8; return [cx + side * k, cy - fwd * k]; };
    d.trail.forEach(([s, f], i) => { const [px, py] = at(s, f); g.beginPath(); g.arc(px, py, 3 + i / 9, 0, 7); g.fillStyle = `rgba(91,216,255,${i / d.trail.length * .45})`; g.fill(); });
    const [px, py] = at(d.imu.side, d.imu.forward);
    g.beginPath(); g.arc(px, py, 9, 0, 7); g.fillStyle = "#5BD8FF"; g.fill();
  }
  text(g, d.imu ? Math.hypot(d.imu.side, d.imu.forward).toFixed(2) + " g" : "-- g", x + 325, y + 61, 33, "#fff", 800);
  text(g, "G-force", x + 325, y + 87, 16, "rgba(255,255,255,.8)", 500);
  text(g, d.trip.toFixed(1), x + 465, y + 61, 33, "#fff", 800);
  text(g, "km trip", x + 465, y + 87, 16, "rgba(255,255,255,.8)", 500);
  text(g, (d.total < 100 ? d.total.toFixed(1) : Math.round(d.total)) + " km total", x + 465, y + 109, 15, "rgba(255,255,255,.7)", 500);
}
