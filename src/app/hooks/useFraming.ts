import { useCallback, useEffect, useMemo, useState } from "react";
import { defaultSelection, normalizeSelection, presetSelection } from "../../core/geometry";
import type { Preset, Rect, Size } from "../../core/types";

interface Frame {
  selection: Rect;
  /** Width ÷ height the selection is locked to, or null for free resizing. */
  ratio: number | null;
  /** Record at exactly this size, or at the captured size when null. Always comes with a lock. */
  preset: Preset | null;
}

const EMPTY: Frame = { selection: { x: 0, y: 0, w: 0, h: 0 }, ratio: null, preset: null };

/**
 * The area to record and the shape it's held to, always inside `bounds`. `frozen` keeps it as it
 * is during a take, so the outline matches what's being recorded.
 */
export function useFraming(bounds: Size, frozen: boolean) {
  const [frame, setFrame] = useState(EMPTY);
  const { w, h } = bounds;

  useEffect(() => {
    if (frozen || w <= 0 || h <= 0) return;
    setFrame((f) => ({
      ...f,
      selection:
        f.selection.w > 0 ? normalizeSelection(f.selection, { w, h }, f.ratio) : defaultSelection({ w, h }),
    }));
  }, [w, h, frozen]);

  const select = useCallback(
    (selection: Rect) => setFrame((f) => ({ ...f, selection: normalizeSelection(selection, { w, h }, f.ratio) })),
    [w, h]
  );

  const actions = useMemo(
    () => ({
      select,
      /** One typed value. With the shape locked, a width sets the height to match, and vice versa. */
      setField(key: keyof Rect, value: number) {
        setFrame((f) => {
          const next = { ...f.selection, [key]: value };
          if (f.ratio && key === "h") next.w = value * f.ratio;
          return { ...f, selection: normalizeSelection(next, { w, h }, f.ratio) };
        });
      },
      choosePreset(preset: Preset | null) {
        setFrame((f) =>
          preset
            ? {
                selection: presetSelection(f.selection, preset, { w, h }),
                ratio: preset.width / preset.height,
                preset,
              }
            : { ...f, preset: null }
        );
      },
      /** A preset needs a locked shape, so unlocking goes back to the captured size. */
      toggleLock() {
        setFrame((f) =>
          f.ratio ? { ...f, ratio: null, preset: null } : { ...f, ratio: f.selection.w / f.selection.h }
        );
      },
      reset(size: Size) {
        setFrame({ ...EMPTY, selection: defaultSelection(size) });
      },
    }),
    [select, w, h]
  );

  return { ...frame, bounds, ...actions };
}

export type Framing = ReturnType<typeof useFraming>;
