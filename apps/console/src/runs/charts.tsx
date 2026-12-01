import { useState, type ReactNode } from "react";
import { cx } from "../components/ui.js";

/**
 * Small hand-built SVG/HTML charts for the runs dashboard, following the dataviz method:
 * thin marks, 4px rounded data-ends square at the baseline, 2px surface gaps, recessive hairline grid,
 * text in text colours (never the series colour), a hover tooltip on every mark, and a table view.
 */

export function ChartCard({ title, subtitle, table, children, className }: { title: string; subtitle?: string; table: ReactNode; children: ReactNode; className?: string }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <section className={cx("rounded-xl border border-zinc-200 bg-white p-4", className)}>
      <header className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-semibold">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-zinc-500">{subtitle}</p>}
        </div>
        <div className="flex rounded-md border border-zinc-200 p-0.5 text-[11px]">
          {(["chart", "table"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={cx("rounded px-2 py-0.5 capitalize", view === v ? "bg-zinc-100 font-medium text-zinc-900" : "text-zinc-500 hover:text-zinc-800")}>
              {v}
            </button>
          ))}
        </div>
      </header>
      {view === "chart" ? children : table}
    </section>
  );
}

export function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-1 text-[22px] font-semibold tracking-tight">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-zinc-500">{sub}</div>}
    </div>
  );
}

/** Positioned in CSS units relative to the chart box: px numbers or percentage strings. */
function Tooltip({ left, top, children }: { left: number | string; top: number | string; children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+6px)] rounded-md bg-zinc-900 px-2 py-1 text-[11px] whitespace-nowrap text-white shadow-sm" style={{ left, top }}>
      {children}
    </div>
  );
}

// ---------- Tall segmented bar (one whole, <= 6 parts) ----------

export type Segment = { key: string; label: string; value: number; color: string };

/** Fills light enough that a label inside them needs near-black ink instead of white. */
const LIGHT_FILLS = new Set(["var(--color-action-viewing)", "var(--color-action-handoff)", "var(--color-action-close)"]);

export function SegmentedBar({ segments, format }: { segments: Segment[]; format: (v: number, share: number) => string }) {
  const total = segments.reduce((n, s) => n + s.value, 0);
  const [hover, setHover] = useState<{ s: Segment; x: number } | null>(null);
  const parts = segments.filter((s) => s.value > 0);
  return (
    <div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        {/* 28px tall, 2px surface gaps between blocks, 4px corners */}
        <div className="flex h-7 gap-[2px]" role="img" aria-label={parts.map((s) => `${s.label} ${format(s.value, s.value / total)}`).join(", ")}>
          {parts.map((s) => {
            const share = s.value / total;
            const text = `${Math.round(share * 100)}%`;
            return (
              <div
                key={s.key}
                className="relative flex items-center rounded-[4px] px-2"
                style={{ width: `${share * 100}%`, background: s.color }}
                onMouseEnter={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const parent = e.currentTarget.parentElement?.getBoundingClientRect();
                  setHover({ s, x: r.left - (parent?.left ?? 0) + r.width / 2 });
                }}
              >
                {/* label only when it fits with padding; otherwise legend + tooltip carry it */}
                {share >= 0.09 && <span className={cx("tnum text-[11px] font-semibold", LIGHT_FILLS.has(s.color) ? "text-zinc-950" : "text-white")}>{text}</span>}
              </div>
            );
          })}
        </div>
        {hover && (
          <Tooltip left={hover.x} top={0}>
            {hover.s.label}: {format(hover.s.value, hover.s.value / total)}
          </Tooltip>
        )}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
        {segments.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5 text-xs text-zinc-600">
            <span className="size-2.5 rounded-sm" style={{ background: s.color }} />
            {s.label}
            <span className="tnum text-zinc-400">{s.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- Column histogram (single series, one hue) ----------

export type Bin = { label: string; count: number };

export function Histogram({ bins, height = 150, markers = [] }: { bins: Bin[]; height?: number; markers?: { label: string; at: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...bins.map((b) => b.count));
  const ticks = Array.from(new Set([0, Math.ceil(max / 2), max]));
  const W = 560;
  const padL = 28;
  const padB = 22;
  const padT = 12;
  const plotW = W - padL;
  const slot = plotW / bins.length;
  const barW = Math.min(24, slot - 8);
  const y = (v: number) => padT + (height - padB - padT) * (1 - v / max);
  const bar = (x: number, top: number, w: number, base: number) => {
    const r = Math.min(4, w / 2, base - top);
    return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`;
  };
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full" role="img" aria-label={bins.map((b) => `${b.label}: ${b.count}`).join(", ")}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--color-axis)" : "var(--color-grid)"} strokeWidth={1} />
            <text x={padL - 6} y={y(t) + 3} textAnchor="end" className="tnum fill-zinc-400 text-[10px]">
              {t}
            </text>
          </g>
        ))}
        {markers.map((m) => {
          const x = padL + m.at * slot;
          return (
            <g key={m.label}>
              <line x1={x} x2={x} y1={4} y2={height - padB} stroke="var(--color-zinc-400)" strokeWidth={1} />
              <text x={x + 4} y={12} className="fill-zinc-500 text-[10px] font-medium">
                {m.label}
              </text>
            </g>
          );
        })}
        {bins.map((b, i) => {
          const x = padL + i * slot + (slot - barW) / 2;
          const base = height - padB;
          return (
            <g key={b.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              {/* hit target: the whole slot, larger than the mark */}
              <rect x={padL + i * slot} y={0} width={slot} height={base} fill="transparent" />
              {b.count > 0 && <path d={bar(x, y(b.count), barW, base)} fill="var(--color-chart-single)" opacity={hover === null || hover === i ? 1 : 0.55} />}
              <text x={padL + i * slot + slot / 2} y={height - 6} textAnchor="middle" className="tnum fill-zinc-500 text-[10px]">
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hover !== null && bins[hover] && (
        <Tooltip left={`${((padL + hover * slot + slot / 2) / W) * 100}%`} top={`${(y(bins[hover].count) / height) * 100}%`}>
          {bins[hover].label}: {bins[hover].count} turn{bins[hover].count === 1 ? "" : "s"}
        </Tooltip>
      )}
    </div>
  );
}

// ---------- Ranked horizontal bars (one hue, value at the tip) ----------

export function RankedBars({ rows, format }: { rows: { key: string; label: ReactNode; value: number }[]; format: (v: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  const [hover, setHover] = useState<string | null>(null);
  return (
    <ul className="flex flex-col gap-[6px]">
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[96px_1fr] items-center gap-3" onMouseEnter={() => setHover(r.key)} onMouseLeave={() => setHover(null)} title={`${typeof r.label === "string" ? r.label : ""} ${format(r.value)}`}>
          <span className="truncate text-xs text-zinc-600">{r.label}</span>
          <span className="flex items-center gap-2">
            <span
              className="h-3.5 rounded-r-[4px]"
              style={{ width: `${(r.value / max) * 82}%`, background: "var(--color-chart-single)", opacity: hover === null || hover === r.key ? 1 : 0.55 }}
            />
            <span className="tnum text-[11px] text-zinc-600">{format(r.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="w-full text-left text-xs">
      <thead>
        <tr className="border-b border-zinc-200 text-[11px] text-zinc-500">
          {head.map((h, i) => (
            <th key={h} className={cx("py-1.5 font-medium", i > 0 && "text-right")}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="tnum">
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-zinc-100">
            {r.map((c, j) => (
              <td key={j} className={cx("py-1.5", j > 0 && "text-right")}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
