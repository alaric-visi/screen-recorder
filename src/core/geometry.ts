// Pure geometry and drawing. No DOM access, so the crop worker can import it too.

import type { CropRect, Preset, Rect, Size } from "./types";

/** Smallest selection edge, in the selection's own units. */
export const MIN_SIZE = 20;
const MAX_LONG_EDGE = 3840;
const MAX_SHORT_EDGE = 2160;

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Video encoders want even dimensions. */
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Keeps the box inside `bounds` and at least MIN_SIZE each way. With `ratio` (width ÷ height)
 * it also keeps that shape: the width wins, and the height follows it.
 */
export function normalizeSelection(sel: Rect, bounds: Size, ratio: number | null = null): Rect {
  let w = Math.min(Math.max(MIN_SIZE, sel.w), bounds.w);
  let h = Math.min(Math.max(MIN_SIZE, sel.h), bounds.h);
  if (ratio) {
    const minW = MIN_SIZE * Math.max(1, ratio); // keeps the height at least MIN_SIZE too
    const maxW = Math.floor(Math.min(bounds.w, bounds.h * ratio));
    w = Math.round(Math.min(Math.max(sel.w, minW), maxW));
    h = Math.min(Math.round(w / ratio), bounds.h);
  }
  return { x: clamp(sel.x, 0, bounds.w - w), y: clamp(sel.y, 0, bounds.h - h), w, h };
}

const NAMED_RATIOS: [string, number][] = [
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
  ["4:3", 4 / 3],
  ["3:4", 3 / 4],
  ["1:1", 1],
  ["3:2", 3 / 2],
  ["2:3", 2 / 3],
  ["21:9", 21 / 9],
];

/** "16:9" for familiar shapes, otherwise e.g. "1.68:1". */
export function ratioLabel(ratio: number) {
  const named = NAMED_RATIOS.find(([, r]) => Math.abs(ratio - r) / r < 0.01);
  return named ? named[0] : `${ratio.toFixed(2)}:1`;
}

/**
 * The largest box with the preset's shape that fits in `bounds` (never larger than the preset
 * itself), centred on the current selection.
 */
export function presetSelection(current: Rect, preset: Preset, bounds: Size): Rect {
  const ratio = preset.width / preset.height;
  let w = Math.min(preset.width, bounds.w);
  let h = Math.round(w / ratio);
  if (h > bounds.h) {
    h = Math.min(preset.height, bounds.h);
    w = Math.round(h * ratio);
  }
  const cur = normalizeSelection(current, bounds);
  return {
    x: clamp(Math.round(cur.x + cur.w / 2 - w / 2), 0, bounds.w - w),
    y: clamp(Math.round(cur.y + cur.h / 2 - h / 2), 0, bounds.h - h),
    w,
    h,
  };
}

/** A centred box covering 80% of the area: the starting point for a new page or share. */
export function defaultSelection(bounds: Size): Rect {
  return {
    x: Math.round(bounds.w * 0.1),
    y: Math.round(bounds.h * 0.1),
    w: Math.round(bounds.w * 0.8),
    h: Math.round(bounds.h * 0.8),
  };
}

export const scaleRect = (r: Rect, k: number): Rect => ({
  x: Math.round(r.x * k),
  y: Math.round(r.y * k),
  w: Math.round(r.w * k),
  h: Math.round(r.h * k),
});

export interface FitBox extends Rect {
  /** On-screen pixels per source pixel. */
  scale: number;
}

/** Fits a source of size `src` inside `stage`, centred, leaving `padding` on every side. */
export function fitBox(src: Size, stage: Size, padding: number): FitBox | null {
  const availW = stage.w - padding * 2;
  const availH = stage.h - padding * 2;
  if (src.w <= 0 || src.h <= 0 || availW <= 0 || availH <= 0) return null;
  const scale = Math.min(availW / src.w, availH / src.h);
  const w = src.w * scale;
  const h = src.h * scale;
  return { x: (stage.w - w) / 2, y: (stage.h - h) / 2, w, h, scale };
}

