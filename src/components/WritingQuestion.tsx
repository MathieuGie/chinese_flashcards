"use client";
import { useEffect, useRef, useState } from "react";
import { grade, type Pt } from "@/lib/handwriting";
import { loadTable, recognize, type Candidate } from "@/lib/recognize";

/**
 * Handwriting recall. The learner draws each character of the word freely — any
 * size, anywhere in the box, in any stroke order — and presses Check. A handwriting
 * recogniser then lists the 5 characters the drawing looks most like; the answer
 * counts as right if the target is among them. The candidates show what the drawing
 * resembled (a wrong radical, a lookalike…), and the correct character is shown
 * behind the drawing with its stroke order.
 *
 * Stroke data: Make Me a Hanzi via the hanzi-writer-data package on jsDelivr
 * (paths + stroke medians in a 1024-unit box, y-up with the top at 900), and the
 * compact recognition table public/hanzi-medians.bin (scripts/build-medians.mjs).
 */

export interface WritingResult {
  correct: boolean;
  mistakes: number;
  needed: string[]; // characters that weren't right
  skipped: boolean; // stroke data unavailable — don't grade
}

type CharData = { strokes: string[]; medians: Pt[][] };
type CharResult = { char: string; ok: boolean; issues: number; skipped?: boolean };

const TOP = 5;
const DATA_URL = (c: string) => `https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/${encodeURIComponent(c)}.json`;
const cache = new Map<string, Promise<CharData>>();
const loadChar = (c: string) => {
  if (!cache.has(c))
    cache.set(
      c,
      fetch(DATA_URL(c)).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<CharData>;
      }),
    );
  return cache.get(c)!;
};

export function WritingQuestion({ chars, onDone }: { chars: string[]; onDone: (r: WritingResult) => void }) {
  const [results, setResults] = useState<CharResult[]>([]);
  const idx = results.length;

  // Fetch every character's data (and the recognition table) up front.
  useEffect(() => {
    chars.forEach((c) => loadChar(c).catch(() => {}));
    loadTable().catch(() => {});
  }, [chars]);

  const finishChar = (r: CharResult) => {
    const next = [...results, r];
    setResults(next);
    if (next.length === chars.length) {
      onDone({
        correct: next.every((c) => c.ok || c.skipped),
        mistakes: next.reduce((a, c) => a + c.issues, 0),
        needed: next.filter((c) => !c.ok && !c.skipped).map((c) => c.char),
        skipped: next.some((c) => c.skipped),
      });
    }
  };

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      {chars.length > 1 && (
        <div className="flex gap-2">
          {chars.map((c, i) => {
            const r = results[i];
            const cls = !r
              ? i === idx
                ? "border-seal text-seal"
                : "border-line text-ink-soft/40"
              : r.ok || r.skipped
                ? "border-jade/40 bg-jade/10"
                : "border-seal/40 bg-seal/10";
            return (
              <div key={i} className={`w-11 h-11 rounded-lg border-2 grid place-items-center font-hanzi text-2xl ${cls}`}>
                {r ? c : i === idx ? "✎" : "?"}
              </div>
            );
          })}
        </div>
      )}
      {idx < chars.length && (
        <CharPad key={idx} char={chars[idx]} last={idx === chars.length - 1} onComplete={finishChar} />
      )}
    </div>
  );
}

type Result =
  | { kind: "recognised"; candidates: Candidate[]; rank: number; fit: (p: Pt) => Pt } // rank -1 = not in the top 5
  | { kind: "gaveUp" };

