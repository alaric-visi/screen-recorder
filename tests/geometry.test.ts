import { describe, expect, it, vi } from "vitest";
import { dragResult } from "../src/core/drag";
import {
  computeOutputSize,
  drawCropped,
  fitBox,
  normalizeSelection,
  presetSelection,
  ratioLabel,
} from "../src/core/geometry";
import type { CropRect } from "../src/core/types";

const bounds = { w: 1000, h: 600 };
const box = { x: 100, y: 100, w: 320, h: 180 };

describe("normalizeSelection", () => {
  it("pulls a box back inside the area", () => {
    expect(normalizeSelection({ x: 900, y: -5, w: 300, h: 5 }, bounds)).toEqual({ x: 700, y: 0, w: 300, h: 20 });
  });

  it("keeps the locked shape when the area is too small", () => {
    const sel = normalizeSelection({ x: 0, y: 0, w: 1000, h: 562 }, { w: 1000, h: 450 }, 16 / 9);
    expect(sel).toEqual({ x: 0, y: 0, w: 800, h: 450 });
  });
});

describe("dragResult", () => {
  it("moves without leaving the area", () => {
    expect(dragResult("move", box, 5000, -5000, bounds, null)).toEqual({ ...box, x: 680, y: 0 });
  });

  it("resizes from the top left without moving the opposite corner", () => {
    expect(dragResult("nw", box, 5000, 5000, bounds, null)).toEqual({ x: 400, y: 260, w: 20, h: 20 });
  });

  it.each(["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const)("keeps a locked shape inside from %s", (mode) => {
    for (const [dx, dy] of [[700, 700], [-700, -700], [35, -10]]) {
      const r = dragResult(mode, box, dx, dy, bounds, 16 / 9);
      expect(Math.abs(r.w - (r.h * 16) / 9)).toBeLessThan(2);
      expect(Math.min(r.x, r.y)).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(bounds.w);
      expect(r.y + r.h).toBeLessThanOrEqual(bounds.h);
    }
  });
});

describe("presets and output", () => {
  it("frames the largest area of a preset's shape", () => {
    const sel = presetSelection(box, { label: "", width: 1080, height: 1920 }, bounds);
    expect([sel.w, sel.h]).toEqual([338, 600]);
  });

  const crop: CropRect = { unit: "fraction", x: 0, y: 0, w: 1, h: 1 };

  it("uses a preset's exact size", () => {
    expect(computeOutputSize(crop, 640, 360, { label: "", width: 1920, height: 1080 }, 1)).toEqual({ w: 1920, h: 1080 });
  });

  it("caps at 4K and rounds to even numbers", () => {
    expect(computeOutputSize(crop, 5120, 2880, null, 16 / 9)).toEqual({ w: 3840, h: 2160 });
    expect(computeOutputSize(crop, 301, 201, null, 301 / 201)).toEqual({ w: 302, h: 202 });
  });

  it("names familiar shapes", () => {
    expect(ratioLabel(1920 / 1080)).toBe("16:9");
    expect(ratioLabel(1.68)).toBe("1.68:1");
  });

  it("centres a source in the stage", () => {
    expect(fitBox({ w: 200, h: 100 }, { w: 400, h: 400 }, 0)).toEqual({ x: 0, y: 100, w: 400, h: 200, scale: 2 });
    expect(fitBox({ w: 0, h: 0 }, { w: 400, h: 400 }, 0)).toBeNull();
  });
});

describe("drawCropped", () => {
  const draw = (crop: CropRect) => {
    const ctx = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
    const source = {} as CanvasImageSource;
    drawCropped(ctx, source, 100, 100, crop, { w: 100, h: 100 });
    return { filled: ctx.fillRect.mock.calls.length > 0, drawn: ctx.drawImage.mock.calls[0]?.slice(1) };
  };

  it("draws a crop inside the frame without clearing first", () => {
    expect(draw({ unit: "px", x: 10, y: 20, w: 50, h: 50 })).toEqual({
      filled: false,
      drawn: [10, 20, 50, 50, 0, 0, 100, 100],
    });
  });

  it("leaves the part outside the frame black, without stretching the rest", () => {
    expect(draw({ unit: "fraction", x: 0.5, y: 0, w: 1, h: 1 })).toEqual({
      filled: true,
      drawn: [50, 0, 50, 100, 0, 0, 50, 100],
    });
  });

  it("refits a shared tab's crop when the tab gets smaller, keeping its shape", () => {
    // 60 × 120 at (70, 0) in a tab that's now 100 × 100
    expect(draw({ unit: "px", x: 70, y: 0, w: 60, h: 120 })).toEqual({
      filled: false,
      drawn: [50, 0, 50, 100, 0, 0, 100, 100],
    });
  });

  it("is all black when nothing overlaps", () => {
    expect(draw({ unit: "fraction", x: 2, y: 0, w: 0.5, h: 0.5 })).toEqual({ filled: true, drawn: undefined });
    expect(draw({ unit: "fraction", x: 0, y: 0, w: 0, h: 0 })).toEqual({ filled: true, drawn: undefined });
  });
});
