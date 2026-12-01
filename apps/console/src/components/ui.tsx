import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Alert, Check, Clock, Hand, Minus } from "./icons.js";

export function cx(...xs: (string | false | null | undefined)[]): string {
  return xs.filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost"; size?: "sm" | "md" };

export function Button({ variant = "secondary", size = "md", className, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        size === "md" ? "h-8 px-3 text-[13px]" : "h-7 px-2.5 text-xs",
        variant === "primary" && "bg-teal-700 text-white hover:bg-teal-800",
        variant === "secondary" && "border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50",
        variant === "ghost" && "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900",
        className,
      )}
    />
  );
}

/** Neutral label pill: action names, languages, counts. */
export function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex h-5 items-center gap-1 rounded-full border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700", className)}>{children}</span>;
}

export type Tone = "good" | "warning" | "critical" | "neutral" | "accent";

/** Status: always an icon and a label, never colour alone. */
export function Status({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  const Icon = tone === "good" ? Check : tone === "warning" ? Hand : tone === "critical" ? Alert : tone === "accent" ? Clock : Minus;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 text-xs font-medium",
        tone === "good" && "text-good-ink",
        tone === "warning" && "text-warning-ink",
        tone === "critical" && "text-critical",
        tone === "neutral" && "text-zinc-500",
        tone === "accent" && "text-teal-800",
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" />
      {children}
    </span>
  );
}

/** Small status dot for dense lists; the row's text carries the meaning. */
export function Dot({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden
      className={cx(
        "inline-block size-2 shrink-0 rounded-full",
        tone === "good" && "bg-good",
        tone === "warning" && "bg-warning",
        tone === "critical" && "bg-critical",
        tone === "neutral" && "bg-zinc-300",
        tone === "accent" && "bg-teal-600",
      )}
    />
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-zinc-200 bg-white px-1 font-sans text-[10px] font-medium text-zinc-600 shadow-[0_1px_0_0_rgb(228_228_231)]">{children}</kbd>;
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("text-[11px] font-medium uppercase tracking-wide text-zinc-500", className)}>{children}</div>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; badge?: ReactNode }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="flex gap-4 border-b border-zinc-200 px-4">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            "-mb-px flex h-10 items-center gap-1.5 border-b-2 text-[13px] font-medium transition-colors",
            value === t.id ? "border-teal-700 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800",
          )}
        >
          {t.label}
          {t.badge}
        </button>
      ))}
    </div>
  );
}

/** Initials in a neutral circle; "#" when we only know the phone number. */
export function Avatar({ name, size = "md" }: { name: string | null; size?: "sm" | "md" }) {
  const initials = (name ?? "#")
    .split(/\s+/)
    .map((w) => [...w][0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span className={cx("inline-flex shrink-0 items-center justify-center rounded-full bg-zinc-100 font-medium text-zinc-600", size === "md" ? "size-8 text-xs" : "size-6 text-[10px]")}>{initials}</span>
  );
}
