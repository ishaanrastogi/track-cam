// Turns the browser's MP4 into an ordinary one. Browsers write a video in hundreds of small pieces with no overall index
// ("fragmented"), which many galleries and editors refuse. This builds the index and leaves the pictures and sound untouched.
const text = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
const view = u => new DataView(u.buffer, u.byteOffset, u.byteLength);
const join = parts => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const u32 = (...n) => { const b = new Uint8Array(n.length * 4), v = view(b); n.forEach((x, i) => v.setUint32(i * 4, x)); return b; };
const box = (type, ...parts) => { const body = join(parts); return join([u32(body.length + 8), Uint8Array.from(type, c => c.charCodeAt(0)), body]); };

function* boxes(u) {
  const v = view(u);
  for (let o = 0; o + 8 <= u.length;) {
    let size = v.getUint32(o), head = 8; if (size === 1) { size = Number(v.getBigUint64(o + 8)); head = 16; } if (size === 0) size = u.length - o;
    if (size < head || o + size > u.length) return;
    yield { type: text(v, o + 4), all: u.subarray(o, o + size), body: u.subarray(o + head, o + size) }; o += size;
  }
}
const find = (u, ...path) => path.reduce((a, t) => { if (!a) return null; for (const b of boxes(a)) if (b.type === t) return b.body; return null; }, u);
const findAll = (u, t) => [...boxes(u)].filter(b => b.type === t).map(b => b.body);

// Copies a header box with its times and length filled in. `at` gives the field positions for the 32-bit and 64-bit forms.
function timed(type, body, at, length, created) {
  const b = body.slice(), v = view(b), long = v.getUint8(0) === 1, p = at[long ? 1 : 0];
  const put = (o, n) => long ? v.setBigUint64(o, BigInt(Math.round(n))) : v.setUint32(o, Math.min(0xffffffff, Math.round(n)));
  put(4, created); put(long ? 12 : 8, created); put(p, length);
  return box(type, b);
}
function runs(list) { const out = []; for (const x of list) { if (out.length && out[out.length - 1][1] === x) out[out.length - 1][0]++; else out.push([1, x]); } return out; }
const table = (type, entries, version = 0) => box(type, u32(version << 24, entries.length), u32(...entries.flat()));
const numbers = (type, list, ...before) => { const b = new Uint8Array(list.length * 4), v = view(b); list.forEach((x, i) => v.setUint32(i * 4, x)); return box(type, u32(0, ...before, list.length), b); };

// soundLater: how many ms the sound must move back to meet the picture, which reaches the recorder later than the sound does.
// Returns a Blob, or null when the file is not a fragmented MP4 (nothing to do)
export async function ordinary(file, date = new Date(), soundLater = 0) {
  const read = async (from, n) => new Uint8Array(await file.slice(from, Math.min(file.size, from + n)).arrayBuffer());
  let ftyp = null, moov = null, tracks = null, moofAt = -1, moof = null; const data = []; let dataSize = 0;
  for (let at = 0; at + 8 <= file.size;) {
    const head = await read(at, 8192), v = view(head); if (head.length < 16) break;
    const type = text(v, 4); let size = v.getUint32(0), h = 8; if (size === 1) { size = Number(v.getBigUint64(8)); h = 16; }
    const open = size === 0; if (open) size = file.size - at;
    if (size < h || at + size > file.size) break;                  // cut off by a crash: keep everything before it
    const whole = async () => size <= head.length ? head.slice(0, size) : read(at, size);
    if (type === "ftyp") ftyp = await whole();
    else if (type === "moov") { moov = (await whole()).slice(h); if (!find(moov, "mvex")) return null; tracks = setup(moov); }
    else if (type === "moof" && tracks) { moof = (await whole()).slice(h); moofAt = at; }
    else if (type === "mdat" && moof) {
      fragment(tracks, moof, moofAt, at + h, at + size, dataSize); data.push(file.slice(at + h, at + size)); dataSize += size - h; moof = null;
    }
    at += size;
  }
  tracks = tracks && tracks.filter(t => t.sizes.length);
  if (!ftyp || !tracks || !tracks.length) return null;

  const scale = view(find(moov, "mvhd")).getUint8(0) === 1 ? view(find(moov, "mvhd")).getUint32(20) : view(find(moov, "mvhd")).getUint32(12);
  const created = Math.floor(date.getTime() / 1000) + 2082844800, big = dataSize > 0xfff00000;
  for (const t of tracks) if (text(view(find(t.trak, "mdia", "hdlr")), 8) === "soun") t.start += soundLater / 1000 * t.scale;
  const begin = Math.min(...tracks.map(t => t.start / t.scale));
  for (const t of tracks) { t.length = t.durations.reduce((a, b) => a + b, 0); t.wait = Math.round((t.start / t.scale - begin) * scale); }
  const total = Math.max(...tracks.map(t => t.wait + t.length / t.scale * scale));
  const build = shift => box("moov", timed("mvhd", find(moov, "mvhd"), [16, 24], total, created), ...tracks.map(t => {
    const mdia = find(t.trak, "mdia"), minf = find(mdia, "minf"), stbl = find(minf, "stbl"), own = Math.round(t.length / t.scale * scale);
    const head = [...boxes(minf)].filter(b => b.type !== "stbl").map(b => b.all);
    const edits = t.wait ? [[t.wait, 0xffffffff, 0x10000], [own, 0, 0x10000]] : [[own, 0, 0x10000]];
    const places = t.chunks.map(c => c.at + shift);
    return box("trak", timed("tkhd", find(t.trak, "tkhd"), [20, 28], t.wait + own, created), box("edts", table("elst", edits)),
      box("mdia", timed("mdhd", find(mdia, "mdhd"), [16, 24], t.length, created), box("hdlr", find(mdia, "hdlr")), box("minf", ...head, box("stbl",
        box("stsd", find(stbl, "stsd")), table("stts", runs(t.durations)),
        ...(t.offsets.some(x => x) ? [table("ctts", runs(t.offsets.map(x => x >>> 0)), 1)] : []),
        ...(t.keys.length < t.sizes.length ? [numbers("stss", t.keys)] : []),
        table("stsc", t.chunks.map((c, i) => [i + 1, c.n, 1]).filter((c, i, a) => !i || c[1] !== a[i - 1][1])),
        numbers("stsz", t.sizes, 0),
        big ? box("co64", u32(0, places.length), join(places.map(p => u32(Math.floor(p / 4294967296), p % 4294967296)))) : numbers("stco", places)))));
  }));
  const before = ftyp.length + build(0).length + 16, name = box("mdat").slice(4, 8);
  return new Blob([ftyp, build(before), u32(1), name, u32(Math.floor((dataSize + 16) / 4294967296), (dataSize + 16) % 4294967296), ...data], { type: "video/mp4" });
}

