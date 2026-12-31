// The cameras a phone offers for the road, as Camera 1 (wide), Camera 2 (1x), Camera 3 (2x) and any others it has.
// A browser only sees the lenses the phone maker shows to it. A missing one stays in the list, marked as not available.
import { settings } from "./settings.js";

export const APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const ANDROID = /Android/.test(navigator.userAgent);
const WIDE = APPLE ? 0.5 : 0.6;
let back = [], range = null, chosen = settings.get("lens", "main");
export const choice = () => chosen;
export function choose(key) { chosen = key; settings.set("lens", key); }

// Reads the phone's cameras. Their names are only given once camera access is allowed.
export async function look() {
  try {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput" && d.label);
    const rear = d => { const f = d.getCapabilities && d.getCapabilities().facingMode; return f && f.length ? f.includes("environment") : /back|rear|environment/i.test(d.label); };
    back = all.filter(d => rear(d) && !/infrared|dual|triple/i.test(d.label));
  } catch (_) { back = []; }
}
// What the 1x camera itself can zoom, known once it is open
export function zoomRange(track) { const z = track.getCapabilities && track.getCapabilities().zoom; if (z) range = z; return z || null; }

const find = re => back.find(d => re.test(d.label));
// One entry per button: { key, name, size, device, zoom, missing }
export function list(oneAtATime) {
  const main = (APPLE && find(/^back camera$/i)) || back.find(d => !/ultra|tele|wide/i.test(d.label)) || back[0], wide = find(/ultra/i), tele = find(/tele/i);
  const others = back.filter(d => d !== main && d !== wide && d !== tele);
  const out = [];
  if (wide) out.push({ key: "wide", size: WIDE + "x", device: wide.deviceId, zoom: 1 });
  else if (range && range.min <= 0.8) out.push({ key: "wide", size: WIDE + "x", zoom: Math.max(range.min, WIDE) });
  else if (others.length) { const d = others.shift(); out.push({ key: "wide", size: "other lens", device: d.deviceId, zoom: 1 }); }
  else out.push({ key: "wide", size: WIDE + "x", missing: true });
  out.push({ key: "main", size: "1x", zoom: 1 }, { key: "x2", size: "2x", zoom: 2 });
  if (tele) out.push({ key: "tele", size: "telephoto", device: tele.deviceId, zoom: 1 });
  others.forEach((d, i) => out.push({ key: "other" + i, size: "other lens", device: d.deviceId, zoom: 1 }));
  out.forEach((l, i) => { l.name = "Camera " + (i + 1); });
  if (oneAtATime) out.push({ key: "front", name: "Front", size: "cabin" });
  return out;
}
export const current = one => { const l = list(one), c = l.find(x => x.key === chosen && !x.missing); return c || l.find(x => x.key === "main"); };
