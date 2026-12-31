// Main-thread capture helpers: share-dialog options, Element Capture,
// Conditional Focus, encoder settings, and the frame pipeline that crops
// the captured video before it reaches MediaRecorder.

import { drawCropped, sameRect } from "./crop";
import type {
  CapturedFrame,
  CropWorkerInbound,
  CropWorkerOutbound,
  CropRect,
  PipelineKind,
  RecorderSettings,
  SelectionRect,
  Size,
} from "./types";

export const FRAME_RATE = 30;
const WORKER_READY_TIMEOUT_MS = 3000;

// ─── Errors ──────────────────────────────────────────────────────────────────

export const RECORDER_ERROR = "RecorderError";

/** Throws an error whose message is safe to show to the user as-is. */
export function fail(message: string): never {
  const error = new Error(message);
  error.name = RECORDER_ERROR;
  throw error;
}

// ─── Share dialog options ────────────────────────────────────────────────────

// Without explicit limits, Chrome can scale captures down to fit the screen
// size. These allow up to 4K so the selection is captured at full detail.
const VIDEO_CONSTRAINTS = {
  displaySurface: "browser", // opens the share dialog on the Tabs list
  frameRate: { ideal: FRAME_RATE },
  width: { max: 3840 },
  height: { max: 2160 },
};

const AUDIO_CONSTRAINTS = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

/** "Web page" source: capture this tab, then crop down to the iframe. */
export function pageCaptureOptions(withAudio: boolean): DisplayMediaStreamOptions {
  return {
    video: VIDEO_CONSTRAINTS,
    audio: withAudio ? AUDIO_CONSTRAINTS : false,
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    // Hides Chrome's "Share this tab instead" button, which would swap the source mid-take.
    surfaceSwitching: "exclude",
  } as DisplayMediaStreamOptions;
}

/** "Tab or window" source: any other tab, window or screen. */
export function tabCaptureOptions(withAudio: boolean, controller?: unknown): DisplayMediaStreamOptions {
  return {
    video: VIDEO_CONSTRAINTS,
    audio: withAudio ? AUDIO_CONSTRAINTS : false,
    // This tab is what the "Web page" source is for; sharing it here would show a mirror of itself.
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
    systemAudio: "include",
    ...(controller ? { controller } : {}),
  } as DisplayMediaStreamOptions;
}

/** Chrome rejects the whole share when it can't start audio capture, e.g. with no working audio device. */
function isAudioStartFailure(err: unknown) {
  return err instanceof DOMException && err.name === "NotReadableError" && /audio/i.test(err.message);
}

/**
 * Runs `share` with audio, and if the audio source can't start, once more
 * without it so the user can still record video. The second attempt shows
 * the share dialog again.
 */
export async function shareWithAudioFallback(
  share: (withAudio: boolean) => Promise<MediaStream>
): Promise<{ stream: MediaStream; audioFailed: boolean }> {
  try {
    return { stream: await share(true), audioFailed: false };
  } catch (err) {
    if (!isAudioStartFailure(err)) throw err;
    try {
      return { stream: await share(false), audioFailed: true };
    } catch {
      throw err; // report the original problem
    }
  }
}

/** "browser", "window" or "monitor" — or undefined where the browser doesn't say. */
export function surfaceOf(track: MediaStreamTrack): string | undefined {
  return (track.getSettings() as MediaTrackSettings & { displaySurface?: string }).displaySurface;
}

// ─── Conditional Focus (Chrome 109+) ─────────────────────────────────────────
// By default Chrome jumps to a tab or window the moment it's shared. Keeping
// focus here lets the user frame the shot first.

type CaptureControllerLike = { setFocusBehavior?: (behavior: string) => void };

export function createFocusController() {
  const Ctor = (globalThis as unknown as { CaptureController?: new () => CaptureControllerLike })
    .CaptureController;
  const controller = Ctor ? new Ctor() : undefined;
  return {
    controller,
    /** Call immediately after getDisplayMedia resolves, before any other await. */
    keepFocusHere() {
      try {
        controller?.setFocusBehavior?.("no-focus-change");
      } catch {
        // Not supported for this surface (e.g. a whole screen), or called too late.
      }
    },
  };
}

