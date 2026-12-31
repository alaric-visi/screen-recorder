import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { GripHorizontal, Lock } from "lucide-react";
import type { DragMode, SelectionOverlayProps, SelectionRect } from "./types";

type ActiveMode = Exclude<DragMode, null>;

const MIN_SIZE = 20;
/** Thickness of the invisible strip along each edge that resizes the box, centred on the border. */
const EDGE_HIT = 10;
/** Closer to the top than this, the move tab sits inside the box so it isn't cut off. */
const TAB_FLIP_Y = 28;

const CURSORS: Record<ActiveMode, string> = {
  move: "grabbing",
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};

const HANDLES: { pos: string; mode: ActiveMode; name: string }[] = [
  { pos: "-top-1.5 -left-1.5", mode: "nw", name: "top-left corner" },
  { pos: "-top-1.5 -right-1.5", mode: "ne", name: "top-right corner" },
  { pos: "-bottom-1.5 -left-1.5", mode: "sw", name: "bottom-left corner" },
  { pos: "-bottom-1.5 -right-1.5", mode: "se", name: "bottom-right corner" },
  { pos: "-top-1.5 left-1/2 -translate-x-1/2", mode: "n", name: "top edge" },
  { pos: "-bottom-1.5 left-1/2 -translate-x-1/2", mode: "s", name: "bottom edge" },
  { pos: "top-1/2 -left-1.5 -translate-y-1/2", mode: "w", name: "left edge" },
  { pos: "top-1/2 -right-1.5 -translate-y-1/2", mode: "e", name: "right edge" },
];

// Positions are relative to the inside of the 2px border, so -1 is the middle of the border line.
const HALF = EDGE_HIT / 2;
const EDGE_STRIPS: { mode: ActiveMode; style: CSSProperties }[] = [
  { mode: "n", style: { top: -1 - HALF, height: EDGE_HIT, left: 0, right: 0 } },
  { mode: "s", style: { bottom: -1 - HALF, height: EDGE_HIT, left: 0, right: 0 } },
  { mode: "w", style: { left: -1 - HALF, width: EDGE_HIT, top: 0, bottom: 0 } },
  { mode: "e", style: { right: -1 - HALF, width: EDGE_HIT, top: 0, bottom: 0 } },
];

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

/**
 * Resizing with the shape locked to `ratio` (width ÷ height).
 * - Edge handles: the dragged edge sets the size, and the box grows or shrinks
 *   evenly around its middle on the other axis (shifting if it would leave the area).
 * - Corners: the opposite corner stays put, and whichever direction moved more sets the size.
 */
