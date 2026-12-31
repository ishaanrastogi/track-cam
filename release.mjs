// Run before every release: node release.mjs 2027-01-15.1
// Writes the version and a fingerprint of every file into sw.js, so a phone never mixes files of two versions.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const version = process.argv[2]; if (!/^\d{4}-\d\d-\d\d\.\d+$/.test(version || "")) throw new Error("Give a version, such as 2027-01-15.1");
const names = readdirSync(".").filter(f => /\.(js|css|svg|png|webmanifest)$/.test(f) && f !== "sw.js").sort();
const print = f => createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 16);
const files = Object.fromEntries([["./", print("index.html")], ...names.map(f => [f, print(f)])]);
const s = readFileSync("sw.js", "utf8").replace(/const VERSION = .*/, `const VERSION = "${version}";`).replace(/const FILES = .*/, `const FILES = ${JSON.stringify(files)};`);
writeFileSync("sw.js", s); console.log(version, Object.keys(files).length, "files");
