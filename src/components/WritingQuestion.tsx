"use client";
import { useEffect, useRef, useState } from "react";
import { grade, type Check, type Pt, type StrokeVerdict } from "@/lib/handwriting";

/**
 * Handwriting recall. The learner draws each character of the word freely — any
 * size, anywhere in the box — and presses Check. The drawing is then normalised
 * (scaled and centred onto the reference character) and compared stroke by stroke
 * with the real stroke order: missing/extra strokes, wrong shapes, strokes out of
 * order or drawn backwards. The reference is shown behind the drawing afterwards.
 *
 * Stroke data: Make Me a Hanzi via the hanzi-writer-data package on jsDelivr
 * (paths + stroke medians in a 1024-unit box, y-up with the top at 900).
 */

export interface WritingResult {
  correct: boolean;
  mistakes: number;
  needed: string[]; // characters that weren't right
  skipped: boolean; // stroke data unavailable — don't grade
}

type CharData = { strokes: string[]; medians: Pt[][] };
type CharResult = { char: string; ok: boolean; issues: number; skipped?: boolean };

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

  // Fetch every character's data up front so the next one is ready immediately.
  useEffect(() => {
    chars.forEach((c) => loadChar(c).catch(() => {}));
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

const VERDICT_COLOR: Record<StrokeVerdict, string> = {
  ok: "var(--jade)",
  order: "var(--gold)",
  backwards: "var(--gold)",
  wrong: "var(--seal)",
};

function CharPad({ char, last, onComplete }: { char: string; last: boolean; onComplete: (r: CharResult) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [data, setData] = useState<CharData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [strokes, setStrokes] = useState<Pt[][]>([]);
  const [drawing, setDrawing] = useState<Pt[] | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [overridden, setOverridden] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);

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

  const done = check !== null;
  const down = (e: React.PointerEvent) => {
    if (done || !data) return;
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

  const runCheck = () => data && setCheck(grade(strokes, data.medians));
  const giveUp = () => {
    if (!data) return;
    setGaveUp(true);
    setCheck({
      verdicts: strokes.map(() => "wrong"),
      missing: [], // just show the answer (in ink), not a wall of red
      fit: (p) => p,
      ok: false,
      summary: "Here's how it's written — follow the numbers for the stroke order.",
    });
  };
  const ok = !!check && !gaveUp && (check.ok || overridden);
  const issues = gaveUp ? 1 : check ? check.verdicts.filter((v) => v !== "ok").length + check.missing.length : 0;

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

          {/* reference character with stroke-order numbers, revealed after checking */}
          {done && data && (
            <>
              <g transform="translate(0, 900) scale(1, -1)">
                {data.strokes.map((d, i) => {
                  const miss = check!.missing.includes(i);
                  return <path key={i} d={d} fill={miss ? "var(--seal)" : "var(--ink)"} opacity={miss ? 0.3 : gaveUp ? 0.55 : 0.12} />;
                })}
              </g>
            </>
          )}

          {/* the learner's strokes */}
          {strokes.map((s, i) => (
            <polyline
              key={i}
              points={(s.length > 1 ? s : [s[0], [s[0][0] + 1, s[0][1] + 1] as Pt])
                .map((p) => (done ? check!.fit(p) : p).join(","))
                .join(" ")}
              fill="none"
              stroke={done ? VERDICT_COLOR[check!.verdicts[i]] : "var(--ink)"}
              strokeWidth="34"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={done ? 0.85 : 1}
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
                  fill="var(--ink)" stroke="var(--card)" strokeWidth="10" paintOrder="stroke"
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
        <div className="flex items-center gap-2 flex-wrap justify-center">
          <button className="btn-ghost py-2" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length}>
            Undo
          </button>
          <button className="btn-ghost py-2" onClick={() => setStrokes([])} disabled={!strokes.length}>
            Clear
          </button>
          <button className="btn-primary py-2" onClick={runCheck} disabled={!strokes.length || !data}>
            Check
          </button>
          <button className="text-sm text-ink-soft underline ml-1" onClick={giveUp} disabled={!data}>
            I don&apos;t know
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 text-center max-w-[320px]">
          <div className={`text-sm ${ok ? "text-jade" : "text-seal"}`}>{overridden ? "Counted as right." : check!.summary}</div>
          <div className="text-xs text-ink-soft">
            <span style={{ color: "var(--jade)" }}>■</span> right · <span style={{ color: "var(--gold)" }}>■</span> order or
            direction · <span style={{ color: "var(--seal)" }}>■</span> wrong or missing · numbers = stroke order
          </div>
          <div className="flex gap-2">
            {!ok && !gaveUp && (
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
