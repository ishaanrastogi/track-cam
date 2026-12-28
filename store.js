// Recordings are written to the phone second by second, so a crash loses at most the last moment.
let opening = null;
function db() {
  return opening ||= new Promise((ok, no) => {
    const r = indexedDB.open("track-cam", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("recordings", { keyPath: "id" }); r.result.createObjectStore("chunks"); r.result.createObjectStore("rows"); };
    r.onsuccess = () => ok(r.result); r.onerror = () => { opening = null; no(r.error); };
    setTimeout(() => { if (r.readyState !== "done") { opening = null; no(new Error("The phone's storage did not answer")); } }, 10000);
  });
}
async function run(stores, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(stores, mode, mode === "readwrite" ? { durability: "strict" } : undefined), r = fn(t);
    t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error || new Error("Storage failed"));
  });
}
const all = id => IDBKeyRange.bound([id, 0], [id, Infinity]);
export const put = rec => run(["recordings"], "readwrite", t => t.objectStore("recordings").put(rec));
export const addChunk = (id, n, blob) => run(["chunks"], "readwrite", t => t.objectStore("chunks").put(blob, [id, n]));
export const addRow = (id, n, row) => run(["rows"], "readwrite", t => t.objectStore("rows").put(row, [id, n]));
export const chunks = id => run(["chunks"], "readonly", t => t.objectStore("chunks").getAll(all(id)));
export const rows = id => run(["rows"], "readonly", t => t.objectStore("rows").getAll(all(id)));
export const list = async () => (await run(["recordings"], "readonly", t => t.objectStore("recordings").getAll())).sort((a, b) => b.id - a.id);
export const remove = id => run(["recordings", "chunks", "rows"], "readwrite", t => { t.objectStore("recordings").delete(id); t.objectStore("chunks").delete(all(id)); t.objectStore("rows").delete(all(id)); });
