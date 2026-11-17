/**
 * Grades a freely drawn character against its reference strokes (Make Me a Hanzi
 * medians: 1024-unit box, y-up, top at 900). Position and size are normalised away,
 * so only the strokes' shapes, count, order and direction matter.
 */

export type Pt = [number, number];
export type StrokeVerdict = "ok" | "order" | "backwards" | "wrong";
export type Check = {
  verdicts: StrokeVerdict[]; // one per drawn stroke
  missing: number[]; // reference strokes nobody matched
  ok: boolean;
  summary: string;
  /** Maps a drawn point onto the reference (y-down 1024 box), as the grader saw it. */
  fit: (p: Pt) => Pt;
};

const N = 24;

function resample(points: Pt[]): Pt[] {
  if (points.length === 1) return Array.from({ length: N }, () => points[0]);
  const segs: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    segs.push(d);
    total += d;
  }
  if (total === 0) return Array.from({ length: N }, () => points[0]);
  const out: Pt[] = [];
  for (let k = 0; k < N; k++) {
    let target = (total * k) / (N - 1);
    let i = 0;
    while (i < segs.length - 1 && target > segs[i]) target -= segs[i++];
    const t = segs[i] ? Math.min(1, target / segs[i]) : 0;
    const a = points[i];
    const b = points[i + 1];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

function bbox(strokes: Pt[][]) {
  const xs = strokes.flat().map((p) => p[0]);
  const ys = strokes.flat().map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, size: Math.max(x1 - x0, y1 - y0, 1) };
}

const pathLength = (s: Pt[]) => s.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - s[i - 1][0], p[1] - s[i - 1][1]) : 0), 0);
/** Length ignoring hand jitter: measured over a few evenly spaced points of the resampled stroke. */
const smoothLength = (s: Pt[]) => pathLength(s.filter((_, i) => i % 6 === 0 || i === s.length - 1));
const angleOf = (s: Pt[]) => Math.atan2(s[s.length - 1][1] - s[0][1], s[s.length - 1][0] - s[0][0]);
const similarDirection = (a: Pt[], b: Pt[]) => {
  let d = Math.abs(angleOf(a) - angleOf(b)) % Math.PI; // treat a stroke and its reverse alike
  if (d > Math.PI / 2) d = Math.PI - d;
  return d < Math.PI / 6;
};

const meanDist = (a: Pt[], b: Pt[]) =>
  a.reduce((s, p, i) => s + Math.hypot(p[0] - b[i][0], p[1] - b[i][1]), 0) / a.length;

/**
 * Compares the drawn strokes with the reference medians after normalising position
 * and size (both fitted to the same bounding box), so where and how big the learner
 * wrote doesn't matter — only the strokes' shapes, count, order and direction.
 */
export function grade(drawn: Pt[][], medians: Pt[][]): Check {
  const ref = medians.map((m) => m.map(([x, y]) => [x, 900 - y] as Pt)); // to y-down
  const rb = bbox(ref);
  const db = bbox(drawn);
  const k = rb.size / db.size;
  const fit = ([x, y]: Pt): Pt => [(x - db.cx) * k + rb.cx, (y - db.cy) * k + rb.cy];
  const norm = drawn.map((s) => resample(s.map(fit)));
  const refS = ref.map(resample);
  const threshold = 0.2 * rb.size + 40;

  // Pair each drawn stroke with its closest unused reference stroke (closest pairs first).
  const pairs: { d: number; r: number; dist: number; backwards: boolean }[] = [];
  for (let d = 0; d < norm.length; d++)
    for (let r = 0; r < refS.length; r++) {
      // Relative length matters too (土 vs 士 differ only in which line is longer).
      const ratio = (smoothLength(norm[d]) + 30) / (smoothLength(refS[r]) + 30);
      if (ratio < 0.4 || ratio > 2.5) continue;
      const fwd = meanDist(norm[d], refS[r]);
      const back = meanDist([...norm[d]].reverse(), refS[r]);
      pairs.push({ d, r, dist: Math.min(fwd, back), backwards: back < fwd * 0.7 });
    }
  pairs.sort((a, b) => a.dist - b.dist);
  const matchOf = new Array<number>(norm.length).fill(-1);
  const backwardsOf = new Array<boolean>(norm.length).fill(false);
  const usedRef = new Set<number>();
  for (const p of pairs) {
    if (p.dist > threshold || matchOf[p.d] !== -1 || usedRef.has(p.r)) continue;
    matchOf[p.d] = p.r;
    backwardsOf[p.d] = p.backwards;
    usedRef.add(p.r);
  }

  // Order: the drawn strokes should hit the reference strokes in increasing order.
  // A stroke is "out of order" if it comes after a stroke that belongs later.
  const outOfOrder = new Set<number>();
  let maxSoFar = -1;
  matchOf.forEach((r, d) => {
    if (r < 0) return;
    if (r < maxSoFar) outOfOrder.add(d);
    maxSoFar = Math.max(maxSoFar, r);
  });

  // Proportions: where one reference stroke is clearly longer than another (士 vs 土,
  // 未 vs 末), the drawing must keep that relationship. Each violation marks the
  // shorter-than-it-should-be stroke as wrong.
  const refLen = refS.map(smoothLength);
  const drawnLen = norm.map(smoothLength);
  const badProportion = new Set<number>();
  for (let a = 0; a < matchOf.length; a++)
    for (let b = 0; b < matchOf.length; b++) {
      const ra = matchOf[a];
      const rb2 = matchOf[b];
      if (a === b || ra < 0 || rb2 < 0) continue;
      if (!similarDirection(refS[ra], refS[rb2])) continue; // only compare like with like (two horizontals…)
      // flag only a clear reversal (the long one drawn noticeably shorter), not near-equal sloppiness
      if (refLen[ra] >= 1.3 * refLen[rb2] && drawnLen[a] < 0.85 * drawnLen[b]) badProportion.add(a);
    }

  const verdicts: StrokeVerdict[] = matchOf.map((r, d) =>
    badProportion.has(d) ? "wrong" :
    r < 0 ? "wrong" : outOfOrder.has(d) ? "order" : backwardsOf[d] ? "backwards" : "ok",
  );
  const missing = refS.map((_, i) => i).filter((i) => !usedRef.has(i));
  const proportion = badProportion.size;
  const wrong = verdicts.filter((v) => v === "wrong").length - proportion;
  const order = verdicts.filter((v) => v === "order").length;
  const backwards = verdicts.filter((v) => v === "backwards").length;

  // Right = every stroke there and recognisable; one slip in order and one in direction are tolerated.
  const ok = wrong === 0 && proportion === 0 && missing.length === 0 && order <= 1 && backwards <= 1;
  const parts: string[] = [];
  if (missing.length) parts.push(`${missing.length} stroke${missing.length > 1 ? "s" : ""} missing`);
  if (wrong) parts.push(`${wrong} extra or unrecognised stroke${wrong > 1 ? "s" : ""}`);
  if (proportion) parts.push(`${proportion} stroke${proportion > 1 ? "s" : ""} too short compared with the others`);
  if (order) parts.push(`${order} out of order`);
  if (backwards) parts.push(`${backwards} drawn backwards`);
  const summary =
    parts.length === 0
      ? "Perfect — right strokes, right order."
      : (ok ? "Right, with a small slip: " : "Not quite: ") + parts.join(", ") + ".";
  return { verdicts, missing, ok, summary, fit };
}
