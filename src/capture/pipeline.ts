// Crops the captured video into a fixed-size track for MediaRecorder.

import { drawCropped, sameRect } from "../core/geometry";
import { fail } from "../core/errors";
import type { CropRect, FrameRate, Size } from "../core/types";
import type { CapturedFrame, CropWorkerInbound, CropWorkerOutbound } from "./worker-protocol";

const WORKER_READY_TIMEOUT_MS = 3000;

export interface FramePipeline {
  /** "worker" keeps running while this tab is in the background; "canvas" pauses. */
  kind: "worker" | "canvas";
  /** The cropped video track to record. */
  track: MediaStreamTrack;
  /** Moves the crop while recording. Cheap to call every frame; unchanged values are ignored. */
  setCrop(crop: CropRect): void;
  /** Stops processing and ends `track`. Does not stop the source track. */
  stop(): void;
}

export interface FramePipelineOptions {
  sourceTrack: MediaStreamTrack;
  /** A <video> already playing the source. Only the canvas fallback reads from it. */
  video: HTMLVideoElement;
  output: Size;
  crop: CropRect;
  frameRate: FrameRate;
  /** Called if processing fails after recording has started. */
  onError: () => void;
}

/**
 * Prefers a worker pipeline, which keeps running in background tabs:
 * 1. Chrome/Edge: main-thread MediaStreamTrackProcessor + MediaStreamTrackGenerator,
 *    with their streams transferred to the worker.
 * 2. Standard API (worker-only MediaStreamTrackProcessor + VideoTrackGenerator):
 *    a clone of the track is transferred to the worker.
 * 3. Otherwise, or if the worker can't load: a canvas loop on the main thread.
 */
export async function createFramePipeline(opts: FramePipelineOptions): Promise<FramePipeline> {
  const ready = await startCropWorker();
  if (ready) {
    try {
      const pipeline =
        chromiumWorkerPipeline(ready.worker, opts) ??
        (ready.standardApis ? await standardWorkerPipeline(ready.worker, opts) : null);
      if (pipeline) return pipeline;
    } catch {
      // Fall through to the canvas pipeline.
    }
    ready.worker.terminate();
  }
  return canvasPipeline(opts);
}

function post(worker: Worker, message: CropWorkerInbound, transfer: unknown[] = []) {
  worker.postMessage(message, transfer as Transferable[]);
}

interface ReadyWorker {
  worker: Worker;
  standardApis: boolean;
}

/** Starts the crop worker and waits for it to report in. Resolves null if it can't run here. */
function startCropWorker(): Promise<ReadyWorker | null> {
  if (typeof Worker === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      // Bundlers (Vite, webpack 5, Next.js, Parcel) recognise this exact pattern and emit the worker file.
      worker = new Worker(new URL("./crop-worker.ts", import.meta.url), { type: "module" });
    } catch {
      resolve(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (result: ReadyWorker | null) => {
      if (timer) clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      if (!result) worker.terminate();
      resolve(result);
    };
    timer = setTimeout(() => finish(null), WORKER_READY_TIMEOUT_MS);
    worker.onmessage = (e: MessageEvent<CropWorkerOutbound>) => {
      if (e.data.type === "ready") {
        finish(e.data.canDraw ? { worker, standardApis: e.data.standardApis } : null);
      }
    };
    worker.onerror = () => finish(null);
  });
}

type ChromiumStreamApis = {
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => {
    readable: ReadableStream<CapturedFrame>;
  };
  MediaStreamTrackGenerator?: new (init: { kind: "video" }) => MediaStreamTrack & {
    writable: WritableStream<CapturedFrame>;
  };
};

function chromiumWorkerPipeline(worker: Worker, opts: FramePipelineOptions): FramePipeline | null {
  const apis = globalThis as unknown as ChromiumStreamApis;
  if (!apis.MediaStreamTrackProcessor || !apis.MediaStreamTrackGenerator) return null;
  const processor = new apis.MediaStreamTrackProcessor({ track: opts.sourceTrack });
  const generator = new apis.MediaStreamTrackGenerator({ kind: "video" });
  try {
    post(
      worker,
      {
        type: "start-streams",
        readable: processor.readable,
        writable: generator.writable,
        output: opts.output,
        crop: opts.crop,
      },
      [processor.readable, generator.writable]
    );
  } catch (err) {
    generator.stop();
    throw err;
  }
  return workerPipeline(worker, generator, opts);
}

function standardWorkerPipeline(
  worker: Worker,
  opts: FramePipelineOptions
): Promise<FramePipeline | null> {
  return new Promise((resolve) => {
    // Transferring moves the track into the worker, so hand over a clone and
    // keep the original for the preview.
    const clone = opts.sourceTrack.clone();
    const giveUp = () => {
      clearTimeout(timer);
      worker.onmessage = null;
      clone.stop();
      resolve(null);
    };
    const timer = setTimeout(giveUp, WORKER_READY_TIMEOUT_MS);
    worker.onmessage = (e: MessageEvent<CropWorkerOutbound>) => {
      if (e.data.type === "track") {
        clearTimeout(timer);
        resolve(workerPipeline(worker, e.data.track, opts));
      } else if (e.data.type === "error") {
        giveUp();
      }
    };
    try {
      post(
        worker,
        { type: "start-track", track: clone, output: opts.output, crop: opts.crop },
        [clone]
      );
    } catch {
      // This browser can't transfer media tracks to workers.
      giveUp();
    }
  });
}

function workerPipeline(
  worker: Worker,
  track: MediaStreamTrack,
  opts: FramePipelineOptions
): FramePipeline {
  let stopped = false;
  let last = opts.crop;
  const handleError = () => {
    if (!stopped) opts.onError();
  };
  worker.onmessage = (e: MessageEvent<CropWorkerOutbound>) => {
    if (e.data.type === "error") handleError();
  };
  worker.onerror = handleError;
  return {
    kind: "worker",
    track,
    setCrop(crop) {
      if (stopped || sameRect(crop, last)) return;
      last = crop;
      post(worker, { type: "crop", crop });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      // Terminate first, so ending the track can't be reported as a failure.
      worker.terminate();
      track.stop();
    },
  };
}

/** Fallback: draws on requestAnimationFrame, so it pauses whenever this tab is hidden. */
function canvasPipeline({ video, output, frameRate, crop: initialCrop }: FramePipelineOptions): FramePipeline {
  const canvas = document.createElement("canvas");
  canvas.width = output.w;
  canvas.height = output.h;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) fail("This browser can't draw the captured video, so it can't record here. Use Chrome or Edge.");

  let crop = initialCrop;
  const draw = () => {
    if (video.videoWidth > 0) drawCropped(ctx, video, video.videoWidth, video.videoHeight, crop, output);
  };
  draw(); // paint before captureStream starts, so the video doesn't open on black

  // Draw at the chosen rate whatever the display refresh rate (60/120/144 Hz).
  const interval = 1000 / frameRate;
  let last = -Infinity;
  let raf = 0;
  const tick = (now: number) => {
    if (now - last >= interval - 2) {
      last = now;
      draw();
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  const [track] = canvas.captureStream(frameRate).getVideoTracks();
  return {
    kind: "canvas",
    track,
    setCrop(next) {
      crop = next;
    },
    stop() {
      cancelAnimationFrame(raf);
      track.stop();
    },
  };
}
