// Moving and resizing the selection box: pure, so mouse and keyboard share it and it can be tested.

import { MIN_SIZE, clamp } from "./geometry";
import type { Rect, Size } from "./types";

/** Compass points name the edge or corner being dragged. */
export type DragMode = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

/**
 * Resizing with the shape locked to `ratio` (width ÷ height).
 * - Edge handles: the dragged edge sets the size, and the box grows or shrinks
 *   evenly around its middle on the other axis (shifting if it would leave the area).
 * - Corners: the opposite corner stays put, and whichever direction moved more sets the size.
 */
function lockedResize(
  mode: Exclude<DragMode, "move">,
  s: Rect,
  dx: number,
  dy: number,
  { w: bw, h: bh }: Size,
  ratio: number
): Rect {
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
 * (dx, dy), kept inside `bounds`. With `ratio`, resizing keeps that shape.
 */
export function dragResult(
  mode: DragMode,
  s: Rect,
  dx: number,
  dy: number,
  bounds: Size,
  ratio: number | null
): Rect {
  if (ratio && mode !== "move") return lockedResize(mode, s, dx, dy, bounds, ratio);
  let { x, y, w, h } = s;
  if (mode === "move") {
    x = clamp(s.x + dx, 0, bounds.w - s.w);
    y = clamp(s.y + dy, 0, bounds.h - s.h);
  } else {
    if (mode.includes("e")) w = clamp(s.w + dx, MIN_SIZE, bounds.w - s.x);
    if (mode.includes("s")) h = clamp(s.h + dy, MIN_SIZE, bounds.h - s.y);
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
