// Pure geometry and drawing helpers. No DOM access at module level, so this
// file is safe to import from the crop worker as well as the main thread.

import type { CropRect, Preset, SelectionRect, Size } from "./types";

/** Smallest selection edge, in the selection's own units. */
export const MIN_SIZE = 20;
const MAX_LONG_EDGE = 3840;
const MAX_SHORT_EDGE = 2160;

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Video encoders want even dimensions. */
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Replaces empty or out-of-range values and keeps the box inside maxW × maxH.
 * With `ratio` (width ÷ height), the box also keeps that shape: the width wins,
 * and the height follows it.
 */
export function normalizeSelection(
  sel: SelectionRect,
  maxW: number,
  maxH: number,
  ratio?: number | null
): SelectionRect {
  let w: number;
  let h: number;
  if (ratio) {
    const wanted = Number.isNaN(sel.w) ? (Number.isNaN(sel.h) ? MIN_SIZE : sel.h * ratio) : sel.w;
    const minW = Math.max(MIN_SIZE, MIN_SIZE * ratio); // keeps the height at least MIN_SIZE too
    const maxWForShape = Math.floor(Math.min(maxW, maxH * ratio));
    w = Math.round(Math.min(Math.max(wanted, minW), maxWForShape));
    h = Math.min(Math.round(w / ratio), maxH);
  } else {
    w = Math.min(Number.isNaN(sel.w) ? MIN_SIZE : Math.max(MIN_SIZE, sel.w), maxW);
    h = Math.min(Number.isNaN(sel.h) ? MIN_SIZE : Math.max(MIN_SIZE, sel.h), maxH);
  }
  const x = clamp(Number.isNaN(sel.x) ? 0 : sel.x, 0, maxW - w);
  const y = clamp(Number.isNaN(sel.y) ? 0 : sel.y, 0, maxH - h);
  return { x, y, w, h };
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
 * The largest box with the preset's aspect ratio that fits in maxW × maxH
 * (never larger than the preset itself), centred on the current selection.
 */
export function presetSelection(
  current: SelectionRect,
  preset: Preset,
  maxW: number,
  maxH: number
): SelectionRect {
  const ratio = preset.width / preset.height;
  let w = Math.min(preset.width, maxW);
  let h = Math.round(w / ratio);
  if (h > maxH) {
    h = Math.min(preset.height, maxH);
    w = Math.round(h * ratio);
  }
  const cur = normalizeSelection(current, maxW, maxH);
  return {
    x: clamp(Math.round(cur.x + cur.w / 2 - w / 2), 0, maxW - w),
    y: clamp(Math.round(cur.y + cur.h / 2 - h / 2), 0, maxH - h),
    w,
    h,
  };
}

/** A centred box covering 80% of the source, used when a new tab or window is shared. */
export function defaultSelection(size: Size): SelectionRect {
  return {
    x: Math.round(size.w * 0.1),
    y: Math.round(size.h * 0.1),
    w: Math.round(size.w * 0.8),
    h: Math.round(size.h * 0.8),
  };
}

export interface FitBox {
  left: number;
  top: number;
  w: number;
  h: number;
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
  return { left: (stage.w - w) / 2, top: (stage.h - h) / 2, w, h, scale };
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
export function cropToPixels(crop: CropRect, frameW: number, frameH: number): SelectionRect {
  if (crop.unit === "px") return { x: crop.x, y: crop.y, w: crop.w, h: crop.h };
  return { x: crop.x * frameW, y: crop.y * frameH, w: crop.w * frameW, h: crop.h * frameH };
}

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

/** The parts of a 2D context we use, shared by CanvasRenderingContext2D and OffscreenCanvasRenderingContext2D. */
export interface Ctx2D {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
  drawImage(
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): void;
}

/**
 * Draws `crop` of a frameW × frameH source into a fixed out.w × out.h output.
 * Any part of the crop outside the source stays black, so the picture never
 * shifts or squashes when the selection is partly off-screen.
 */
export function drawCropped(
  ctx: Ctx2D,
  source: CanvasImageSource,
  frameW: number,
  frameH: number,
  crop: CropRect,
  out: Size
) {
  const { x: sx, y: sy, w: sw, h: sh } = cropToPixels(crop, frameW, frameH);
  if (!(sw > 0 && sh > 0 && frameW > 0 && frameH > 0)) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, out.w, out.h);
    return;
  }
  const x0 = Math.max(sx, 0);
  const y0 = Math.max(sy, 0);
  const x1 = Math.min(sx + sw, frameW);
  const y1 = Math.min(sy + sh, frameH);
  if (x1 <= x0 || y1 <= y0) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, out.w, out.h);
    return;
  }

  // Only fill background black when the crop extends beyond the source frame boundaries
  if (x0 > sx || y0 > sy || x1 < sx + sw || y1 < sy + sh) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, out.w, out.h);
  }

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
