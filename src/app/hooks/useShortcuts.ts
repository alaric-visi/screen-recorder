import { useEffect, useRef } from "react";

/** Single-key shortcuts, ignored while typing, with a modifier held, or while a dialog is open. */
export function useShortcuts(shortcuts: Record<string, () => void>) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as Element | null;
      if (target?.closest?.("input, select, textarea") || document.querySelector("dialog[open]")) return;
      latest.current[e.key.toLowerCase()]?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
