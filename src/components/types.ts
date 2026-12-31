import type { RefObject } from "react";

export interface SelectionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The area of each captured frame to record.
 * - "px": source pixels, anchored to the frame's top-left corner. Used for shared
 *   tabs and windows, whose content stays put at the top-left if they're resized.
 * - "fraction": fractions (0–1) of the frame's width and height. Used for the
 *   "Web page" source, which re-measures the crop every frame. Values can fall
 *   outside 0–1 when the selection is partly off-screen.
 */
export interface CropRect {
  unit: "px" | "fraction";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  w: number;
  h: number;
}

/**
 * What the user is recording.
 * - "page": a URL loaded in the built-in iframe (captures this tab, then crops).
 * - "tab": any other tab, window or screen the user shares.
 */
export type CaptureSource = "page" | "tab";

/**
 * - idle: nothing shared
 * - starting: share dialog open, or capture/pipeline warming up
 * - previewing: "tab" source only — sharing, framing the shot
 * - recording
 */
export type RecState = "idle" | "starting" | "previewing" | "recording";

/**
 * How "page" frames are cropped.
 * - "element": Element Capture (desktop Chrome 132+). Frames contain only the
 *   iframe wrapper, so overlays and the rest of the page are never captured.
 * - "viewport": fallback. The selection is mapped onto a capture of the whole tab.
 */
export type CaptureMode = "element" | "viewport";

/**
 * Where frames are cropped.
 * - "worker": off the main thread, so recording continues while this tab is in the background.
 * - "canvas": a requestAnimationFrame loop on the main thread, which pauses in background tabs.
 */
export type PipelineKind = "worker" | "canvas";

export type DragMode =
  | "move"
  | "nw"
  | "ne"
  | "sw"
  | "se"
  | "n"
  | "s"
  | "e"
  | "w"
  | null;

export interface Preset {
  label: string;
  width: number;
  height: number;
}

export interface SelectionOverlayProps {
  containerRef: RefObject<HTMLDivElement | null>;
  selection: SelectionRect;
  onSelectionChange: (sel: SelectionRect) => void;
  /** Overrides the "w × h" size label, e.g. to show source pixels instead of on-screen pixels. */
  sizeLabel?: string;
  /**
   * Lets the box be moved by dragging anywhere inside it. Off by default, so
   * clicks inside the box reach the page underneath; turn it on over content
   * that can't be clicked, such as a video preview.
   */
  interiorDrag?: boolean;
  /** Arrow-key step in on-screen pixels (Shift multiplies it by 10). Defaults to 1. */
  step?: number;
  /** Keeps the box this shape (width ÷ height) while resizing. Null or omitted: free resizing. */
  lockRatio?: number | null;
}

export interface RecorderSettings {
  mimeType: string;
  audioBitsPerSecond: number;
  videoBitsPerSecond: number;
  frameRate: number;
}

export type NoticeTone = "info" | "warning" | "error";

export interface Notice {
  /** Stable id: showing a notice with an existing id replaces it. */
  id: string;
  tone: NoticeTone;
  text: string;
}

export interface RecordingResult {
  url: string;
  fileName: string;
  ext: "mp4" | "webm";
  mimeType: string;
  size: number;
}

/**
 * The parts of WebCodecs' VideoFrame the crop worker uses. Declared here
 * rather than using VideoFrame directly, because some older TypeScript DOM libs
 * (TypeScript 5.0, for example) don't include WebCodecs types.
 */
export interface CapturedFrame {
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly timestamp: number | null;
  close(): void;
}

/** Messages sent to cropWorker.ts. */
export type CropWorkerInbound =
  | {
      // Chrome/Edge: the main thread owns the processor and generator and hands over their streams.
      type: "start-streams";
      readable: ReadableStream<CapturedFrame>;
      writable: WritableStream<CapturedFrame>;
      output: Size;
      crop: CropRect;
    }
  | {
      // Standard API (worker-only MediaStreamTrackProcessor + VideoTrackGenerator): the track itself is handed over.
      type: "start-track";
      track: MediaStreamTrack;
      output: Size;
      crop: CropRect;
    }
  | { type: "crop"; crop: CropRect };

/** Messages sent back from cropWorker.ts. */
export type CropWorkerOutbound =
  | { type: "ready"; canDraw: boolean; standardApis: boolean }
  | { type: "track"; track: MediaStreamTrack }
  | { type: "error"; message: string };
