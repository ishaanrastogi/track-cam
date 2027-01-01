// Opens the installed app from the phone at once, even without signal.
// Run release.mjs with every release: the new files are fetched together in the background and used from the next opening.
const VERSION = "2027-01-01.2";
const CACHE = "track-cam-" + VERSION;
const FILES = {"./":"ac1694442e0b770a","app.css":"2a4da3999e316a7e","app.js":"0a6af9e68169af5f","camera.js":"26c1f95d7ecc0db0","cfd.png":"6c929c68400c1ed4","checks.js":"1add13c79c04e795","gps.js":"85bc02bc7d3ba608","icon-512.png":"90104db4ade3207f","imu.js":"fda914b51a2bab1a","lenses.js":"816959939a5dd3d4","lock.js":"e0bfb5d74c1ac98e","logo.svg":"c931d4b5267a29b5","manifest.webmanifest":"ca8f684dc49bfe95","mp4.js":"e78adde688b72e9c","overlay.js":"c4d986fca7192cdd","recorder.js":"bbe07444abdf3369","settings.js":"56d5e050fcb3f8b3","store.js":"4fdb9ed36a924cce","sync.js":"514eb9178521e567"};
let began = 0;
self.addEventListener("install", e => { began = Date.now(); e.waitUntil(collect().then(() => self.skipWaiting())); });
// Takes a file only when it is exactly the one of this version. For a short while after a release the server can still hand out old ones.
async function collect() {
  const cache = await caches.open(CACHE);
  await Promise.all(Object.entries(FILES).map(async ([f, print]) => {
    for (let i = 0; ; i++) {
      const r = await fetch(new Request(f, { cache: "reload" }));
      if (r.ok && [...new Uint8Array(await crypto.subtle.digest("SHA-256", await r.clone().arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join("").startsWith(print)) return cache.put(f, r);
      if (i === 5) throw new Error(f + " is not the one of this version yet");       // the phone keeps the version it has and tries again at the next opening
      await new Promise(ok => setTimeout(ok, 3000));
    }
  }));
}
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("track-cam") && k !== CACHE).map(k => caches.delete(k))).then(() => self.clients.claim()).then(async () => {
  // Versions before .3 could get stuck on the start screen and cannot refresh themselves. Only right after opening, never during a drive
  if (Date.now() - began < 15000 && ks.some(k => k === "track-cam" || k === "track-cam-2026-12-28.2")) for (const w of await self.clients.matchAll({ type: "window" })) if (new URL(w.url).pathname === "/") w.navigate(w.url).catch(() => {});
}))));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/test")) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
