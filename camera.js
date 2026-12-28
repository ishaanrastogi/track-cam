// Both cameras. A camera counts as working only while new pictures arrive, so a frozen one is never drawn as live.
const FACING = { rear: "environment", front: "user" }, SIZE = { rear: [1280, 720], front: [640, 360] };
export const NAME = { rear: "Road camera", front: "Cabin camera" };
const FROZEN = 2000, TRIES = 5;
const wait = ms => new Promise(r => setTimeout(r, ms));
const make = () => ({ video: null, stream: null, frameAt: 0, problem: null, tries: 0, retryAt: 0, busy: false, off: true, frames: 0, fps: null, countAt: 0, turn: 0 });
export const cams = { rear: make(), front: make() };
const small = Object.assign(document.createElement("canvas"), { width: 64, height: 36 }).getContext("2d", { willReadFrequently: true });

export function attach(which, video) {
  const c = cams[which]; c.video = video;
  if (video.requestVideoFrameCallback) { const f = () => { c.frameAt = performance.now(); c.frames++; video.requestVideoFrameCallback(f); }; video.requestVideoFrameCallback(f); }
}
const WHY = { NotAllowedError: "blocked", NotFoundError: "not found", NotReadableError: "in use by another app", AbortError: "in use by another app", WrongCamera: "not available", Timeout: "did not answer" };

// Once access is allowed a camera answers in a second or two. A longer wait only makes sense while the phone is asking you.
export async function allowed(name) { try { return (await navigator.permissions.query({ name })).state === "granted"; } catch (_) { return false; } }
async function get(which, timeout) {
  const [w, h] = SIZE[which];
  const ask = facingMode => {
    let late = false;
    const p = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30, max: 30 } } });
    p.then(s => { if (late) s.getTracks().forEach(t => t.stop()); }, () => {});
    return Promise.race([p, wait(timeout).then(() => { late = true; throw Object.assign(new Error(), { name: "Timeout" }); })]);
  };
  let s;
  try { s = await ask({ exact: FACING[which] }); } catch (e) { if (e.name !== "OverconstrainedError") throw e; s = await ask(FACING[which]); }
  const got = s.getVideoTracks()[0].getSettings().facingMode;
  if (got && got !== FACING[which]) { s.getTracks().forEach(t => t.stop()); throw Object.assign(new Error(), { name: "WrongCamera" }); }
  return s;
}
export async function open(which, timeout) {
  const c = cams[which]; if (c.busy) return false;
  release(which); const mine = ++c.turn; c.busy = true; c.off = false;
  try {
    const s = await get(which, timeout || (await allowed("camera") ? 8000 : 60000));
    if (c.turn !== mine) { s.getTracks().forEach(t => t.stop()); return false; }          // closed while the phone was opening it
    c.stream = s; c.seen = null; c.openedAt = performance.now(); c.frameAt = c.countAt = performance.now(); c.frames = 0; c.fps = null; c.problem = null;
    s.getVideoTracks()[0].addEventListener("ended", () => { if (c.stream === s) fail(which, "stopped"); });
    c.video.srcObject = s; c.video.play().catch(() => {});
    return true;
  } catch (e) { if (c.turn !== mine) return false; fail(which, WHY[e.name] || "failed"); if (["NotAllowedError", "NotFoundError", "WrongCamera"].includes(e.name)) c.tries = TRIES; return false; }
  finally { if (c.turn === mine) c.busy = false; }
}
function release(which) { const c = cams[which]; if (c.stream) c.stream.getTracks().forEach(t => t.stop()); c.stream = null; if (c.video) c.video.srcObject = null; }
function fail(which, problem) { const c = cams[which]; release(which); c.problem = problem; c.retryAt = performance.now() + 4000; }
function close(which) { release(which); cams[which].turn++; Object.assign(cams[which], { off: true, busy: false, problem: null, tries: 0 }); }

// Opens what the phone allows. check() notices within two seconds if opening one camera stopped the other.
// Called again by "Check again", it only opens what is missing.
let single = false, run = 0;
export async function openBoth() {
  const mine = ++run;
  for (const which of ["rear", "front"]) if (mine === run && !cams[which].stream && !(single && which === "front")) { cams[which].tries = 0; await open(which); }
}
export function closeBoth() { run++; close("rear"); close("front"); }
async function roadOnly() {
  single = true;
  close("front"); cams.front.problem = "off: this phone runs one camera at a time";
  if (!live("rear")) await open("rear", 12000);
}
export const live = which => { const c = cams[which]; return !!c.stream && c.video.readyState >= 2 && performance.now() - c.frameAt < FROZEN; };

// Runs every half second: notices frozen pictures and brings lost cameras back
export function check() {
  for (const which of ["rear", "front"]) {
    const c = cams[which], v = c.video, now = performance.now();
    if (c.off) continue;
    if (document.hidden) { c.frameAt = now; continue; }            // hidden pages get no pictures; judge again once visible
    if (c.stream) {
      if (now - c.countAt >= 1000) { c.fps = c.frames * 1000 / (now - c.countAt); c.frames = 0; c.countAt = now; }
      if (v.readyState >= 2 && now - c.frameAt > 700) {            // no frame reported: see if the pixels change anyway
        small.drawImage(v, (v.videoWidth - 64) / 2, (v.videoHeight - 36) / 2, 64, 36, 0, 0, 64, 36);
        const px = small.getImageData(0, 0, 64, 36).data;
        if (c.seen && now - c.seenAt < 1500 && px.some((b, i) => b !== c.seen[i])) c.frameAt = now;
        c.seen = px; c.seenAt = now;
      }
      if (now - c.frameAt >= FROZEN) {
        const other = cams[which === "rear" ? "front" : "rear"];
        const taken = other.stream && other.openedAt > c.openedAt && c.frameAt - other.openedAt < 1000 && now - other.openedAt < 6000;
        fail(which, "stopped");
        if (taken) { roadOnly(); return; }                         // opening the other camera stopped this one
      }
      else if (now - c.frameAt < 500) c.tries = 0;
    } else if (!c.busy && c.tries < TRIES && now > c.retryAt) { c.tries++; open(which, 12000); }
  }
}
export function retryNow() { for (const c of Object.values(cams)) if (!c.off && !c.stream && c.problem !== "blocked") { c.tries = 0; c.retryAt = 0; } }
