# Track Cam

Phone web app that records the road and cabin cameras into one 1280x720 video, with GPS coordinates and a live G-force meter.
Plain JavaScript modules, no build step, no server, no API keys. Pushing to `main` publishes to https://track-cam.pages.dev.
Run `node release.mjs <version>` before every release, or phones that have opened the app keep the old files.

| File | What it does |
| --- | --- |
| `app.js` | Screens, buttons, status, saving |
| `checks.js` | The checks shown after Start Track Cam |
| `camera.js` | Opens both cameras, notices frozen pictures, reopens lost cameras |
| `overlay.js` | Everything drawn on the video |
| `imu.js` | Motion sensors to forward and sideways g. The gyroscope carries gravity, GPS speed takes off its drift, and it learns which way is forward |
| `lenses.js` | Which road cameras the phone offers: Camera 1 (wide), 2 (1x), 3 (2x) |
| `gps.js` | Position, speed, distance; gives the real change of speed to `imu.js` |
| `recorder.js` | Video and CSV recording, recovery |
| `mp4.js` | Turns the browser's fragmented MP4 into an ordinary one that galleries and editors accept |
| `lock.js` | The PIN screen. The page and its code are public, so this is asked once per device and keeps people out of the app, not out of the code |
| `sync.js` | Measures each camera's delay against the gyroscope, and pairs road picture, cabin picture and G-meter of the same moment |
| `store.js` | On-device storage (IndexedDB), written every second |
| `test/` | Checks what a phone's browser can do |

## CSV

One row per second: `time, video_seconds, latitude, longitude, accuracy_m, speed_kmh, heading_deg, forward_g, sideways_g`.
Forward is positive when speeding up and negative when braking. Sideways is positive when turning right.
A cell is empty when there was no reading. A position older than 3 seconds counts as no reading.

Cameras, motion and GPS need HTTPS (or `localhost`).
