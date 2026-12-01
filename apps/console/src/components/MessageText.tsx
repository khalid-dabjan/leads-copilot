import { cx } from "./ui.js";

/**
 * Message text as written, with one nicety: lines starting with "- " become a hanging-indent list,
 * so listing rows in a draft scan like a list instead of a wall of text.
 */
export function MessageText({ text, className }: { text: string; className?: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const isItem = /^\s*-\s+/.test(line);
    const last = blocks.at(-1);
    if (last && last.list === isItem) last.lines.push(line);
    else blocks.push({ list: isItem, lines: [line] });
  }
  return (
    <div dir="auto" className={cx("flex flex-col gap-1.5", className)}>
      {blocks.map((b, i) =>
        b.list ? (
          <ul key={i} className="flex flex-col gap-1 ps-4">
            {b.lines.map((l, j) => (
              <li key={j} className="list-disc marker:text-zinc-400">
                {l.replace(/^\s*-\s+/, "")}
              </li>
            ))}
          </ul>
        ) : (
          <p key={i} className="whitespace-pre-line">
            {b.lines.join("\n")}
          </p>
        ),
      )}
    </div>
  );
}
