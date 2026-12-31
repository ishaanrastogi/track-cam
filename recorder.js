// Turns the canvas and the microphone into one video, with a CSV row for every second
import * as store from "./store.js";
import { ordinary } from "./mp4.js";

const TYPES = {
  sound: ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"],
  silent: ["video/mp4;codecs=avc1.42E01F", "video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"],
};
export const HEADER = "time,video_seconds,latitude,longitude,accuracy_m,speed_kmh,heading_deg,forward_g,sideways_g";
const pad = n => String(n).padStart(2, "0");
const stamp = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function localTime(d) {
  const o = -d.getTimezoneOffset(), a = Math.abs(o);
  return `${stamp(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, "0")}${o < 0 ? "-" : "+"}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
const cell = (v, digits) => v == null ? "" : v.toFixed(digits);

export const supported = () => !!window.MediaRecorder && !!HTMLCanvasElement.prototype.captureStream;
let now = null;                               // the recording in progress
export const active = () => !!now;
export const seconds = () => now && now.t0 ? (performance.now() - now.t0) / 1000 : 0;

// late: how long ago (ms) the picture being recorded was taken
export async function start(canvas, mic, onFail, late = 0) {
  const stream = canvas.captureStream(30);
  const track = mic && mic.getAudioTracks().find(t => t.readyState === "live");
  if (track) stream.addTrack(track);
  const type = TYPES[track ? "sound" : "silent"].find(t => MediaRecorder.isTypeSupported(t));
  // A key frame every second also closes a piece of the MP4 every second, so a crash loses about a second
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 5000000, videoKeyFrameIntervalDuration: 1000, ...(track ? { audioBitsPerSecond: 128000 } : {}) });
  const d = new Date(), kind = (rec.mimeType || type || "video/webm").split(";")[0];
  const info = { id: d.getTime(), name: `TrackCam_${stamp(d)}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`, type: kind, done: false, saved: false, seconds: 0, bytes: 0, sound: !!track, late };
  await store.put(info);
  const r = { rec, info, stream, t0: 0, chunk: 0, row: 0, lateSum: 0, lateN: 0, nextRow: 0, writes: new Set(), unlock: null };
  const write = p => { r.writes.add(p); p.catch(e => { console.error(e); onFail("The phone could not store any more video"); }).finally(() => r.writes.delete(p)); };
  r.write = write;
  // Another tab can tell a recording in progress from an unfinished one by this lock
  if (navigator.locks) navigator.locks.request("trackcam-" + info.id, () => new Promise(ok => { r.unlock = ok; }));
  rec.ondataavailable = e => { if (e.data && e.data.size) { info.bytes += e.data.size; write(store.addChunk(info.id, r.chunk++, e.data)); } };
  rec.onerror = () => onFail("The phone stopped the recording");
  rec.addEventListener("stop", () => { if (now === r) onFail("The phone stopped the recording"); });
  try { await new Promise((ok, no) => { rec.addEventListener("start", ok, { once: true }); rec.addEventListener("error", no, { once: true }); setTimeout(() => no(new Error("the phone's video recorder did not answer")), 5000); rec.start(1000); }); }
  catch (e) { rec.ondataavailable = null; if (rec.state !== "inactive") rec.stop(); stream.getVideoTracks().forEach(t => t.stop()); if (r.unlock) r.unlock(); store.remove(info.id).catch(() => {}); throw e; }
  r.t0 = performance.now(); now = r;
}

// Called for every drawn frame; writes a row when a new second begins
export function tick(gps, imu, late) {
  if (!now) return;
  if (late != null) { now.lateSum += late; now.lateN++; }
  const s = seconds(); if (s < now.nextRow) return;
  now.nextRow = Math.floor(s) + 1; now.info.seconds = s;
  const g = gps || {}, m = imu || {};
  now.write(store.addRow(now.info.id, now.row++, [localTime(new Date()), s.toFixed(2), cell(g.lat, 6), cell(g.lon, 6), cell(g.acc, 1), g.speed == null ? "" : (g.speed * 3.6).toFixed(1), cell(g.heading, 0), cell(m.forward, 3), cell(m.side, 3)].join(",")));
}

export async function stop() {
  const r = now; if (!r) return null;
  r.info.seconds = seconds(); now = null;
  if (r.rec.state !== "inactive") await new Promise(ok => { r.rec.addEventListener("stop", ok, { once: true }); setTimeout(ok, 5000); r.rec.stop(); });
  await Promise.allSettled([...r.writes]);
  r.stream.getVideoTracks().forEach(t => t.stop());
  r.info.done = true; if (r.lateN) r.info.late = r.lateSum / r.lateN;
  await store.put(r.info).catch(console.error);
  if (r.unlock) r.unlock();
  return r.info;
}

// What is on the phone, including recordings that a crash or a closed page cut short
export async function list() {
  const held = navigator.locks ? new Set((await navigator.locks.query()).held.map(l => l.name)) : new Set();
  const out = [];
  for (const info of await store.list()) {
    if (now && now.info.id === info.id || held.has("trackcam-" + info.id)) continue;
    if (!info.done) {
      const parts = await store.chunks(info.id);
      if (!parts.length) { await store.remove(info.id); continue; }
      Object.assign(info, { done: true, recovered: true, bytes: parts.reduce((a, b) => a + b.size, 0), seconds: parts.length });
      await store.put(info);
    }
    out.push(info);
  }
  return out;
}
export async function files(info) {
  const ext = /mp4/.test(info.type) ? "mp4" : "webm";
  const [parts, rows] = [await store.chunks(info.id), await store.rows(info.id)];
  let video = new Blob(parts, { type: info.type });
  if (ext === "mp4") try { video = await ordinary(video, new Date(info.id), Math.max(0, Math.min(400, info.late || 0))) || video; } catch (e) { console.error(e); }      // the browser's own file still plays
  return { video: new File([video], `${info.name}.${ext}`, { type: info.type }), csv: new File([HEADER + "\n" + rows.join("\n") + "\n"], info.name + ".csv", { type: "text/csv" }) };
}
export const markSaved = info => { info.saved = true; return store.put(info); };
export const remove = info => store.remove(info.id);
