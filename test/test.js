// Track Cam phone test. Answers two questions before the recorder is built:
//   1. Can this browser run both cameras at once, with both pictures really moving?
//   2. What happens to a recording when HyperDrive uses the camera on the same phone?
const $ = id => document.getElementById(id);
const wait = ms => new Promise(r => setTimeout(r, ms));
const FACING = { rear: "environment", front: "user" };
const SIZE = { rear: [1280, 720], front: [640, 360] };
const LABEL = { rear: "Road camera", front: "Cabin camera" };
const KEY = "trackcam-test";

let results = {};
try { results = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) {}
function save(k, v) {
  if (k) results[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(results)); } catch (_) {}
  $("report").value = Object.keys(results).length ? "TRACK CAM TEST\n" + JSON.stringify(results, null, 1) : "";
}

function say(id, text, kind = "") {
  const d = document.createElement("div"); d.className = kind; d.textContent = text; $(id).append(d); return d;
}

// ── Cameras ──
const streams = { rear: null, front: null };
function withTimeout(promise, ms) {
  let late = false;
  promise.then(s => { if (late) s.getTracks().forEach(t => t.stop()); }, () => {});
  return Promise.race([promise, wait(ms).then(() => { late = true; throw Object.assign(new Error("No answer after " + ms / 1000 + " s"), { name: "Timeout" }); })]);
}
async function open(which, timeout = 60000) {
  const [w, h] = SIZE[which];
  const c = facingMode => ({ audio: false, video: { facingMode, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30, max: 30 } } });
  const get = f => withTimeout(navigator.mediaDevices.getUserMedia(c(f)), timeout);
  let s;
  try { s = await get({ exact: FACING[which] }); }
  catch (e) { if (e.name !== "OverconstrainedError") throw e; s = await get(FACING[which]); }
  const got = s.getVideoTracks()[0].getSettings().facingMode;
  if (got && got !== FACING[which]) { s.getTracks().forEach(t => t.stop()); throw Object.assign(new Error("Phone gave the wrong camera"), { name: "WrongCamera" }); }
  streams[which] = s;
  const v = $(which); v.srcObject = s; v.play().catch(() => {});
  $(which + "State").textContent = "on";
  return s;
}
function close(which) {
  if (streams[which]) streams[which].getTracks().forEach(t => t.stop());
  streams[which] = null; $(which).srcObject = null; $(which + "State").textContent = "off";
}
const closeAll = () => { close("rear"); close("front"); };
const err = e => (e.name || "Error") + (e.message ? ": " + e.message : "");

// Counts frames the camera really delivers. A stream can claim to be live while its picture is frozen.
async function measure(which, ms = 2000) {
  const v = $(which), t = streams[which] && streams[which].getVideoTracks()[0];
  if (!t) return { live: false, why: "closed" };
  let frames = 0, on = true, last = v.currentTime;
  const start = last, rvfc = "requestVideoFrameCallback" in v;
  const tick = () => { frames++; if (on) v.requestVideoFrameCallback(tick); };
  if (rvfc) v.requestVideoFrameCallback(tick);
  const poll = rvfc ? 0 : setInterval(() => { if (v.currentTime !== last) { frames++; last = v.currentTime; } }, 10);
  await wait(ms); on = false; clearInterval(poll);
  const r = { fps: +(frames / ms * 1000).toFixed(1), moved: +(v.currentTime - start).toFixed(2), size: v.videoWidth + "x" + v.videoHeight, track: t.readyState, muted: t.muted };
  r.live = r.fps >= 3 && r.moved > 0 && r.track === "live" && !r.muted;
  return r;
}
async function pair(first, second) {
  const r = { order: first + " then " + second };
  try { await open(first, 12000); } catch (e) { r[first] = err(e); r.both = false; closeAll(); return r; }
  await wait(700);
  try { await open(second, 12000); } catch (e) { r[second] = err(e); }
  await wait(1000);
  const [a, b] = await Promise.all([measure(first), measure(second)]);
  r[first] = a; if (!r[second]) r[second] = b;
  r.both = !!(a.live && b.live);
  closeAll(); await wait(600);
  return r;
}

