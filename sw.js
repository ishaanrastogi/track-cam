// Lets the installed app open without signal, for example at a track. Online, the newest version always wins.
const CACHE = "track-cam";
const FILES = ["./", "app.css", "app.js", "camera.js", "gps.js", "imu.js", "overlay.js", "recorder.js", "settings.js", "store.js", "logo.svg", "icon-512.png", "manifest.webmanifest"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), stored = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    if (!stored) return fresh;
    fresh.catch(() => {});
    return Promise.race([fresh.catch(() => stored), new Promise(ok => setTimeout(() => ok(stored), 4000))]);   // weak signal: do not wait
  })());
});
