// The "Web page" source: limiting the capture to the framed page, and keeping the crop lined up with it.

import { fail } from "../core/errors";
import type { CropRect, Rect } from "../core/types";
import { waitForVideoFrames } from "./share";

/** How frames are cropped, best first: only the framed page, or the whole tab. */
export type CaptureMode = "element" | "viewport";

const FIRST_FRAME_TIMEOUT_MS = 1500;

// Element Capture (desktop Chrome 132+).
type RestrictableTrack = MediaStreamTrack & { restrictTo?: (target: unknown) => Promise<void> };
const { RestrictionTarget } = globalThis as {
  RestrictionTarget?: { fromElement?: (element: Element) => Promise<unknown> };
};

/** Resolves false if Element Capture is missing, the user shared another tab, or the element isn't eligible. */
async function restrictToElement(track: RestrictableTrack, element: Element) {
  if (!RestrictionTarget?.fromElement || !track.restrictTo) return false;
  try {
    await track.restrictTo(await RestrictionTarget.fromElement(element));
    return true;
  } catch {
    return false;
  }
}

/** Plays the capture in `video`, limited to `wrap` where the browser can do that. */
export async function startPageCapture(
  stream: MediaStream,
  track: RestrictableTrack,
  wrap: HTMLElement,
  video: HTMLVideoElement
): Promise<CaptureMode> {
  // Restrict before attaching the video, so no unrestricted frame is ever drawn.
  const restricted = await restrictToElement(track, wrap);
  video.srcObject = stream;
  video.play().catch(() => {});
  if (await waitForVideoFrames(video, FIRST_FRAME_TIMEOUT_MS)) return restricted ? "element" : "viewport";

  // Chrome can accept a restriction, then send no frames. Fall back to the whole tab.
  if (restricted) {
    await track.restrictTo?.(null).catch(() => {});
    if (await waitForVideoFrames(video, FIRST_FRAME_TIMEOUT_MS)) return "viewport";
  }
  fail("The capture didn't start. Record again and keep this tab in front while it starts.");
}

/**
 * The selection as fractions of the captured frame, or null while nothing is on screen.
 *
 * Whole-tab frames contain the browser window. Element Capture frames contain only the part of
 * the wrapper inside the window (measured: 366px on screen of a 713px-tall wrapper gives a frame
 * 366px tall, scaled up), so the selection is mapped onto that part, not the whole wrapper.
 */
export function readPageCrop(mode: CaptureMode, wrap: HTMLElement, sel: Rect): CropRect | null {
  const r = wrap.getBoundingClientRect();
  const element = mode === "element";
  const left = element ? Math.max(r.left, 0) : 0;
  const top = element ? Math.max(r.top, 0) : 0;
  const w = (element ? Math.min(r.right, window.innerWidth) : window.innerWidth) - left;
  const h = (element ? Math.min(r.bottom, window.innerHeight) : window.innerHeight) - top;
  if (!(w > 0 && h > 0)) return null;
  return {
    unit: "fraction",
    x: (r.left + sel.x - left) / w,
    y: (r.top + sel.y - top) / h,
    w: sel.w / w,
    h: sel.h / h,
  };
}

/**
 * Keeps the crop in step with the layout during a take. It only moves when the layout does (a
 * resize, a scroll, the browser's sharing bar), so this listens for those and re-checks a few
 * times a second as a safety net. Returns a stop function.
 */
export function trackCrop(read: () => CropRect | null, apply: (crop: CropRect) => void): () => void {
  const update = () => {
    const crop = read();
    if (crop) apply(crop);
  };
  const listening = new AbortController();
  window.addEventListener("resize", update, { signal: listening.signal });
  window.addEventListener("scroll", update, { capture: true, signal: listening.signal });
  const timer = setInterval(update, 200);
  return () => {
    listening.abort();
    clearInterval(timer);
  };
}