// ── 1. This phone ──
async function phone() {
  const i = { browser: navigator.userAgent, screen: screen.width + "x" + screen.height };
  try { const h = await navigator.userAgentData.getHighEntropyValues(["model", "platformVersion", "fullVersionList"]); i.model = h.model; i.os = h.platform + " " + h.platformVersion; i.version = (h.fullVersionList || []).map(b => b.brand + " " + b.version).join(", "); } catch (_) {}
  const types = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"];
  i.formats = window.MediaRecorder ? types.filter(t => MediaRecorder.isTypeSupported(t)) : "no MediaRecorder";
  i.canvasCapture = !!HTMLCanvasElement.prototype.captureStream;
  i.wakeLock = "wakeLock" in navigator;
  i.opfs = !!(navigator.storage && navigator.storage.getDirectory);
  try { const e = await navigator.storage.estimate(); i.freeGB = +((e.quota - e.usage) / 1e9).toFixed(1); } catch (_) {}
  try { i.shareVideo = navigator.canShare({ files: [new File(["x"], "a.mp4", { type: "video/mp4" })] }); i.shareVideoAndCsv = navigator.canShare({ files: [new File(["x"], "a.mp4", { type: "video/mp4" }), new File(["x"], "a.csv", { type: "text/csv" })] }); } catch (_) { i.shareVideo = false; }
  return i;
}
async function motion(permission) {
  let answer = "not needed";
  try { answer = await permission; } catch (e) { answer = err(e); }
  let n = 0, separated = false;
  const on = e => { const a = e.accelerationIncludingGravity; if (a && a.x != null) n++; if (e.acceleration && e.acceleration.x != null) separated = true; };
  addEventListener("devicemotion", on); await wait(2000); removeEventListener("devicemotion", on);
  return { permission: answer, perSecond: n / 2, gravityRemovedByPhone: separated };
}
// Accuracy only. Coordinates are deliberately left out of the results.
const gps = () => new Promise(done => {
  if (!navigator.geolocation) return done({ ok: false, why: "not supported" });
  navigator.geolocation.getCurrentPosition(p => done({ ok: true, accuracy: Math.round(p.coords.accuracy), phoneGivesSpeed: p.coords.speed != null }), e => done({ ok: false, why: ["", "denied", "no signal", "timed out"][e.code] }), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
});

$("run1").onclick = () => job(async () => {
  // iPhone only allows this request directly inside the tap
  const D = window.DeviceMotionEvent, permission = D && D.requestPermission ? D.requestPermission() : "not needed";
  const out = "out1"; $(out).textContent = "";
  const r = { at: new Date().toString() };
  if (!navigator.mediaDevices) { say(out, "This browser gives no camera access. Open the page in Safari or Chrome, not inside another app.", "bad"); r.camera = "no mediaDevices"; save("phone", r); return; }
  r.motion = await motion(permission);
  say(out, r.motion.perSecond ? `Motion works, ${r.motion.perSecond} readings a second` : "No motion readings", r.motion.perSecond ? "good" : "bad");
  r.info = await phone();
  r.alone = {};
  for (const w of ["rear", "front"]) {
    try { await open(w); await wait(700); r.alone[w] = await measure(w); } catch (e) { r.alone[w] = { live: false, why: err(e) }; }
    close(w); await wait(500);
    const a = r.alone[w]; say(out, `${LABEL[w]} on its own: ${a.live ? `works, ${a.size} at ${a.fps} fps` : "does not work (" + (a.why || "picture is not moving") + ")"}`, a.live ? "good" : "bad");
  }
  save("phone", r);
  if (r.alone.rear.live && r.alone.front.live) {
    r.together = [await pair("rear", "front"), await pair("front", "rear")];
    const ok = r.together.map(p => p.both);
    say(out, ok[0] && ok[1] ? "Both cameras work at the same time" : ok[0] || ok[1] ? "Both cameras work together only when opened " + r.together[ok[0] ? 0 : 1].order : "Only one camera works at a time on this phone", ok[0] || ok[1] ? "good" : "bad");
  }
  try { const m = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); m.getTracks().forEach(t => t.stop()); r.mic = "works"; } catch (e) { r.mic = err(e); }
  say(out, r.mic === "works" ? "Microphone works" : "Microphone: " + r.mic, r.mic === "works" ? "good" : "bad");
  const wait1 = say(out, "Waiting for GPS, up to 20 seconds");
  r.gps = await gps(); wait1.remove();
  say(out, r.gps.ok ? `GPS works, accurate to ${r.gps.accuracy} m` : "GPS: " + r.gps.why, r.gps.ok ? "good" : "bad");
  save("phone", r);
});

// ── 3. HyperDrive's cameras already on ──
$("runBusy").onclick = () => job(async () => {
  $("outBusy").textContent = "";
  const r = { at: new Date().toString() };
  for (const w of ["rear", "front"]) {
    try { await open(w, 12000); await wait(700); r[w] = await measure(w); } catch (e) { r[w] = { live: false, why: err(e) }; }
    close(w); await wait(500);
    say("outBusy", `${LABEL[w]}: ${r[w].live ? "opened and moving" : "refused or frozen (" + (r[w].why || "picture is not moving") + ")"}`, r[w].live ? "good" : "bad");
  }
  save("hyperdriveAlreadyOn", r);
});