export function sameRect(a: CropRect, b: CropRect, epsilon = 1e-4) {
  return (
    a.unit === b.unit &&
    Math.abs(a.x - b.x) < epsilon &&
    Math.abs(a.y - b.y) < epsilon &&
    Math.abs(a.w - b.w) < epsilon &&
    Math.abs(a.h - b.h) < epsilon
  );
}

/** The crop in source pixels for a frameW × frameH frame. */
function cropToPixels(crop: CropRect, frameW: number, frameH: number): Rect {
  if (crop.unit === "px") return crop;
  return { x: crop.x * frameW, y: crop.y * frameH, w: crop.w * frameW, h: crop.h * frameH };
}

/**
 * Where a frame drawn on a shared tab or window lands once that source has changed size. It stays
 * put if it still fits; otherwise it moves and shrinks, keeping its shape, so no black is recorded.
 * This is common: Chrome's sharing bar makes a tab shorter when you switch to it.
 */
export const refitSelection = (sel: Rect, bounds: Size) =>
  sel.x + sel.w <= bounds.w && sel.y + sel.h <= bounds.h ? sel : normalizeSelection(sel, bounds, sel.w / sel.h);

/**
 * A preset gives an exact size. Otherwise record at the captured pixel size,
 * capped at 4K. The height comes from `aspect` (the selection's width ÷ height),
 * so a frame captured mid-scroll can't distort the shape of the whole recording.
 */
export function computeOutputSize(
  crop: CropRect,
  frameW: number,
  frameH: number,
  preset: Preset | null,
  aspect: number
): Size {
  if (preset) return { w: even(preset.width), h: even(preset.height) };
  const safeAspect = Math.max(0.01, aspect || 1);
  const w = Math.max(MIN_SIZE, cropToPixels(crop, frameW, frameH).w);
  const h = Math.max(MIN_SIZE, Math.round(w / safeAspect));
  const k = Math.min(1, MAX_LONG_EDGE / Math.max(w, h), MAX_SHORT_EDGE / Math.min(w, h));
  return { w: even(w * k), h: even(h * k) };
}

/** Both kinds of 2D context: main thread and worker. */
type Ctx2D = Pick<CanvasRenderingContext2D, "fillStyle" | "fillRect" | "drawImage">;

/**
 * Draws `crop` of a frameW × frameH source into a fixed out.w × out.h output.
 * Any part of a "fraction" crop outside the source stays black, so the picture never
 * shifts or squashes when a page's selection is partly off-screen.
 */
export function drawCropped(
  ctx: Ctx2D,
  source: CanvasImageSource,
  frameW: number,
  frameH: number,
  crop: CropRect,
  out: Size
) {
  const wanted = cropToPixels(crop, frameW, frameH);
  const { x: sx, y: sy, w: sw, h: sh } =
    crop.unit === "px" ? refitSelection(wanted, { w: frameW, h: frameH }) : wanted;
  // The part of the crop that's inside the frame.
  const x0 = Math.max(sx, 0);
  const y0 = Math.max(sy, 0);
  const x1 = Math.min(sx + sw, frameW);
  const y1 = Math.min(sy + sh, frameH);

  const covered = x0 === sx && y0 === sy && x1 === sx + sw && y1 === sy + sh;
  if (!covered || x1 <= x0 || y1 <= y0) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, out.w, out.h);
  }
  if (!(x1 > x0 && y1 > y0)) return;

  const kx = out.w / sw;
  const ky = out.h / sh;
  ctx.drawImage(
    source,
    x0,
    y0,
    x1 - x0,
    y1 - y0,
    (x0 - sx) * kx,
    (y0 - sy) * ky,
    (x1 - x0) * kx,
    (y1 - y0) * ky
  );
}
