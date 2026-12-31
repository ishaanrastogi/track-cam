import * as camera from "./camera.js";
import * as checks from "./checks.js";
import * as gps from "./gps.js";
import * as imu from "./imu.js";
import * as lenses from "./lenses.js";
import * as pinLock from "./lock.js";
import * as overlay from "./overlay.js";
import * as recorder from "./recorder.js";
import { settings } from "./settings.js";

const $ = id => document.getElementById(id);
const view = $("view"), g = view.getContext("2d", { alpha: false });
const cabin = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }), cg = cabin.getContext("2d", { alpha: false });
const trail = [];
let mic = null, micProblem = null, motion = "", drawing = null, checking = null, lock = null, notice = "", noticeUntil = 0, opened = 0, unsaved = false, busy = false;
let session = 0, checkedAt = 0, free = null, closing = null;

const APPLE = lenses.APPLE;
camera.attach("rear", $("rear")); camera.attach("front", $("front"));

// ── The picture: this canvas is both what you see and what is recorded ──
// A new road picture draws at once, so motion stays even. The timer covers phones without that signal and a stopped camera.
let shift = settings.get("timing", 0);         // the user's own fine-tuning of the meter, in ms
let drawnAt = 0, drawn = 0, countedAt = 0, openedIn = 0;
const roadFrame = () => { if (!$("live").hidden) draw(); $("rear").requestVideoFrameCallback(roadFrame); };
if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) $("rear").requestVideoFrameCallback(roadFrame);
function draw() {
  drawnAt = performance.now(); drawn++;
  const road = camera.live("rear") && $("rear"), front = camera.live("front") && $("front");
  g.fillStyle = "#05080d"; g.fillRect(0, 0, overlay.W, overlay.H);
  if (road) overlay.cover(g, road, road.videoWidth, road.videoHeight, 0, 0, overlay.W, overlay.H, camera.cams.rear.crop);
  if (front && road) { overlay.cover(cg, front, front.videoWidth, front.videoHeight, 0, 0, 640, 360); overlay.inset(g, cabin, 640, 360); }
  else if (front) overlay.cover(g, front, front.videoWidth, front.videoHeight, 0, 0, overlay.W, overlay.H);
  else if (!road && $("checks").hidden) { g.fillStyle = "rgba(255,255,255,.75)"; g.font = "600 34px system-ui, sans-serif"; g.textAlign = "center"; g.fillText("No camera picture", overlay.W / 2, overlay.H / 2); }
  // The picture on screen was taken a moment ago, so the meter shows the force at that same moment
  const seenBy = camera.cams[road ? "rear" : "front"], m = imu.reading(drawnAt - (seenBy.delay ?? 100) + shift), p = gps.reading();
  if (m) { trail.push([m.side, m.forward]); if (trail.length > 24) trail.shift(); } else trail.length = 0;
  overlay.panels(g, { now: new Date(), recording: recorder.active(), seconds: recorder.seconds(), gps: p, imu: m, trail, trip: gps.odo.trip, total: gps.odo.total });
  recorder.tick(p, m);
  if ((road || front) && !openedIn) { openedIn = performance.now() - opened; }
}

// ── Status: only what is wrong, plus short confirmations ──
function say(text, ms = 5000) { notice = text; noticeUntil = performance.now() + ms; status(); }
function status() {
  const t = performance.now();
  if (t - countedAt > 2000) { $("rate").textContent = `${Math.round(drawn * 1000 / (t - countedAt))} pictures a second, opened in ${(openedIn / 1000).toFixed(1)} s, camera delay ${Math.round(camera.cams.rear.delay ?? camera.cams.front.delay ?? 0)} ms (already corrected)`; drawn = 0; countedAt = t; }
  const lines = [], plain = [];
  for (const w of ["rear", "front"]) { const c = camera.cams[w]; if (c.problem) (c.problem.startsWith("off") ? plain : lines).push(`${camera.NAME[w]} ${c.problem}`); }
  if (micProblem) lines.push(micProblem);
  if (gps.state.error === "denied") lines.push("Location blocked: no speed or coordinates"); else if (!gps.reading()) lines.push(gps.state.error && gps.state.error !== "no signal" ? gps.state.error : "Waiting for GPS");
  if (!imu.reading() && performance.now() - opened > 3000) lines.push(motion === "denied" ? "Motion blocked: no G-meter" : "No motion readings");
  const out = $("status"), want = [...lines.map(t => ["bad", t]), ...plain.map(t => ["", t]), ...(performance.now() < noticeUntil ? [["", notice]] : [])];
  const key = JSON.stringify(want); if (out.dataset.key === key) return; out.dataset.key = key;
  out.replaceChildren(...want.map(([c, t]) => Object.assign(document.createElement("div"), { className: c, textContent: t })));
}

