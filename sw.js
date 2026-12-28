// Opens the installed app from the phone at once, even without signal.
// Change VERSION with every release: the new files are fetched together in the background and used from the next opening.
const VERSION = "2026-12-28.2";
const CACHE = "track-cam-" + VERSION;
const FILES = ["./", "app.css", "app.js", "camera.js", "gps.js", "imu.js", "overlay.js", "recorder.js", "settings.js", "store.js", "logo.svg", "icon-512.png", "manifest.webmanifest"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" }))))); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("track-cam") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/test")) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