function lockedResize(
  mode: Exclude<ActiveMode, "move">,
  s: SelectionRect,
  dx: number,
  dy: number,
  bw: number,
  bh: number,
  ratio: number
): SelectionRect {
  const right = mode.includes("e");
  const left = mode.includes("w");
  const down = mode.includes("s");
  const up = mode.includes("n");
  const widthFromX = right ? s.w + dx : left ? s.w - dx : s.w;
  const heightFromY = down ? s.h + dy : up ? s.h - dy : s.h;
  const xDrives =
    (right || left) && (!(down || up) || Math.abs(widthFromX - s.w) >= Math.abs(heightFromY * ratio - s.w));
  let w = xDrives ? widthFromX : heightFromY * ratio;

  // Room to grow, as a width: up to the far edge on an anchored axis, the whole area on a centred one.
  const roomX = right ? bw - s.x : left ? s.x + s.w : bw;
  const roomY = down ? bh - s.y : up ? s.y + s.h : bh;
  const maxW = Math.floor(Math.min(roomX, roomY * ratio));
  const minW = Math.max(MIN_SIZE, MIN_SIZE * ratio);
  w = Math.max(Math.min(w, maxW), Math.min(minW, maxW));
  const h = w / ratio;

  const x = right ? s.x : left ? s.x + s.w - w : clamp(s.x + s.w / 2 - w / 2, 0, bw - w);
  const y = down ? s.y : up ? s.y + s.h - h : clamp(s.y + s.h / 2 - h / 2, 0, bh - h);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/**
 * The selection after moving it, or dragging one of its edges or corners, by
 * (dx, dy), kept inside bw × bh. With `ratio`, resizing keeps that shape.
 */
function dragResult(
  mode: ActiveMode,
  s: SelectionRect,
  dx: number,
  dy: number,
  bw: number,
  bh: number,
  ratio: number | null
): SelectionRect {
  if (ratio && mode !== "move") return lockedResize(mode, s, dx, dy, bw, bh, ratio);
  let { x, y, w, h } = s;
  if (mode === "move") {
    x = clamp(s.x + dx, 0, bw - s.w);
    y = clamp(s.y + dy, 0, bh - s.h);
  } else {
    if (mode.includes("e")) w = clamp(s.w + dx, MIN_SIZE, bw - s.x);
    if (mode.includes("s")) h = clamp(s.h + dy, MIN_SIZE, bh - s.y);
    if (mode.includes("w")) {
      w = clamp(s.w - dx, MIN_SIZE, s.x + s.w);
      x = s.x + s.w - w;
    }
    if (mode.includes("n")) {
      h = clamp(s.h - dy, MIN_SIZE, s.y + s.h);
      y = s.y + s.h - h;
    }
  }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/**
 * A movable, resizable selection box.
 *
 * The inside lets clicks through to whatever is underneath, so you can use the
 * page while framing the shot. Move the box by dragging its tab (the size
 * label); resize it by dragging any edge or handle. With `lockRatio`, resizing
 * keeps the box's shape. From the keyboard, arrow keys on the tab move the box,
 * and arrow keys on a handle resize from that side; hold Shift for bigger steps.
 */
export default function SelectionOverlay({
  containerRef,
  selection,
  onSelectionChange,
  sizeLabel,
  interiorDrag = false,
  step = 1,
  lockRatio = null,
}: SelectionOverlayProps) {
  const [dragMode, setDragMode] = useState<DragMode>(null);
  const startRef = useRef({ mx: 0, my: 0, sel: selection });

  const onPointerDown = useCallback(
    (e: ReactPointerEvent, mode: ActiveMode) => {
      if (e.button !== 0) return; // primary button, touch or pen only
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      startRef.current = { mx: e.clientX, my: e.clientY, sel: { ...selection } };
      setDragMode(mode);
    },
    [selection]
  );

  useEffect(() => {
    if (!dragMode) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const onMove = (e: PointerEvent) => {
      e.preventDefault();
      const { mx, my, sel } = startRef.current;
      onSelectionChange(
        dragResult(dragMode, sel, e.clientX - mx, e.clientY - my, rect.width, rect.height, lockRatio)
      );
    };
    const onUp = () => setDragMode(null);

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragMode, containerRef, onSelectionChange, lockRatio]);

  /** Arrow keys: move (on the tab) or resize from one side (on a handle). Shift: 10× steps. */
  const onKeyDown = (e: ReactKeyboardEvent, mode: ActiveMode) => {
    const arrow = ARROWS[e.key];
    const container = containerRef.current;
    if (!arrow || !container || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const amount = step * (e.shiftKey ? 10 : 1);
    const rect = container.getBoundingClientRect();
    onSelectionChange(
      dragResult(mode, selection, arrow[0] * amount, arrow[1] * amount, rect.width, rect.height, lockRatio)
    );
  };

  const label = sizeLabel ?? `${selection.w} × ${selection.h}`;
  const tabInside = selection.y < TAB_FLIP_Y;
  const focusRing =
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1";

  return (
    <>
      {/* While dragging, cover the container so the iframe can't swallow pointer events. */}
      {dragMode && (
        <div className="absolute inset-0 z-[9]" style={{ cursor: CURSORS[dragMode] }} />
      )}
      <div
        className="absolute border-2 border-accent bg-accent/10 z-10"
        style={{
          left: selection.x,
          top: selection.y,
          width: Math.max(selection.w, MIN_SIZE),
          height: Math.max(selection.h, MIN_SIZE),
          // Click-through unless dragging from inside is wanted (e.g. over a static preview).
          pointerEvents: interiorDrag ? "auto" : "none",
          cursor: interiorDrag ? (dragMode === "move" ? "grabbing" : "grab") : undefined,
          touchAction: interiorDrag ? "none" : undefined,
        }}
        onPointerDown={interiorDrag ? (e) => onPointerDown(e, "move") : undefined}
      >
        {/* Invisible strips along each edge: drag anywhere on an edge to resize. */}
        {EDGE_STRIPS.map(({ mode, style }) => (
          <div
            key={mode}
            aria-hidden
            className="absolute z-[15]"
            style={{ ...style, cursor: CURSORS[mode], pointerEvents: "auto", touchAction: "none" }}
            onPointerDown={(e) => onPointerDown(e, mode)}
          />
        ))}

        {/* Move tab, which also shows the size. */}
        <button
          type="button"
          aria-label={`Move selection (${label}). Arrow keys move it; hold Shift for bigger steps.`}
          title="Drag to move. Arrow keys work too; hold Shift for bigger steps."
          className={`absolute z-30 flex items-center gap-1 px-1 font-mono text-xs leading-5 text-accent bg-background/80 rounded-sm select-none whitespace-nowrap ${
            tabInside ? "top-1 left-1" : "-top-6 left-0"
          } ${focusRing}`}
          style={{
            cursor: dragMode === "move" ? "grabbing" : "grab",
            pointerEvents: "auto",
            touchAction: "none",
          }}
          onPointerDown={(e) => onPointerDown(e, "move")}
          onKeyDown={(e) => onKeyDown(e, "move")}
        >
          <GripHorizontal aria-hidden className="w-3 h-3 shrink-0" />
          {label}
          {lockRatio ? <Lock aria-hidden className="w-3 h-3 shrink-0" /> : null}
        </button>

        {HANDLES.map(({ pos, mode, name }) => (
          <button
            key={mode}
            type="button"
            aria-label={`Resize from the ${name}. Arrow keys resize; hold Shift for bigger steps.`}
            className={`absolute ${pos} z-20 w-3 h-3 p-0 bg-accent border border-background rounded-sm ${focusRing}`}
            style={{ cursor: CURSORS[mode], pointerEvents: "auto", touchAction: "none" }}
            onPointerDown={(e) => onPointerDown(e, mode)}
            onKeyDown={(e) => onKeyDown(e, mode)}
          />
        ))}
      </div>
    </>
  );
}