// ── 2 and 4. A real 720p recording that logs every second what the camera, canvas and recorder did ──
let run = null;
async function startRun(key, out, button) {
  $(out).textContent = "";
  const both = results.phone && results.phone.together && results.phone.together[0].both;
  const cams = [], notes = [];
  for (const w of ["rear", "front"]) {
    if (cams.length && !both) break;
    try { await open(w, 60000); cams.push(w); } catch (e) { notes.push(LABEL[w] + " " + err(e)); }
  }
  if (!cams.length) { say(out, "No camera opened. " + notes.join(". "), "bad"); save(key, { at: new Date().toString(), notes }); return; }
  let mic = null;
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); } catch (e) { notes.push("Microphone " + err(e)); }
  const canvas = document.createElement("canvas"); canvas.width = 1280; canvas.height = 720;
  const g = canvas.getContext("2d");
  const stream = canvas.captureStream(30); if (mic) stream.addTrack(mic.getAudioTracks()[0]);
  const type = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 5e6, ...(mic ? { audioBitsPerSecond: 128000 } : {}) });
  const t0 = Date.now(), secs = [], events = [], chunks = [], seen = {}, sampled = {}, frames = {};
  const small = Object.assign(document.createElement("canvas"), { width: 64, height: 36 }).getContext("2d", { willReadFrequently: true });
  let counting = true;
  if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) cams.forEach(w => { const f = () => { frames[w] = (frames[w] || 0) + 1; if (counting) $(w).requestVideoFrameCallback(f); }; $(w).requestVideoFrameCallback(f); });
  const at = () => Math.floor((Date.now() - t0) / 1000);
  const row = () => (secs[at()] ||= { drawn: 0, rear: 0, front: 0, kb: 0, hidden: document.hidden });
  const note = m => { events.push(at() + "s " + m); persist(true); };
  function persist(running) { save(key, { at: new Date(t0).toString(), running, cams, notes, type: rec.mimeType || type, events, ...summary(secs, cams) }); }
  const draw = () => {
    const r = row(); r.drawn++; if (document.hidden) r.hidden = true;
    cams.forEach((w, i) => {
      const v = $(w); if (v.readyState < 2) return;
      // The video clock keeps running over a frozen picture, so only new frames or changed pixels count as movement.
      if (frames[w]) { r[w] += frames[w]; frames[w] = 0; }
      else if (r[w] === 0 && Date.now() - (sampled[w] || 0) > 250) {
        const recent = Date.now() - (sampled[w] || 0) < 2500; sampled[w] = Date.now();
        small.drawImage(v, (v.videoWidth - 64) / 2, (v.videoHeight - 36) / 2, 64, 36, 0, 0, 64, 36);
        const now = small.getImageData(0, 0, 64, 36).data, was = seen[w]; seen[w] = now;
        if (was && recent && now.some((b, k) => b !== was[k])) r[w]++;
      }
      if (i) g.drawImage(v, 616, 24, 640, 360); else g.drawImage(v, 0, 0, 1280, 720);
    });
    g.fillStyle = "#000"; g.fillRect(24, 640, 220, 56); g.fillStyle = "#fff"; g.font = "600 36px sans-serif"; g.fillText(((Date.now() - t0) / 1000).toFixed(1) + " s", 40, 680);
  };
  const vis = () => note(document.hidden ? "page hidden" : "page visible");
  const blur = () => note("page lost focus"), focus = () => note("page got focus");
  document.addEventListener("visibilitychange", vis); addEventListener("blur", blur); addEventListener("focus", focus);
  const tracks = cams.map(w => [LABEL[w], streams[w].getVideoTracks()[0]]); if (mic) tracks.push(["Microphone", mic.getAudioTracks()[0]]);
  const handlers = []; tracks.forEach(([n, t]) => ["mute", "unmute", "ended"].forEach(e => { const f = () => note(n + " " + e); t.addEventListener(e, f); handlers.push(() => t.removeEventListener(e, f)); }));
  rec.ondataavailable = e => { if (e.data.size) { chunks.push(e.data); row().kb += e.data.size / 1000; } };
  rec.onerror = e => note("recorder error " + err(e.error || e));
  let lock = null; try { lock = await navigator.wakeLock.request("screen"); } catch (_) {}
  const timer = setInterval(draw, 1000 / 30), saver = setInterval(() => persist(true), 3000);
  const stopped = new Promise(r => rec.addEventListener("stop", r));
  rec.start(1000); draw(); persist(true);
  button.textContent = "Stop recording"; button.classList.add("on"); button.disabled = false;
  const live = say(out, "");
  const clock = setInterval(() => { live.textContent = `Recording ${at()} s with ${cams.map(w => LABEL[w].toLowerCase()).join(" and ")}`; }, 500);
  run = async () => {
    run = null; const wall = (Date.now() - t0) / 1000;
    [timer, saver, clock].forEach(clearInterval); counting = false;
    if (rec.state !== "inactive") { rec.stop(); await Promise.race([stopped, wait(5000)]); }
    handlers.forEach(f => f()); document.removeEventListener("visibilitychange", vis); removeEventListener("blur", blur); removeEventListener("focus", focus);
    if (mic) mic.getTracks().forEach(t => t.stop()); if (lock) lock.release().catch(() => {});
    const end = {}; for (const w of cams) end[w] = await measure(w, 1000);
    closeAll(); persist(false);
    const s = summary(secs, cams), blob = new Blob(chunks, { type: (rec.mimeType || type || "video/webm").split(";")[0] });
    Object.assign(results[key], { wallSeconds: +wall.toFixed(1), fileMB: +(blob.size / 1e6).toFixed(1), afterwards: end });
    save();
    live.textContent = `Stopped after ${wall.toFixed(0)} s, ${(blob.size / 1e6).toFixed(1)} MB`;
    const bad = s.longestGapSeconds > 2 || s.pictureStoppedSeconds >= 2 || cams.some(w => !end[w].live);
    say(out, bad ? `The recording was interrupted: ${s.longestGapSeconds} s with nothing drawn, ${s.pictureStoppedSeconds} s with a stopped camera picture` : "The picture kept moving for the whole recording", bad ? "bad" : "good");
    events.forEach(e => say(out, e));
    const v = document.createElement("video"); v.controls = true; v.playsInline = true; v.src = URL.createObjectURL(blob); $(out).append(v);
    button.textContent = "Start recording"; button.classList.remove("on");
  };
}
// A missing entry in `secs` means the page did not run at all during that second.
function summary(secs, cams) {
  const n = Math.max(0, secs.length - 1), rows = Array.from({ length: n }, (_, i) => secs[i] || null);
  let gap = 0, longest = 0; rows.forEach(r => { gap = r ? 0 : gap + 1; longest = Math.max(longest, gap); });
  const avg = (list, k) => list.length ? +(list.reduce((a, r) => a + r[k], 0) / list.length).toFixed(1) : null;
  const group = list => ({ seconds: list.length, drawnPerSecond: avg(list, "drawn"), kbPerSecond: avg(list, "kb"), ...Object.fromEntries(cams.map(w => [w + "PerSecond", avg(list, w)])) });
  const ran = rows.filter(Boolean);
  return { visible: group(ran.filter(r => !r.hidden)), hidden: group(ran.filter(r => r.hidden)), longestGapSeconds: longest,
    pictureStoppedSeconds: ran.filter(r => cams.some(w => r[w] === 0)).length };
}
function recorder(buttonId, key, out) {
  const b = $(buttonId);
  b.onclick = () => run ? run().finally(() => lockButtons(false)) : job(() => startRun(key, out, b), true);
}
recorder("runSwitch", "switchToHyperdrive", "outSwitch");
recorder("runSplit", "splitScreen", "outSplit");

const buttons = ["run1", "runSwitch", "runBusy", "runSplit", "clear"];
function lockButtons(on) { buttons.forEach(b => $(b).disabled = on); }
async function job(fn, keepLocked) {
  lockButtons(true);
  try { await fn(); } catch (e) { console.error(e); closeAll(); save("error", err(e)); $("copied").textContent = "The test stopped: " + err(e); }
  if (!(keepLocked && run)) lockButtons(false);
}

// ── Results ──
$("copy").onclick = async () => {
  save();
  try { await navigator.clipboard.writeText($("report").value); $("copied").textContent = "Copied. Paste it into the Track Cam thread."; }
  catch (_) { $("report").select(); $("copied").textContent = "Copying was blocked. Copy the selected text below."; }
};
$("clear").onclick = () => { results = {}; try { localStorage.removeItem(KEY); } catch (_) {} save(); $("copied").textContent = "Results cleared."; };

for (const k of ["switchToHyperdrive", "splitScreen"]) if (results[k] && results[k].running) {
  results[k].running = false; results[k].pageWasClosed = true;
  say(k === "splitScreen" ? "outSplit" : "outSwitch", "The phone closed this page while it was recording. That is a result too, and it is saved below.", "bad");
}
save();
