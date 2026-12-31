// The checks shown after Start Track Cam. Each one looks at what the phone is delivering right now, not at what it promised.
import * as camera from "./camera.js";
import * as gps from "./gps.js";
import * as imu from "./imu.js";
import * as sync from "./sync.js";

const SETTINGS = "Allow it in this site's settings, then tap Check again";
const row = (name, state, text) => ({ name, state, text });      // state: wait, ok, warn, bad or off

function cam(which, waited) {
  const c = camera.cams[which], name = camera.NAME[which], v = c.video;
  if (c.problem) return c.problem.startsWith("off") ? row(name, "off", "Off: this phone runs one camera at a time") : row(name, "bad", c.problem === "blocked" ? "Blocked. " + SETTINGS : c.problem[0].toUpperCase() + c.problem.slice(1));
  if (!c.stream) return row(name, "wait", waited > 5000 ? "Waiting. If the phone is asking, tap Allow" : "Opening");
  if (!camera.live(which)) return row(name, "wait", "Waiting for a picture");
  const size = Math.min(v.videoWidth, v.videoHeight) + "p";
  if (!v.requestVideoFrameCallback) return row(name, "ok", size + ", picture moving");
  if (c.fps == null) return row(name, "wait", "Counting pictures");
  return row(name, c.fps >= 10 ? "ok" : "warn", `${size}, ${Math.round(c.fps)} pictures a second${c.fps >= 10 ? "" : ": slow"}`);
}
function place(waited) {
  const p = gps.reading(), e = gps.state.error;
  if (p) return row("GPS", p.acc <= 30 ? "ok" : "warn", p.acc <= 30 ? `Accurate to ${Math.round(p.acc)} m` : `Weak: accurate to ${Math.round(p.acc)} m, still improving`);
  if (e === "denied") return row("GPS", "bad", "Blocked. Turn on Location on the phone. " + SETTINGS);
  if (e && e !== "no signal") return row("GPS", "bad", e);
  return waited > 20000 ? row("GPS", "warn", "No signal yet. It keeps trying, and works best outdoors") : row("GPS", "wait", "Finding your position");
}
function motion(answer, waited) {
  const h = imu.health();
  if (h && h.perSecond) return Math.abs(h.gravity - 9.8) < 1.5 && h.perSecond >= 10 ? row("Motion sensors", "ok", `${Math.round(h.perSecond)} readings a second`) : row("Motion sensors", "warn", `Readings look wrong: gravity ${h.gravity.toFixed(1)}, ${Math.round(h.perSecond)} a second`);
  if (answer === "denied") return row("Motion sensors", "bad", "Blocked. " + SETTINGS);
  return waited > 4000 ? row("Motion sensors", "bad", "No readings from this phone") : row("Motion sensors", "wait", "Waiting for readings");
}
function inStep(waited) {
  const on = ["rear", "front"].filter(w => camera.live(w)), left = on.filter(w => !sync.measured(w));
  if (!on.length || !imu.health()) return row("Sync", "off", "Needs a camera and the motion sensors");
  if (!left.length) return row("Sync", "ok", "Measured on this phone");
  return row("Sync", waited > 3000 ? "warn" : "wait", "Hold the phone and turn it left and right, about once a second, until this turns green");
}
// s: { waited, motion, mic: MediaStream | null, micProblem, free }
export function run(s) {
  return [
    cam("rear", s.waited), cam("front", s.waited), place(s.waited), motion(s.motion, s.waited), inStep(s.waited),
    s.mic ? row("Microphone", "ok", "Ready") : s.micProblem ? row("Microphone", "bad", /blocked/.test(s.micProblem) ? "Blocked. " + SETTINGS : s.micProblem.replace("Microphone ", "").replace(/^./, x => x.toUpperCase())) : row("Microphone", "wait", s.waited > 5000 ? "Waiting. If the phone is asking, tap Allow" : "Opening"),
    s.free == null ? (s.waited > 5000 ? row("Storage", "warn", "Could not check the free space") : row("Storage", "wait", "Checking")) : row("Storage", s.free < 400e6 ? "bad" : s.free < 1.2e9 ? "warn" : "ok", s.free === Infinity ? "Ready" : `Space for about ${s.free > 7.2e9 ? Math.floor(s.free / 2.4e9) + " hours" : Math.floor(s.free / 40e6) + " minutes"}`),
  ];
}
