// Crops captured video frames off the main thread, so recording keeps going
// when the recorder's tab is in the background (requestAnimationFrame stops there).
// Started from capture.ts with:
//   new Worker(new URL("./cropWorker.ts", import.meta.url), { type: "module" })

import { drawCropped } from "./crop";
import type { CapturedFrame, CropWorkerInbound, CropWorkerOutbound, CropRect, Size } from "./types";

// Typed loosely so this file compiles alongside the DOM lib, and because the
// standard worker-only stream APIs may be missing from your TypeScript lib.
type WorkerScope = {
  onmessage: ((event: MessageEvent<CropWorkerInbound>) => void) | null;
  postMessage(message: CropWorkerOutbound, transfer?: Transferable[]): void;
};
type WorkerApis = {
  VideoFrame?: new (
    source: OffscreenCanvas,
    init: { timestamp: number; alpha?: "keep" | "discard" }
  ) => CapturedFrame;
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => {
    readable: ReadableStream<CapturedFrame>;
  };
  VideoTrackGenerator?: new () => { track: MediaStreamTrack; writable: WritableStream<CapturedFrame> };
};

const scope = self as unknown as WorkerScope;
const apis = self as unknown as WorkerApis;

/** The current crop. Replaced by "crop" messages while recording, e.g. as the page scrolls. */
let crop: CropRect = { unit: "fraction", x: 0, y: 0, w: 1, h: 1 };

function canDraw() {
  try {
    return (
      typeof apis.VideoFrame === "function" &&
      typeof OffscreenCanvas !== "undefined" &&
      new OffscreenCanvas(2, 2).getContext("2d") !== null
    );
  } catch {
    return false;
  }
}

function reportError(err: unknown) {
  scope.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
}

/** A stream transform that crops each frame into a fixed-size output frame. */
function cropTransform(output: Size): TransformStream<CapturedFrame, CapturedFrame> {
  const Frame = apis.VideoFrame;
  const canvas = new OffscreenCanvas(output.w, output.h);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!Frame || !ctx) throw new Error("Video frames can't be drawn in this browser.");
  let lastTimestamp = -1;
  return new TransformStream<CapturedFrame, CapturedFrame>({
    transform(frame, controller) {
      try {
        // A VideoFrame is a valid image source for drawImage.
        const image = frame as unknown as CanvasImageSource;
        drawCropped(ctx, image, frame.displayWidth, frame.displayHeight, crop, output);
        let ts =
          typeof frame.timestamp === "number" && !isNaN(frame.timestamp)
            ? frame.timestamp
            : Math.round(performance.now() * 1000);
        if (ts <= lastTimestamp) {
          ts = lastTimestamp + 1000; // at least 1ms advance for monotonic pacing
        }
        lastTimestamp = ts;
        controller.enqueue(new Frame(canvas, { timestamp: ts, alpha: "discard" }));
      } finally {
        // Unclosed frames hold capture buffers, and capture stalls once they run out.
        frame.close();
      }
    },
  });
}

async function run(
  readable: ReadableStream<CapturedFrame>,
  writable: WritableStream<CapturedFrame>,
  output: Size
) {
  try {
    await readable.pipeThrough(cropTransform(output)).pipeTo(writable);
  } catch (err) {
    // The main thread terminates this worker before stopping the tracks, so
    // errors that reach here are real failures, not a normal stop.
    reportError(err);
  }
}

scope.onmessage = ({ data }) => {
  switch (data.type) {
    case "crop":
      crop = data.crop;
      break;

    case "start-streams":
      crop = data.crop;
      void run(data.readable, data.writable, data.output);
      break;

    case "start-track": {
      crop = data.crop;
      try {
        if (!apis.MediaStreamTrackProcessor || !apis.VideoTrackGenerator) {
          throw new Error("Worker stream APIs are unavailable.");
        }
        const processor = new apis.MediaStreamTrackProcessor({ track: data.track });
        const generator = new apis.VideoTrackGenerator();
        scope.postMessage({ type: "track", track: generator.track }, [
          generator.track as unknown as Transferable,
        ]);
        void run(processor.readable, generator.writable, data.output);
      } catch (err) {
        reportError(err);
      }
      break;
    }
  }
};

scope.postMessage({
  type: "ready",
  canDraw: canDraw(),
  standardApis: Boolean(apis.MediaStreamTrackProcessor && apis.VideoTrackGenerator),
});