// ─── Element Capture (desktop Chrome 132+) ───────────────────────────────────

type RestrictableTrack = MediaStreamTrack & {
  restrictTo?: (target: unknown) => Promise<void>;
};
type RestrictionTargetApi = { fromElement?: (element: Element) => Promise<unknown> };

/** Restricts a self-capture video track to `element`. Resolves false if unsupported or refused. */
export async function restrictToElement(track: MediaStreamTrack, element: Element): Promise<boolean> {
  const api = (globalThis as unknown as { RestrictionTarget?: RestrictionTargetApi })
    .RestrictionTarget;
  const restrictable = track as RestrictableTrack;
  if (!api?.fromElement || typeof restrictable.restrictTo !== "function") return false;
  try {
    const target = await api.fromElement(element);
    await restrictable.restrictTo(target);
    return true;
  } catch {
    // Rejected: the user shared a different tab, or the element isn't eligible.
    return false;
  }
}

export async function removeRestriction(track: MediaStreamTrack) {
  try {
    await (track as RestrictableTrack).restrictTo?.(null);
  } catch {
    // Nothing to undo.
  }
}

// ─── Crop calculations for the "Web page" source ──────────────────────────────
// Both return the selection as fractions of the captured frame.

/**
 * Element Capture: frames contain the wrapper, but ONLY the part of it that is
 * inside the browser window (measured: a 713px-tall wrapper with 366px on
 * screen produces a frame 366px tall, scaled up). So the selection has to be
 * mapped onto the visible part, not onto the whole wrapper. Any of the
 * selection outside the visible part records as black.
 */
export function elementCrop(wrap: HTMLElement, sel: SelectionRect): CropRect | null {
  const r = wrap.getBoundingClientRect();
  const left = Math.max(r.left, 0);
  const top = Math.max(r.top, 0);
  const visibleW = Math.min(r.right, window.innerWidth) - left;
  const visibleH = Math.min(r.bottom, window.innerHeight) - top;
  if (!(visibleW > 0 && visibleH > 0)) return null;
  // Offset of the visible part inside the wrapper, in CSS px.
  const ox = left - r.left;
  const oy = top - r.top;
  return {
    unit: "fraction",
    x: (sel.x - ox) / visibleW,
    y: (sel.y - oy) / visibleH,
    w: sel.w / visibleW,
    h: sel.h / visibleH,
  };
}

/** Whole-tab capture: frames contain the viewport, so add the wrapper's on-screen offset. */
export function viewportCrop(wrap: HTMLElement, sel: SelectionRect): CropRect | null {
  const r = wrap.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!(vw > 0 && vh > 0)) return null;
  return { unit: "fraction", x: (r.left + sel.x) / vw, y: (r.top + sel.y) / vh, w: sel.w / vw, h: sel.h / vh };
}

/**
 * Keeps the crop in step with the layout while recording. The visible part of
 * the wrapper only changes when the layout does (scroll, resize, the browser's
 * "sharing this tab" bar), so this listens for those instead of polling every
 * frame, and re-checks a few times a second as a safety net. Returns a stop function.
 */
export function trackCrop(read: () => CropRect | null, apply: (crop: CropRect) => void): () => void {
  const update = () => {
    const crop = read();
    if (crop) apply(crop);
  };
  window.addEventListener("resize", update);
  window.addEventListener("scroll", update, true);
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", update);
  const timer = setInterval(update, 200);
  return () => {
    window.removeEventListener("resize", update);
    window.removeEventListener("scroll", update, true);
    viewport?.removeEventListener("resize", update);
    clearInterval(timer);
  };
}

/**
 * Stops the page itself from scrolling, so the part of the recorder that's on
 * screen (and therefore what Element Capture sends) stays put for the whole take.
 * Scrolling inside the framed page is unaffected. Returns an unlock function.
 */
