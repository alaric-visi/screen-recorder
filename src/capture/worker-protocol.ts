// Messages between pipeline.ts and crop-worker.ts.

import type { CropRect, Size } from "../core/types";

/** The parts of WebCodecs' VideoFrame the crop worker uses. */
export interface CapturedFrame {
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly timestamp: number | null;
  close(): void;
}

export type CropWorkerInbound =
  | {
      // Chrome and Edge: the main thread owns the processor and generator and hands over their streams.
      type: "start-streams";
      readable: ReadableStream<CapturedFrame>;
      writable: WritableStream<CapturedFrame>;
      output: Size;
      crop: CropRect;
    }
  | {
      // Standard API (worker-only MediaStreamTrackProcessor and VideoTrackGenerator): the track itself moves.
      type: "start-track";
      track: MediaStreamTrack;
      output: Size;
      crop: CropRect;
    }
  | { type: "crop"; crop: CropRect };

export type CropWorkerOutbound =
  | { type: "ready"; canDraw: boolean; standardApis: boolean }
  | { type: "track"; track: MediaStreamTrack }
  | { type: "error"; message: string };
