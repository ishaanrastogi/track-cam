import * as camera from "./camera.js";
import * as gps from "./gps.js";
import * as imu from "./imu.js";
import * as overlay from "./overlay.js";
import * as recorder from "./recorder.js";

const $ = id => document.getElementById(id);
const view = $("view"), g = view.getContext("2d", { alpha: false });
const cabin = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }), cg = cabin.getContext("2d", { alpha: false });
const trail = [];
let mic = null, micProblem = null, motion = "", drawing = null, checking = null, lock = null, notice = "", noticeUntil = 0, opened = 0, unsaved = false, busy = false;

camera.attach("rear", $("rear")); camera.attach("front", $("front"));

// ── The picture: this canvas is both what you see and what is recorded ──
// A new road picture draws at once, so motion stays even. The timer covers phones without that signal and a stopped camera.
let drawnAt = 0, drawn = 0, countedAt = 0, openedIn = 0;
const roadFrame = () => { if (!$("live").hidden) draw(); $("rear").requestVideoFrameCallback(roadFrame); };
if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) $("rear").requestVideoFrameCallback(roadFrame);
function draw() {
  drawnAt = performance.now(); drawn++;
  const road = camera.live("rear") && $("rear"), front = camera.live("front") && $("front");
  g.fillStyle = "#05080d"; g.fillRect(0, 0, overlay.W, overlay.H);
  if (road) overlay.cover(g, road, road.videoWidth, road.videoHeight, 0, 0, overlay.W, overlay.H);
  if (front && road) { overlay.cover(cg, front, front.videoWidth, front.videoHeight, 0, 0, 640, 360); overlay.inset(g, cabin, 640, 360); }
  else if (front) overlay.cover(g, front, front.videoWidth, front.videoHeight, 0, 0, overlay.W, overlay.H);
  else if (!road) { g.fillStyle = "rgba(255,255,255,.75)"; g.font = "600 34px system-ui, sans-serif"; g.textAlign = "center"; g.fillText("No camera picture", overlay.W / 2, overlay.H / 2); }
  const m = imu.reading(), p = gps.reading();
  if (m) { trail.push([m.side, m.forward]); if (trail.length > 24) trail.shift(); } else trail.length = 0;
  overlay.panels(g, { now: new Date(), recording: recorder.active(), seconds: recorder.seconds(), gps: p, imu: m, trail, trip: gps.odo.trip, total: gps.odo.total });
  recorder.tick(p, m);
  if ((road || front) && !openedIn) { openedIn = performance.now() - opened; $("splash").classList.add("gone"); }
}

// ── Status: only what is wrong, plus short confirmations ──
function say(text, ms = 5000) { notice = text; noticeUntil = performance.now() + ms; status(); }
function status() {
  const t = performance.now();
  if (t - countedAt > 2000) { $("rate").textContent = `${Math.round(drawn * 1000 / (t - countedAt))} pictures a second, opened in ${(openedIn / 1000).toFixed(1)} s`; drawn = 0; countedAt = t; }
  const lines = [];
  for (const w of ["rear", "front"]) { const c = camera.cams[w]; if (c.problem) lines.push(`${camera.NAME[w]} ${c.problem}`); }
  if (micProblem) lines.push(micProblem);
  if (gps.state.error === "denied") lines.push("Location blocked: no speed or coordinates"); else if (!gps.reading()) lines.push(gps.state.error && gps.state.error !== "no signal" ? gps.state.error : "Waiting for GPS");
  if (!imu.reading() && performance.now() - opened > 3000) lines.push(motion === "denied" ? "Motion blocked: no G-meter" : "No motion readings");
  const out = $("status"), want = [...lines.map(t => ["bad", t]), ...(performance.now() < noticeUntil ? [["", notice]] : [])];
  const key = JSON.stringify(want); if (out.dataset.key === key) return; out.dataset.key = key;
  out.replaceChildren(...want.map(([c, t]) => Object.assign(document.createElement("div"), { className: c, textContent: t })));
}

// ── Opening and closing ──
async function keepAwake() { if (document.hidden || $("live").hidden || (lock && !lock.released)) return; try { lock = await navigator.wakeLock.request("screen"); } catch (_) {} }
async function openMic() {
  micProblem = null;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    mic.getAudioTracks()[0].addEventListener("ended", () => { mic = null; micProblem = "Microphone stopped: no sound"; });
  } catch (e) { mic = null; micProblem = e.name === "NotAllowedError" ? "Microphone blocked: no sound" : "Microphone unavailable: no sound"; }
}
$("open").onclick = async () => {
  const asked = imu.start();                                         // iPhone needs this inside the tap
  $("homeNote").textContent = "";
  if (!navigator.mediaDevices || !recorder.supported()) { $("homeNote").textContent = "This browser can't record. Open Track Cam in Chrome on Android or Safari on iPhone."; return; }
  $("open").disabled = true;
  try { await document.documentElement.requestFullscreen({ navigationUI: "hide" }); await screen.orientation.lock("landscape"); } catch (_) {}
  $("home").hidden = true; $("live").hidden = false; $("record").disabled = true;
  $("splash").classList.remove("gone"); opened = performance.now(); openedIn = 0; keepAwake();
  motion = await asked;
  drawing = setInterval(() => { if (performance.now() - drawnAt > 45) draw(); }, 1000 / 30);
  const [ok] = await Promise.all([camera.openBoth(), openMic()]);
  checking = setInterval(() => { camera.check(); status(); }, 500);
  $("open").disabled = false;
  if (!ok) {
    const why = ["rear", "front"].map(w => `${camera.NAME[w]} ${camera.cams[w].problem}`).join(". ");
    await closeAll(); $("homeNote").textContent = `Track Cam needs at least one camera. ${why}. Allow the camera for this site in the browser's settings, close other apps that use it, then try again.`; return;
  }
  gps.start(); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  status(); $("record").disabled = false;
};
async function closeAll() {
  clearInterval(drawing); clearInterval(checking);
  camera.close("rear"); camera.close("front"); imu.stop(); gps.stop(); trail.length = 0;
  if (mic) mic.getTracks().forEach(t => t.stop()); mic = null; micProblem = null;
  if (lock) lock.release().catch(() => {}); lock = null;
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  $("menu").hidden = true; $("menuButton").setAttribute("aria-expanded", "false");
  $("live").hidden = true; $("home").hidden = false; await showList();
}

