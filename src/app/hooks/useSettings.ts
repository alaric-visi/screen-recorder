import { useCallback, useState } from "react";
import type { FrameRate, Quality } from "../../core/types";

export interface Settings {
  /** Seconds to count down before recording. */
  countdown: 0 | 3 | 5;
  frameRate: FrameRate;
  quality: Quality;
  /** Open always-on-top controls while recording another tab or window. */
  floatingControls: boolean;
}

/** Allowed values, defaults first. Anything else in storage is ignored. */
const ALLOWED: { [K in keyof Settings]: readonly Settings[K][] } = {
  countdown: [3, 0, 5],
  frameRate: [30, 60],
  quality: ["standard", "low", "high"],
  floatingControls: [true, false],
};
const KEY = "screencap-settings";

function load(): Settings {
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    // Blocked or damaged storage: use the defaults.
  }
  const pick = <K extends keyof Settings>(key: K): Settings[K] =>
    ALLOWED[key].find((value) => value === stored[key]) ?? ALLOWED[key][0];
  return {
    countdown: pick("countdown"),
    frameRate: pick("frameRate"),
    quality: pick("quality"),
    floatingControls: pick("floatingControls"),
  };
}

export function useSettings() {
  const [settings, setSettings] = useState(load);
  const change = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Not remembered, but still applied.
      }
      return next;
    });
  }, []);
  return [settings, change] as const;
}
