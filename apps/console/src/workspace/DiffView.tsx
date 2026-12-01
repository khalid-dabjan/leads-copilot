import type { DiffPart } from "@lead-copilot/shared";
import { percent } from "../lib/format.js";

/** What the agent changed before sending: insertions in teal, deletions struck through. */
export function DiffView({ parts, ratio }: { parts: DiffPart[]; ratio: number | null }) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-3">
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-500">
        <span>Edited before sending</span>
        {ratio !== null && <span className="tnum">{percent(ratio)} of the text changed</span>}
      </div>
      <p dir="auto" className="whitespace-pre-line text-[13px] leading-relaxed text-zinc-700">
        {parts.map((p, i) =>
          p.op === "equal" ? (
            <span key={i}>{p.text}</span>
          ) : p.op === "insert" ? (
            <ins key={i} className="rounded-sm bg-teal-50 text-teal-900 no-underline decoration-teal-700/40 [text-decoration-line:underline] [text-underline-offset:3px]">
              {p.text}
            </ins>
          ) : (
            <del key={i} className="me-1 text-zinc-400 decoration-zinc-400">
              {p.text}
            </del>
          ),
        )}
      </p>
    </div>
  );
}