function setup(moov) {
  const defaults = {};
  for (const x of findAll(find(moov, "mvex"), "trex")) { const v = view(x); defaults[v.getUint32(4)] = { duration: v.getUint32(12), size: v.getUint32(16), flags: v.getUint32(20) }; }
  return findAll(moov, "trak").map(trak => {
    const k = view(find(trak, "tkhd")), m = view(find(trak, "mdia", "mdhd")), id = k.getUint32(k.getUint8(0) === 1 ? 20 : 12);
    return { trak, id, scale: m.getUint32(m.getUint8(0) === 1 ? 20 : 12), base: defaults[id] || { duration: 0, size: 0, flags: 0 }, start: null, end: 0, sizes: [], durations: [], offsets: [], keys: [], chunks: [] };
  });
}
// Adds the samples of one piece. from/to: where its data sits in the old file; put: where that data goes in the new one.
function fragment(tracks, moof, moofAt, from, to, put) {
  let next = null;
  for (const traf of findAll(moof, "traf")) {
    const h = view(find(traf, "tfhd")), flags = h.getUint32(0) & 0xffffff, t = tracks.find(t => t.id === h.getUint32(4)); if (!t) continue;
    let o = 8, base = flags & 0x20000 || next == null ? moofAt : next; const d = { ...t.base };
    if (flags & 1) { base = Number(h.getBigUint64(o)); o += 8; } if (flags & 2) o += 4;
    if (flags & 8) { d.duration = h.getUint32(o); o += 4; } if (flags & 16) { d.size = h.getUint32(o); o += 4; } if (flags & 32) d.flags = h.getUint32(o);
    const time = find(traf, "tfdt");
    if (time) {
      const v = view(time), at = v.getUint8(0) === 1 ? Number(v.getBigUint64(4)) : v.getUint32(4);
      if (t.start == null) t.start = t.end = at;
      else if (at !== t.end) { const i = t.durations.length - 1, longer = Math.max(0, t.durations[i] + at - t.end); t.end += longer - t.durations[i]; t.durations[i] = longer; }   // keeps picture and sound together across a gap
    } else if (t.start == null) t.start = 0;
    let place = base;
    for (const run of findAll(traf, "trun")) {
      const v = view(run), f = v.getUint32(0) & 0xffffff, n = v.getUint32(4); let p = 8, first = null;
      if (f & 1) { place = base + v.getInt32(p); p += 4; } if (f & 4) { first = v.getUint32(p); p += 4; }
      const start = place, room = [];
      for (let i = 0; i < n; i++) {
        let duration = d.duration, size = d.size, fl = i === 0 && first != null ? first : d.flags, offset = 0;
        if (f & 0x100) { duration = v.getUint32(p); p += 4; } if (f & 0x200) { size = v.getUint32(p); p += 4; }
        if (f & 0x400) { fl = v.getUint32(p); p += 4; } if (f & 0x800) { offset = v.getInt32(p); p += 4; }
        room.push([size, duration, offset, !(fl & 0x10000)]); place += size;
      }
      if (start < from || place > to) throw new Error("Unexpected MP4 layout");
      if (n) t.chunks.push({ at: put + start - from, n });
      for (const [size, duration, offset, key] of room) { t.sizes.push(size); t.durations.push(duration); t.offsets.push(offset); t.end += duration; if (key) t.keys.push(t.sizes.length); }
    }
    next = place;
  }
}
