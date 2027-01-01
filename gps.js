// Position, speed, heading and distance
import { settings } from "./settings.js";
import { teach } from "./imu.js";

const RECENT = 3000;                       // an older position is never shown or saved as the current one
let watch = null, fix = null, got = 0, prev = null, anchor = null;
export const odo = { trip: 0, total: settings.get("total-km", 0) };
export const state = { error: null };

export function metres(a, b) {
  const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
function bearing(a, b) {
  const r = Math.PI / 180, y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
const number = v => v != null && !isNaN(v) ? v : null;

function onPosition(p) {
  const c = p.coords, now = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, at: p.timestamp || Date.now() };
  if (Date.now() - now.at > 10000) return;                         // the phone handed over an old position
  let speed = number(c.speed), heading = number(c.heading), change = null, turn = null;
  const dt = prev ? (now.at - prev.at) / 1000 : 0;
  if (prev && dt > 0) {
    const d = metres(prev, now);
    if (dt < 10) { if (speed == null) speed = d / dt; if (heading == null && d > 4) heading = bearing(prev, now); }
    if (speed != null && prev.speed != null && dt > 0.5 && dt < 3 && now.acc <= 30) {
      change = (speed - prev.speed) / dt;
      if (speed > 4 && heading != null && prev.heading != null) turn = ((heading - prev.heading + 540) % 360 - 180) * Math.PI / 180 / dt;
    }
  }
  teach(change, now.acc <= 30 ? speed : null, turn);
  if (now.acc <= 30) {
    if (anchor) {
      const d = metres(anchor, now), s = (now.at - anchor.at) / 1000;
      if (s > 0 && d / s >= 70) anchor = now;                      // a jump, not driving: carry on from here
      else if (s > 0 && d > Math.max(3, now.acc * 0.3)) { odo.trip += d / 1000; odo.total += d / 1000; settings.set("total-km", odo.total); anchor = now; }
    } else anchor = now;
  }
  fix = { ...now, speed: speed == null ? null : Math.max(0, speed), heading };
  prev = fix; got = performance.now(); state.error = null;
}
export const reading = () => fix && performance.now() - got < RECENT ? fix : null;
export function resetTrip() { odo.trip = 0; }
export function start() {
  if (!navigator.geolocation) { state.error = "This browser has no GPS"; return; }
  if (watch != null) return;
  state.error = null;
  watch = navigator.geolocation.watchPosition(onPosition, e => { state.error = e.code === 1 ? "denied" : "no signal"; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
export function stop() { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; fix = prev = anchor = null; state.error = null; }