// ── Opening and closing ──
// Nothing here waits for full screen, rotation or one slow permission: a phone that never answers must not hold up the rest.
async function keepAwake() { if (document.hidden || $("live").hidden || (lock && !lock.released)) return; try { lock = await navigator.wakeLock.request("screen"); } catch (_) {} }
async function openMic() {
  if (mic) return;
  const mine = session, timeout = await camera.allowed("microphone") ? 8000 : 60000; micProblem = null;
  let late = false;
  try {
    const asked = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    asked.then(s => { if (late || mine !== session) s.getTracks().forEach(t => t.stop()); }, () => {});
    const s = await Promise.race([asked, new Promise((_, no) => setTimeout(() => { late = true; no(new Error("Timeout")); }, timeout))]);
    if (mine !== session) return;
    mic = s;
    s.getAudioTracks()[0].addEventListener("ended", () => { if (mic === s) { mic = null; micProblem = "Microphone stopped: no sound"; } });
  } catch (e) { if (mine === session) { mic = null; micProblem = e.name === "NotAllowedError" ? "Microphone blocked: no sound" : "Microphone unavailable: no sound"; } }
}
function fillScreen() {
  const turn = () => { try { screen.orientation.lock("landscape").catch(() => {}); } catch (_) {} };
  if (document.fullscreenElement || matchMedia("(display-mode: fullscreen)").matches) return turn();   // the installed app already fills it
  try { document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(turn, () => {}); } catch (_) {}
}
$("start").onclick = () => {
  const asked = imu.start();                                         // iPhone needs this inside the tap
  $("homeNote").textContent = "";
  if (!navigator.mediaDevices || !recorder.supported()) { $("homeNote").textContent = "This browser can't record. Open Track Cam in Chrome on Android or Safari on iPhone."; return; }
  session++; $("home").hidden = true; $("live").hidden = false;
  opened = performance.now(); openedIn = 0; free = null; $("record").disabled = false;
  drawing = setInterval(() => { if (performance.now() - drawnAt > 45) draw(); }, 1000 / 30);
  checking = setInterval(() => { camera.check(); status(); showChecks(); showLenses(); }, 500);
  openChecks(); fillScreen(); keepAwake(); begin(asked);
};
async function begin(asked) {
  const mine = session;
  checkedAt = performance.now(); motion = "";
  const answered = asked.then(a => { if (mine === session) motion = a; });
  gps.start(); room().then(f => { free = f; });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (APPLE) await Promise.race([answered, new Promise(ok => setTimeout(ok, 15000))]);   // iPhone shows one question at a time
  if (mine === session) { camera.openBoth(); openMic(); }
}
async function closeAll() {
  session++; clearInterval(drawing); clearInterval(checking); clearTimeout(closing); closing = null;
  camera.closeBoth(); imu.stop(); gps.stop(); trail.length = 0;
  if (mic) mic.getTracks().forEach(t => t.stop()); mic = null; micProblem = null;
  if (lock) lock.release().catch(() => {}); lock = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $("menu").hidden = true; $("menuButton").setAttribute("aria-expanded", "false"); $("checks").hidden = true; openLenses(false);
  $("live").hidden = true; $("home").hidden = false; await showList();
}

// ── Checks ──
const MARK = { wait: "", ok: "✓", warn: "!", bad: "✕", off: "–" };
function openChecks() { clearTimeout(closing); closing = null; $("checks").hidden = false; $("side").hidden = true; showChecks(); }
function closeChecks() { clearTimeout(closing); closing = null; $("checks").hidden = true; $("side").hidden = false; status(); if (!recorder.active()) say("Ready. Tap the red button to record", 6000); }
function showChecks() {
  if ($("checks").hidden) return;
  const rows = checks.run({ waited: performance.now() - checkedAt, motion, mic, micProblem, free }), some = w => rows.some(r => r.state === w);
  const key = JSON.stringify(rows), camera1 = rows[0].state === "ok" || rows[1].state === "ok" || camera.live("rear") || camera.live("front");
  const good = !some("wait") && !some("bad") && !some("warn");
  $("checksTitle").textContent = good ? "All checks passed" : some("wait") ? "Checking your phone" : camera1 ? "Ready, but look at these" : "Track Cam needs at least one camera";
  $("checkGo").disabled = !camera1; $("checkAgain").hidden = !some("bad");
  if (good && !closing) closing = setTimeout(closeChecks, 1800); else if (!good && closing) { clearTimeout(closing); closing = null; }
  if ($("checkList").dataset.key === key) return; $("checkList").dataset.key = key;
  $("checkList").replaceChildren(...rows.map(r => {
    const li = document.createElement("li"), mark = document.createElement("i"), name = document.createElement("b"), text = document.createElement("span");
    li.className = r.state; mark.textContent = MARK[r.state]; mark.setAttribute("aria-hidden", "true"); name.textContent = r.name; text.textContent = r.text; li.append(mark, name, text); return li;
  }));
}
$("checkGo").onclick = closeChecks;
$("checkBack").onclick = closeAll;
$("checkAgain").onclick = () => { const asked = imu.start(); if (gps.state.error) gps.stop(); for (const c of Object.values(camera.cams)) if (!c.off && !c.stream) c.problem = null; begin(asked); showChecks(); };

