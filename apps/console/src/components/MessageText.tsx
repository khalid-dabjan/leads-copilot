import { isMostlyArabic, isolateLatinRuns, lineDirection } from "@lead-copilot/shared";
import { cx } from "./ui.js";

/**
 * Message text as written, rendered line by line, each line with its own direction (lineDirection:
 * dir="auto" semantics, but skipping isolated runs, which Chrome's dir="auto" does not). Latin runs inside Arabic are isolated (the API
 * does this when it sends; doing it here too is idempotent and covers drafts not yet sent).
 * Lines starting with "- " become a hanging-indent list.
 */
export function MessageText({ text, className }: { text: string; className?: string }) {
  const lines = isolateLatinRuns(text).split("\n");
  const base = isMostlyArabic(text) ? "rtl" : "ltr";
  const dirOf = (l: string) => lineDirection(l, base);
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of lines) {
    const isItem = /^\s*-\s+/.test(line);
    const last = blocks.at(-1);
    if (last && last.list === isItem) last.lines.push(line);
    else blocks.push({ list: isItem, lines: [line] });
  }
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      {blocks.map((b, i) =>
        b.list ? (
          <ul key={i} dir={base} className="flex flex-col gap-1 ps-4">
            {b.lines.map((l, j) => (
              <li key={j} dir={dirOf(l)} className="list-disc marker:text-zinc-400">
                {l.replace(/^\s*-\s+/, "")}
              </li>
            ))}
          </ul>
        ) : (
          <div key={i}>
            {b.lines.map((l, j) => (
              <p key={j} dir={dirOf(l)}>
                {l === "" ? " " : l}
              </p>
            ))}
          </div>
        ),
      )}
    </div>
  );
}