export function lockPageScroll(): () => void {
  const html = document.documentElement;
  const previous = { overflow: html.style.overflow, gutter: html.style.getPropertyValue("scrollbar-gutter") };
  html.style.setProperty("scrollbar-gutter", "stable"); // a classic scrollbar vanishing would shift the layout
  html.style.overflow = "hidden";
  return () => {
    html.style.overflow = previous.overflow;
    if (previous.gutter) html.style.setProperty("scrollbar-gutter", previous.gutter);
    else html.style.removeProperty("scrollbar-gutter");
  };
}

/**
 * Scrolls the page, if needed, so the selection is fully inside the browser
 * window. Captures only contain what's on screen, and Chrome's "sharing this
 * tab" bar shrinks the window once sharing starts, which can push a selection
 * near the bottom edge out of view.
 */
export function revealSelection(container: HTMLElement, sel: SelectionRect) {
  // A temporary invisible box at the selection. It sits inside the container,
  // so only outer scroll areas (usually the page itself) move.
  const marker = document.createElement("div");
  Object.assign(marker.style, {
    position: "absolute",
    left: `${sel.x}px`,
    top: `${sel.y}px`,
    width: `${sel.w}px`,
    height: `${sel.h}px`,
    pointerEvents: "none",
    visibility: "hidden",
    scrollMargin: "16px", // leave a gap, rather than parking the selection flush against the window edge
  });
  container.appendChild(marker);
  marker.scrollIntoView({ block: "nearest", inline: "nearest" });
  marker.remove();
}

/** Resolves after the browser has painted the next frame. */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

// ─── Waiting for video ───────────────────────────────────────────────────────

/** Polls until the video has a decoded frame, or gives up after `timeoutMs`. */
export function waitForVideoFrames(video: HTMLVideoElement, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = performance.now() + timeoutMs;
    const check = () => {
      if (video.videoWidth > 0 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        resolve(true);
      } else if (performance.now() > deadline) {
        resolve(false);
      } else {
        requestAnimationFrame(check);
      }
    };
    check();
  });
}

// ─── Encoder settings ────────────────────────────────────────────────────────

/**
 * Output formats, best first. Naming the audio codec matters: given plain
 * "video/mp4", Chrome can put Opus audio in the MP4, which QuickTime, Photos
 * and many editors play back as silence.
 */
const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1,mp4a.40.2", // H.264 + AAC, plays everywhere
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

export function buildRecorderSettings(out: Size): RecorderSettings {
  return {
    mimeType: MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t)) ?? "",
    audioBitsPerSecond: 192_000,
    // About 0.08 bits per pixel per frame keeps small text sharp without huge files.
    videoBitsPerSecond: Math.min(25_000_000, Math.max(2_500_000, Math.round(out.w * out.h * FRAME_RATE * 0.08))),
    frameRate: FRAME_RATE,
  };
}

// ─── Frame pipeline ──────────────────────────────────────────────────────────

/** Turns the captured video into a cropped, fixed-size video track for MediaRecorder. */
export interface FramePipeline {
  kind: PipelineKind;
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
  /** Only the canvas fallback draws into it. */
  canvas: HTMLCanvasElement;
  output: Size;
  crop: CropRect;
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
      worker = new Worker(new URL("./cropWorker.ts", import.meta.url), { type: "module" });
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
function canvasPipeline({ video, canvas, output, crop: initialCrop }: FramePipelineOptions): FramePipeline {
  canvas.width = output.w;
  canvas.height = output.h;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) fail("This browser can't draw the captured video, so it can't record here. Use Chrome or Edge.");

  let crop = initialCrop;
  const draw = () => {
    if (video.videoWidth > 0) drawCropped(ctx, video, video.videoWidth, video.videoHeight, crop, output);
  };
  draw(); // paint before captureStream starts, so the video doesn't open on black

  // Draw at FRAME_RATE whatever the display refresh rate (60/120/144 Hz).
  const interval = 1000 / FRAME_RATE;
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

  const [track] = canvas.captureStream(FRAME_RATE).getVideoTracks();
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