// ── Recording ──
async function room() { try { const e = await navigator.storage.estimate(); return e.quota - e.usage; } catch (_) { return Infinity; } }
async function stopRecording(why) {
  if (busy || !recorder.active()) return; busy = true; $("record").disabled = true;
  await recorder.stop();
  $("record").classList.remove("on"); $("record").setAttribute("aria-label", "Start recording"); $("closeCams").disabled = false;
  busy = false; await closeAll();
  $("homeNote").textContent = why ? why + ". Everything recorded until then is below." : "";
}
$("record").onclick = async () => {
  if (recorder.active()) return stopRecording();
  if (busy) return; busy = true; $("record").disabled = true; $("menu").hidden = true;
  try {
    const free = await room();
    await recorder.start(view, mic, why => stopRecording(why));
    unsaved = true; $("record").classList.add("on"); $("record").setAttribute("aria-label", "Stop recording"); $("closeCams").disabled = true;
    const minutes = Math.floor(free / 40e6);                         // about 40 MB a minute
    if (minutes < 60) say(`Space for about ${minutes} minutes`, 10000);
  } catch (e) { console.error(e); say("Recording could not start: " + (e.message || e.name || "unknown error"), 10000); }
  busy = false; $("record").disabled = false;
};

// ── Saving: always its own tap ──
function download(file) {
  const a = document.createElement("a"), url = URL.createObjectURL(file);
  a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 600000);
}
const APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
async function save(file) {
  if (APPLE && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === "AbortError") return false; }
  }
  download(file); return true;
}
const button = (text, fn, cls = "") => { const b = Object.assign(document.createElement("button"), { textContent: text, className: cls }); b.onclick = () => fn(b); return b; };
async function showList() {
  let items = [];
  try { items = await recorder.list(); } catch (e) { console.error(e); $("homeNote").textContent = "This browser is blocking on-device storage, so recordings can't be kept. Turn off private browsing."; }
  unsaved = items.some(i => !i.saved);
  const box = $("list");
  if (!items.length) { box.replaceChildren(Object.assign(document.createElement("p"), { textContent: "None yet." })); return; }
  const rows = [];
  for (const i of items) {
    const f = await recorder.files(i);                               // ready before the tap, which iPhone's share sheet needs
    const row = document.createElement("div"), when = new Date(i.id), state = document.createElement("small"); row.className = "item";
    const about = `${overlay.duration(i.seconds)}, ${(i.bytes / 1e6).toFixed(0)} MB${i.sound ? "" : ", no sound"}`;
    const text = () => { state.textContent = about + (i.saved ? ". Video saved. Check that it plays, then delete this copy." : i.recovered ? ". Recovered after Track Cam closed unexpectedly. Not saved yet." : ". Not saved yet."); };
    text();
    const name = document.createElement("b"); name.textContent = when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const actions = document.createElement("div");
    let armed = false;
    actions.append(
      button("Save video", async () => { if (await save(f.video)) { await recorder.markSaved(i); text(); unsaved = items.some(x => !x.saved); } }, "save"),
      button("Save CSV", () => save(f.csv)),
      button("Delete", async b => { if (!armed) { armed = true; b.textContent = "Tap again to delete"; setTimeout(() => { armed = false; b.textContent = "Delete"; }, 4000); return; } await recorder.remove(i); await showList(); }));
    row.append(name, state, actions); rows.push(row);
  }
  box.replaceChildren(...rows);
}

// ── Menu and page events ──
$("menuButton").onclick = () => { const m = $("menu"); m.hidden = !m.hidden; $("menuButton").setAttribute("aria-expanded", String(!m.hidden)); };
const pick = fn => () => { $("menu").hidden = true; $("menuButton").setAttribute("aria-expanded", "false"); fn(); };
$("recalibrate").onclick = pick(() => { imu.recalibrate(); trail.length = 0; say("G-meter reset. It relearns forward as you speed up and brake", 8000); });
$("resetTrip").onclick = pick(gps.resetTrip);
$("closeCams").onclick = pick(closeAll);
document.addEventListener("visibilitychange", () => {
  if ($("live").hidden) return;
  if (!document.hidden) { keepAwake(); camera.retryNow(); if (recorder.active()) say("Keep Track Cam on screen: the picture pauses when it is hidden", 8000); }
});
addEventListener("beforeunload", e => { if (recorder.active() || unsaved) { e.preventDefault(); e.returnValue = ""; } });

// ── Installing ──
let prompt = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").onclick = async () => { if (!prompt) return; prompt.prompt(); await prompt.userChoice; prompt = null; $("install").hidden = true; };
if (APPLE && !navigator.standalone && !matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches) $("appleInstall").hidden = false;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(console.error);

overlay.ready(); showList();