// ── Choosing the road camera ──
let switching = false;
function openLenses(on) { $("lenses").hidden = !on; $("lensButton").setAttribute("aria-expanded", String(on)); }
$("lensButton").onclick = () => openLenses($("lenses").hidden);
function showLenses() {
  const items = lenses.list(camera.oneAtATime()), now = lenses.current(camera.oneAtATime()), off = switching || recorder.active(), key = JSON.stringify([items, now.key, off]);
  if ($("lenses").dataset.key === key) return; $("lenses").dataset.key = key;
  $("lensButton").hidden = recorder.active(); if (recorder.active()) openLenses(false);      // changing lens would leave a hole in the video
  $("lensButton").disabled = switching; $("lensButton").lastChild.textContent = switching ? "Opening" : `${now.name} · ${now.size}`;
  $("lenses").replaceChildren(...items.map(l => {
    const b = document.createElement("button"), size = document.createElement("span"); b.textContent = l.name; size.textContent = l.size; b.append(size);
    b.className = l.missing ? "missing" : ""; b.disabled = off; b.setAttribute("aria-pressed", String(l.key === now.key)); b.dataset.lens = l.key;
    b.onclick = async () => {
      if (l.missing) return say("This phone doesn't let web apps use its wide camera", 7000);
      if (switching || recorder.active() || l.key === now.key) return openLenses(false); openLenses(false); switching = true; showLenses();
      try { const ok = await camera.choose(l.key); if (!ok) say(`${l.name} (${l.size}) didn't open here, so this is 1x`, 7000); } finally { switching = false; showLenses(); }
    };
    return b;
  }));
}

// ── Recording ──
async function room() { try { const e = await navigator.storage.estimate(); return e.quota - e.usage; } catch (_) { return Infinity; } }
async function stopRecording(why) {
  if (busy || !recorder.active()) return; busy = true; $("record").disabled = true;
  await recorder.stop();
  $("record").classList.remove("on"); $("record").setAttribute("aria-label", "Start recording"); $("closeCams").disabled = $("runChecks").disabled = false;
  busy = false; await closeAll();
  $("homeNote").textContent = why ? why + ". Everything recorded until then is below." : "";
}
$("record").onclick = async () => {
  if (recorder.active()) return stopRecording();
  if (busy || switching) return; busy = true; $("record").disabled = true; $("menu").hidden = true;
  try {
    await recorder.start(view, mic, why => stopRecording(why));
    unsaved = true; $("record").classList.add("on"); $("record").setAttribute("aria-label", "Stop recording"); $("closeCams").disabled = $("runChecks").disabled = true;
    const minutes = Math.floor(free / 40e6);                         // about 40 MB a minute
    if (free != null && minutes < 60) say(`Space for about ${minutes} minutes`, 10000);
  } catch (e) { console.error(e); say("Recording could not start: " + (e.message || e.name || "unknown error"), 10000); }
  busy = false; $("record").disabled = false; showLenses();
};