function CharPad({ char, last, onComplete }: { char: string; last: boolean; onComplete: (r: CharResult) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [data, setData] = useState<CharData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [strokes, setStrokes] = useState<Pt[][]>([]);
  const [drawing, setDrawing] = useState<Pt[] | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState(false);
  const [overridden, setOverridden] = useState(false);

  useEffect(() => {
    let alive = true;
    loadChar(char).then(
      (d) => alive && setData(d),
      () => alive && setLoadError(true),
    );
    return () => {
      alive = false;
    };
  }, [char]);

  /** Pointer position in the 1024-unit box (y down). */
  const toBox = (e: React.PointerEvent): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 1024, ((e.clientY - r.top) / r.height) * 1024];
  };

  const done = result !== null;
  const down = (e: React.PointerEvent) => {
    if (done || checking || !data) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrawing([toBox(e)]);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing) return;
    const p = toBox(e);
    const q = drawing[drawing.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 4) setDrawing([...drawing, p]);
  };
  const up = () => {
    if (!drawing) return;
    const stroke = drawing; // a tap counts too (dots like 丶 are tiny strokes)
    setStrokes((s) => [...s, stroke]);
    setDrawing(null);
  };

  const runCheck = async () => {
    if (!data) return;
    setChecking(true);
    setCheckError(false);
    try {
      const candidates = await recognize(strokes, TOP, { char, medians: data.medians });
      setResult({
        kind: "recognised",
        candidates,
        rank: candidates.findIndex((c) => c.char === char),
        fit: grade(strokes, data.medians).fit, // only to lay the drawing over the reference
      });
    } catch {
      setCheckError(true);
    } finally {
      setChecking(false);
    }
  };

  const rank = result?.kind === "recognised" ? result.rank : -1;
  const ok = result?.kind === "recognised" && (rank >= 0 || overridden);
  const issues = !result ? 0 : result.kind === "gaveUp" || rank !== 0 ? 1 : 0;

  let summary = "";
  if (result?.kind === "gaveUp") summary = "Here's how it's written — follow the numbers for the stroke order.";
  else if (result && overridden) summary = "Counted as right.";
  else if (result?.kind === "recognised") {
    const first = result.candidates[0]?.char;
    summary =
      rank === 0
        ? `Recognised as ${char} — well done!`
        : rank > 0
          ? `Right — though it read a little more like ${first}. ${char} came #${rank + 1}.`
          : first
            ? `Not quite — compare with ${char} behind your drawing.`
            : "Couldn't read that — compare with the character behind your drawing.";
  }

  const fit = result?.kind === "recognised" ? result.fit : (p: Pt) => p;

  return (
    <div className="flex flex-col items-center gap-2 w-full">
      <div className="relative w-full max-w-[300px] aspect-square rounded-2xl border border-line bg-card">
        <svg
          ref={svg}
          viewBox="0 0 1024 1024"
          className="absolute inset-0 w-full h-full"
          style={{ touchAction: "none" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        >
          {/* 米字格 practice grid */}
          <g stroke="var(--line)" strokeWidth="3" strokeDasharray="14 14">
            <line x1="512" y1="0" x2="512" y2="1024" />
            <line x1="0" y1="512" x2="1024" y2="512" />
            <line x1="0" y1="0" x2="1024" y2="1024" />
            <line x1="1024" y1="0" x2="0" y2="1024" />
          </g>

          {/* the correct character, revealed after checking */}
          {done && data && (
            <g transform="translate(0, 900) scale(1, -1)">
              {data.strokes.map((d, i) => (
                <path key={i} d={d} fill="var(--ink)" opacity={result.kind === "gaveUp" ? 0.55 : 0.14} />
              ))}
            </g>
          )}

          {/* the learner's strokes, laid over the reference after checking */}
          {strokes.map((s, i) => (
            <polyline
              key={i}
              points={(s.length > 1 ? s : [s[0], [s[0][0] + 1, s[0][1] + 1] as Pt])
                .map((p) => (done ? fit(p) : p).join(","))
                .join(" ")}
              fill="none"
              stroke={done ? (ok ? "var(--jade)" : "var(--seal)") : "var(--ink)"}
              strokeWidth="34"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={done ? 0.75 : 1}
            />
          ))}

          {/* stroke-order numbers on top of everything */}
          {done && data && (
            <g>
              {data.medians.map((m, i) => (
                <text
                  key={i}
                  x={m[0][0]}
                  y={900 - m[0][1]}
                  fontSize="56"
                  fontWeight="600"
                  fill="var(--ink)"
                  stroke="var(--card)"
                  strokeWidth="10"
                  paintOrder="stroke"
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {i + 1}
                </text>
              ))}
            </g>
          )}
          {drawing && (
            <polyline
              points={drawing.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke="var(--ink)"
              strokeWidth="34"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
        {!data && !loadError && (
          <div className="absolute inset-0 grid place-items-center text-ink-soft text-sm pointer-events-none">Loading…</div>
        )}
        {loadError && (
          <div className="absolute inset-0 grid place-items-center text-center p-4 text-sm text-seal">
            <div>
              Couldn&apos;t load stroke data for {char}.
              <button
                className="btn-ghost mt-2 block mx-auto"
                onClick={() => onComplete({ char, ok: false, issues: 0, skipped: true })}
              >
                Skip
              </button>
            </div>
          </div>
        )}
      </div>

      {!done ? (
        <div className="flex flex-col items-center gap-2">
          <div className="flex items-center gap-2 flex-wrap justify-center">
            <button className="btn-ghost py-2" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length || checking}>
              Undo
            </button>
            <button className="btn-ghost py-2" onClick={() => setStrokes([])} disabled={!strokes.length || checking}>
              Clear
            </button>
            <button className="btn-primary py-2" onClick={runCheck} disabled={!strokes.length || !data || checking}>
              {checking ? "Reading…" : "Check"}
            </button>
            <button className="text-sm text-ink-soft underline ml-1" onClick={() => setResult({ kind: "gaveUp" })} disabled={!data || checking}>
              I don&apos;t know
            </button>
          </div>
          {checkError && <div className="text-xs text-seal">Couldn&apos;t load the handwriting reader — check your connection and try again.</div>}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 text-center max-w-[320px]">
          {result.kind === "recognised" && result.candidates.length > 0 && (
            <div className="flex flex-col items-center gap-1">
              <div className="text-xs text-ink-soft">Your drawing looks like</div>
              <div className="flex gap-1.5">
                {result.candidates.map((c, i) => (
                  <div
                    key={c.char}
                    className={`w-11 h-11 rounded-lg border-2 grid place-items-center font-hanzi text-2xl ${
                      c.char === char ? "border-jade bg-jade/10 text-jade" : i === 0 ? "border-ink/30" : "border-line text-ink-soft"
                    }`}
                  >
                    {c.char}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className={`text-sm ${ok ? "text-jade" : "text-seal"}`}>{summary}</div>
          <div className="flex gap-2">
            {result.kind === "recognised" && rank < 0 && !overridden && (
              <button className="btn-ghost py-2" onClick={() => setOverridden(true)}>
                My writing was right
              </button>
            )}
            <button className="btn-primary py-2" onClick={() => onComplete({ char, ok, issues })}>
              {last ? "Done" : "Next character"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
