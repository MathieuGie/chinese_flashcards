// Builds public/hanzi-medians.bin — a compact table of every character's stroke
// shapes, used by the handwriting recogniser (src/lib/recognize.ts).
//
// Source: Make Me a Hanzi stroke medians via the hanzi-writer-data package
// (1024-unit box, y-up, top at 900). Each stroke is resampled to P points and
// quantised to one byte per coordinate (0..255 ≈ 4 units), y flipped to y-down.
//
// File: one byte P, then records. Characters used in fewer than MIN_WORDS
// simplified CC-CEDICT words are left out (the quiz adds its target character
// itself, so rare deck characters still work).
//
// Record layout: codepoint (3 bytes, big-endian) · stroke count (1 byte) ·
// strokes × P × (x, y) bytes.
//
//   node scripts/build-medians.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const P = Number(process.env.P ?? 6);
const MIN_WORDS = 3; // keep characters used in at least this many simplified CC-CEDICT words
const dir = join(import.meta.dirname, "../node_modules/hanzi-writer-data");
const out = join(import.meta.dirname, "../public/hanzi-medians.bin");

function resample(points) {
  if (points.length === 1) return Array.from({ length: P }, () => points[0]);
  const segs = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    segs.push(d);
    total += d;
  }
  if (total === 0) return Array.from({ length: P }, () => points[0]);
  const res = [];
  for (let k = 0; k < P; k++) {
    let target = (total * k) / (P - 1);
    let i = 0;
    while (i < segs.length - 1 && target > segs[i]) target -= segs[i++];
    const t = segs[i] ? Math.min(1, target / segs[i]) : 0;
    const [a, b] = [points[i], points[i + 1]];
    res.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return res;
}

const words = new Map();
for (const l of gunzipSync(readFileSync(join(import.meta.dirname, "../data/cedict.txt.gz"))).toString("utf8").split(/\r?\n/)) {
  if (l.startsWith("#")) continue;
  for (const c of l.split(" ")[1] ?? "") words.set(c, (words.get(c) ?? 0) + 1);
}

const q = (v) => Math.max(0, Math.min(255, Math.round(v / 4)));
const chunks = [];
let count = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const ch = f.slice(0, -5);
  if ([...ch].length !== 1 || (words.get(ch) ?? 0) < MIN_WORDS) continue;
  const { medians } = JSON.parse(readFileSync(join(dir, f), "utf8"));
  if (!medians?.length || medians.length > 255) continue;
  const cp = ch.codePointAt(0);
  const buf = Buffer.alloc(4 + medians.length * P * 2);
  buf.writeUIntBE(cp, 0, 3);
  buf[3] = medians.length;
  let o = 4;
  for (const m of medians)
    for (const [x, y] of resample(m)) {
      buf[o++] = q(x);
      buf[o++] = q(900 - y);
    }
  chunks.push(buf);
  count++;
}
const all = Buffer.concat([Buffer.from([P]), ...chunks]);
writeFileSync(out, all);
console.log(`${count} characters, ${(all.length / 1024).toFixed(0)} KB → ${out}`);