// ── Saving: always its own tap ──
function download(file) {
  const a = document.createElement("a"), url = URL.createObjectURL(file);
  a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 600000);
}
async function save(file) {
  if (APPLE && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === "AbortError") return false; }
  }
  download(file); return true;
}
const button = (text, fn, cls = "") => { const b = Object.assign(document.createElement("button"), { textContent: text, className: cls }); b.onclick = () => fn(b); return b; };
// Videos made ready for saving, kept so going back to this screen doesn't redo the work
const made = new Map();
const prepare = i => { if (!made.has(i.id)) { const p = recorder.files(i); p.catch(() => made.delete(i.id)); made.set(i.id, p); } return made.get(i.id); };
let listing = 0;
async function showList() {
  const mine = ++listing;
  let items = [];
  try { items = await recorder.list(); } catch (e) { console.error(e); $("homeNote").textContent = "This browser is blocking on-device storage, so recordings can't be kept. Turn off private browsing."; }
  unsaved = items.some(i => !i.saved);
  const box = $("list");
  if (!items.length) { box.replaceChildren(Object.assign(document.createElement("p"), { textContent: "None yet." })); return; }
  const rows = [], waiting = [];
  for (const i of items) {
    let f = null;                                                    // ready before the tap, which iPhone's share sheet needs
    const row = document.createElement("div"), when = new Date(i.id), state = document.createElement("small"); row.className = "item";
    const about = `${overlay.duration(i.seconds)}, ${(i.bytes / 1e6).toFixed(0)} MB${i.sound ? "" : ", no sound"}`;
    const text = () => { state.textContent = about + (i.saved ? (APPLE ? ". Video saved." : ". Video saved: look in your gallery, in the Download album.") + " Check that it plays, then delete this copy." : i.recovered ? ". Recovered after Track Cam closed unexpectedly. Not saved yet." : ". Not saved yet."); };
    text();
    const name = document.createElement("b"); name.textContent = when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const actions = document.createElement("div");
    let armed = false;
    const video = button("Getting ready", async () => { if (await save(f.video)) { await recorder.markSaved(i); text(); unsaved = items.some(x => !x.saved); } }, "save"), csv = button("Save CSV", () => save(f.csv));
    video.disabled = csv.disabled = true;
    waiting.push(async () => { try { f = await prepare(i); video.textContent = "Save video"; video.disabled = csv.disabled = false; } catch (e) { console.error(e); video.textContent = "Could not be read"; } });
    actions.append(video, csv,
      button("Delete", async b => { if (!armed) { armed = true; b.textContent = "Tap again to delete"; setTimeout(() => { armed = false; b.textContent = "Delete"; }, 4000); return; } await recorder.remove(i); made.delete(i.id); await showList(); }));
    row.append(name, state, actions); rows.push(row);
  }
  if (mine !== listing) return;
  box.replaceChildren(...rows);
  for (const ready of waiting) { if (mine !== listing) return; await ready(); }
}

// ── Menu and page events ──
$("menuButton").onclick = () => { const m = $("menu"); m.hidden = !m.hidden; $("menuButton").setAttribute("aria-expanded", String(!m.hidden)); };
const pick = fn => () => { $("menu").hidden = true; $("menuButton").setAttribute("aria-expanded", "false"); fn(); };
$("runChecks").onclick = pick(() => { checkedAt = performance.now(); room().then(f => { free = f; }); openChecks(); });
$("recalibrate").onclick = pick(() => { imu.recalibrate(); trail.length = 0; say("G-meter reset. It relearns forward as you speed up and brake", 8000); });
imu.onRecalibrated(text => say(text, 8000));
const timing = by => { shift = Math.max(-300, Math.min(300, shift + by)); settings.set("timing", shift); $("timing").textContent = `G-meter timing ${shift < 0 ? "+" : ""}${-shift || 0} ms`; };
timing(0); $("earlier").onclick = () => timing(25); $("later").onclick = () => timing(-25);
$("resetTrip").onclick = pick(gps.resetTrip);
$("closeCams").onclick = pick(closeAll);
document.addEventListener("visibilitychange", () => {
  if ($("live").hidden) return;
  if (!document.hidden) { keepAwake(); camera.retryNow(); if (recorder.active()) say("Keep Track Cam on screen: the picture pauses when it is hidden", 8000); }
});
addEventListener("beforeunload", e => { if (!updating && (recorder.active() || unsaved)) { e.preventDefault(); e.returnValue = ""; } });

// ── Installing ──
let prompt = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").onclick = async () => { if (!prompt) return; prompt.prompt(); await prompt.userChoice; prompt = null; $("install").hidden = true; };
if (APPLE && !navigator.standalone && !matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches) $("appleInstall").hidden = false;
let updating = false;
if ("serviceWorker" in navigator) {
  const had = !!navigator.serviceWorker.controller;
  // A new version arrived while only the start screen is open: use it now, not at the next opening
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && $("live").hidden && !updating && performance.now() < 15000) { updating = true; location.reload(); } });
  navigator.serviceWorker.register("./sw.js").catch(console.error);
}

overlay.ready();
const enter = () => { $("lock").hidden = true; $("home").hidden = false; showList(); };
if (pinLock.unlocked()) enter(); else { $("lock").hidden = false; pinLock.ask($("lockForm"), $("pin"), $("lockNote"), enter); }
