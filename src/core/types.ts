export interface Size {
  w: number;
  h: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/**
 * The area of each captured frame to record.
 * - "px": source pixels from the frame's top-left corner. Used for shared tabs and windows,
 *   whose content stays put at the top-left when they're resized. Refitted if it no longer fits.
 * - "fraction": fractions (0–1) of the frame. Used for the "Web page" source, which re-measures
 *   the crop as the layout changes. Can fall outside 0–1 when the selection is partly off-screen.
 */
export interface CropRect extends Rect {
  unit: "px" | "fraction";
}

/**
 * - page: a URL loaded in the built-in frame (captures this tab, then crops)
 * - tab: any other tab, window or screen the user shares
 */
export type CaptureSource = "page" | "tab";

/**
 * - idle: nothing shared
 * - starting: share dialog open, or capture warming up
 * - previewing: "tab" source only; sharing, framing the shot
 * - countdown: 3, 2, 1
 * - recording, paused
 */
export type Phase = "idle" | "starting" | "previewing" | "countdown" | "recording" | "paused";

/** A take is running, so the frame can't change. */
export const isRolling = (phase: Phase) => phase === "recording" || phase === "paused";

/** A take is running or on its way, so nothing about it can be changed. */
export const isBusy = (phase: Phase) => isRolling(phase) || phase === "starting" || phase === "countdown";

export interface Preset {
  label: string;
  width: number;
  height: number;
}

export type Quality = "low" | "standard" | "high";
export type FrameRate = 30 | 60;

/** A finished recording, before it's given a name and a place in the list. */
export interface Recording {
  blob: Blob;
  ext: "mp4" | "webm";
  seconds: number;
  size: Size;
}

export interface Take extends Recording {
  id: string;
  /** File name without its extension. */
  name: string;
  url: string;
  saved: boolean;
}
