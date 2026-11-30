/**
 * Handwriting recognition: which characters does a drawing look like?
 *
 * Compares the drawn strokes with the stroke shapes of every character in
 * public/hanzi-medians.bin (built by scripts/build-medians.mjs from Make Me a
 * Hanzi). Position and size are normalised away; stroke order and direction are
 * ignored, so the learner is only judged on the shape of what they wrote.
 */
import type { Pt } from "./handwriting";

export type Candidate = { char: string; score: number };

type Entry = { char: string; strokes: Float32Array[] }; // each stroke: x0,y0,x1,y1,… normalised

let table: Promise<Entry[]> | null = null;
let P = 6; // points per stroke — set from the table's first byte

/** Normalises strokes to a unit box centred on 0 (aspect ratio kept). */
function normalise(strokes: Pt[][]): Float32Array[] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of strokes)
    for (const [x, y] of s) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const size = Math.max(x1 - x0, y1 - y0, 1);
  return strokes.map((s) => {
    const a = new Float32Array(P * 2);
    s.forEach(([x, y], i) => {
      a[2 * i] = (x - cx) / size;
      a[2 * i + 1] = (y - cy) / size;
    });
    return a;
  });
}

function parse(buf: ArrayBuffer): Entry[] {
  const b = new Uint8Array(buf);
  const out: Entry[] = [];
  P = b[0];
  let o = 1;
  while (o < b.length) {
    const cp = (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
    const n = b[o + 3];
    o += 4;
    const strokes: Pt[][] = [];
    for (let s = 0; s < n; s++) {
      const pts: Pt[] = [];
      for (let k = 0; k < P; k++, o += 2) pts.push([b[o], b[o + 1]]);
      strokes.push(pts);
    }
    out.push({ char: String.fromCodePoint(cp), strokes: normalise(strokes) });
  }
  return out;
}

export function loadTable(url = "/hanzi-medians.bin"): Promise<Entry[]> {
  if (!table)
    table = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.arrayBuffer();
      })
      .then(parse)
      .catch((e) => {
        table = null; // allow a retry
        throw e;
      });
  return table;
}

/** For tests / Node: use an already-loaded table. */
export function setTable(buf: ArrayBuffer) {
  table = Promise.resolve(parse(buf));
}

function resample(points: Pt[]): Pt[] {
  if (points.length === 1) return Array.from({ length: P }, () => points[0]);
  const segs: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    segs.push(d);
    total += d;
  }
  if (total === 0) return Array.from({ length: P }, () => points[0]);
  const out: Pt[] = [];
  for (let k = 0; k < P; k++) {
    let target = (total * k) / (P - 1);
    let i = 0;
    while (i < segs.length - 1 && target > segs[i]) target -= segs[i++];
    const t = segs[i] ? Math.min(1, target / segs[i]) : 0;
    const [a, b] = [points[i], points[i + 1]];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/** Mean point distance between two strokes, either direction (a reversed stroke costs a little more). */
function strokeCost(a: Float32Array, b: Float32Array) {
  let fwd = 0;
  let rev = 0;
  for (let k = 0; k < P; k++) {
    const r = P - 1 - k;
    fwd += Math.hypot(a[2 * k] - b[2 * k], a[2 * k + 1] - b[2 * k + 1]);
    rev += Math.hypot(a[2 * r] - b[2 * k], a[2 * r + 1] - b[2 * k + 1]);
  }
  return Math.min(fwd, rev + 0.15 * P) / P;
}

const MISSING = 0.35; // cost of a stroke with no partner (missing or extra)

/** How unlike the drawing a character is (0 = identical). Strokes are paired greedily, cheapest first. */
function distance(drawn: Float32Array[], ref: Float32Array[]) {
  const pairs: [number, number, number][] = [];
  for (let i = 0; i < drawn.length; i++)
    for (let j = 0; j < ref.length; j++) pairs.push([strokeCost(drawn[i], ref[j]), i, j]);
  pairs.sort((a, b) => a[0] - b[0]);
  const usedD = new Uint8Array(drawn.length);
  const usedR = new Uint8Array(ref.length);
  let cost = 0;
  let matched = 0;
  for (const [c, i, j] of pairs) {
    if (usedD[i] || usedR[j]) continue;
    usedD[i] = usedR[j] = 1;
    cost += c;
    if (++matched === Math.min(drawn.length, ref.length)) break;
  }
  cost += MISSING * Math.abs(drawn.length - ref.length);
  return cost / Math.max(drawn.length, ref.length);
}

/**
 * The k characters the drawing most resembles, best first. `target` (the character
 * being tested, with its Make Me a Hanzi medians) is added to the pool if the table
 * lacks it, so rare characters can still be recognised.
 */
export async function recognize(
  drawn: Pt[][],
  k = 5,
  target?: { char: string; medians: Pt[][] },
): Promise<Candidate[]> {
  let entries = await loadTable();
  if (target && !entries.some((e) => e.char === target.char)) {
    const strokes = target.medians.map((m) => resample(m.map(([x, y]) => [x, 900 - y] as Pt)));
    entries = [...entries, { char: target.char, strokes: normalise(strokes) }];
  }
  return rank(entries, drawn, k);
}

export function rank(entries: Entry[], drawn: Pt[][], k = 5): Candidate[] {
  const strokes = drawn.filter((s) => s.length > 0);
  if (!strokes.length) return [];
  const d = normalise(strokes.map(resample));
  const n = d.length;
  const slack = n <= 3 ? 1 : 2; // tolerate a missed or extra stroke or two
  const best: Candidate[] = [];
  for (const e of entries) {
    if (Math.abs(e.strokes.length - n) > slack) continue;
    const score = distance(d, e.strokes);
    if (best.length < k || score < best[best.length - 1].score) {
      best.push({ char: e.char, score });
      best.sort((a, b) => a.score - b.score);
      if (best.length > k) best.pop();
    }
  }
  return best;
}
