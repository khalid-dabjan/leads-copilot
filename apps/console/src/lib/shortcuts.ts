import { useEffect } from "react";

export type Shortcuts = Partial<Record<"a" | "e" | "r" | "j" | "k" | "Escape", () => void>>;

/**
 * Workspace shortcuts: A approve, E edit, R reject, J/K next/previous conversation, Esc cancel edit.
 * Letters are ignored while typing in a field; Esc always works. Modifier keys pass through.
 */
export function useShortcuts(map: Shortcuts): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (e.key === "Escape") {
        map.Escape?.();
        return;
      }
      if (typing) return;
      const fn = map[e.key.toLowerCase() as "a" | "e" | "r" | "j" | "k"];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [map]);
}
