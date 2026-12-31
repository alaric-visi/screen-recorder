import { useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { dragResult } from "../../core/drag";
import type { DragMode } from "../../core/drag";
import type { Rect, Size } from "../../core/types";
import { Icon } from "./Icon";

/** Closer to the top than this, the move tab sits inside the box so it isn't cut off. */
const TAB_FLIP_Y = 34;

const HANDLES: { mode: DragMode; name: string }[] = [
  { mode: "nw", name: "top-left corner" },
  { mode: "n", name: "top edge" },
  { mode: "ne", name: "top-right corner" },
  { mode: "e", name: "right edge" },
  { mode: "se", name: "bottom-right corner" },
  { mode: "s", name: "bottom edge" },
  { mode: "sw", name: "bottom-left corner" },
  { mode: "w", name: "left edge" },
];
const EDGES: DragMode[] = ["n", "e", "s", "w"];

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export const placeAt = (r: Rect): CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h });

interface SelectionOverlayProps {
  /** The box and the area it lives in, both in on-screen pixels. */
  selection: Rect;
  bounds: Size;
  onSelectionChange: (selection: Rect) => void;
  /** Shown on the move tab, e.g. "1280 × 720". */
  label: string;
  /** Keep this shape (width ÷ height) while resizing. */
  ratio: number | null;
  /** Drag from anywhere inside the box. Leave off to let clicks through to the page underneath. */
  interiorDrag?: boolean;
  /** Arrow-key step in on-screen pixels. Shift multiplies it by 10. */
  step?: number;
}

export function SelectionOverlay(props: SelectionOverlayProps) {
  const { selection, bounds, onSelectionChange, label, ratio, interiorDrag = false, step = 1 } = props;
  const [mode, setMode] = useState<DragMode | null>(null);
  const start = useRef({ x: 0, y: 0, selection });

  const grab = (next: DragMode) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, y: e.clientY, selection };
    setMode(next);
  };
  // Moves and releases bubble up here from whichever part was grabbed.
  const onPointerMove = (e: PointerEvent) => {
    if (!mode) return;
    const { x, y, selection: from } = start.current;
    onSelectionChange(dragResult(mode, from, e.clientX - x, e.clientY - y, bounds, ratio));
  };
  const release = () => setMode(null);

  const nudge = (target: DragMode) => (e: KeyboardEvent) => {
    const arrow = ARROWS[e.key];
    if (!arrow || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const amount = step * (e.shiftKey ? 10 : 1);
    onSelectionChange(dragResult(target, selection, arrow[0] * amount, arrow[1] * amount, bounds, ratio));
  };

  return (
    <>
      <div className="selection-shade" aria-hidden="true">
        <div style={placeAt(selection)} />
      </div>
      {/* While dragging, covers the page so its iframe can't swallow the pointer. */}
      {mode && <div className="selection-shield" data-mode={mode} />}
      <div
        className="selection"
        data-interior={interiorDrag || undefined}
        data-dragging={mode ?? undefined}
        style={placeAt(selection)}
        onPointerDown={interiorDrag ? grab("move") : undefined}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
      >
        {EDGES.map((edge) => (
          <div key={edge} aria-hidden="true" className="selection-edge" data-mode={edge} onPointerDown={grab(edge)} />
        ))}
        <button
          type="button"
          className="selection-tab"
          data-inside={selection.y < TAB_FLIP_Y || undefined}
          aria-label={`Move the frame (${label}). Arrow keys move it; hold Shift for bigger steps.`}
          title="Drag to move, or use the arrow keys"
          onPointerDown={grab("move")}
          onKeyDown={nudge("move")}
        >
          <Icon name="grip" size={14} />
          {label}
          {ratio && <Icon name="lock" size={12} />}
        </button>
        {HANDLES.map(({ mode: handle, name }) => (
          <button
            key={handle}
            type="button"
            className="selection-handle"
            data-mode={handle}
            aria-label={`Resize from the ${name}. Arrow keys resize; hold Shift for bigger steps.`}
            onPointerDown={grab(handle)}
            onKeyDown={nudge(handle)}
          />
        ))}
      </div>
    </>
  );
}
