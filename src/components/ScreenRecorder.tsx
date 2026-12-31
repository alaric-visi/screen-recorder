import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  AppWindow,
  Circle,
  Download,
  Info,
  Link,
  Loader2,
  Lock,
  Monitor,
  Square,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import SelectionOverlay from "./SelectionOverlay";
import {
  RECORDER_ERROR,
  buildRecorderSettings,
  createFocusController,
  createFramePipeline,
  elementCrop,
  fail,
  nextPaint,
  pageCaptureOptions,
  removeRestriction,
  restrictToElement,
  revealSelection,
  shareWithAudioFallback,
  surfaceOf,
  tabCaptureOptions,
  lockPageScroll,
  trackCrop,
  viewportCrop,
  waitForVideoFrames,
} from "./capture";
import type { FramePipeline } from "./capture";
import {
  computeOutputSize,
  defaultSelection,
  fitBox,
  normalizeSelection,
  presetSelection,
  ratioLabel,
} from "./crop";
import type {
  CaptureMode,
  CaptureSource,
  CropRect,
  Notice,
  NoticeTone,
  PipelineKind,
  Preset,
  RecState,
  RecordingResult,
  SelectionRect,
  Size,
} from "./types";

// ─── Settings ────────────────────────────────────────────────────────────────

/** The red recording outline sits this far (CSS px) outside the crop, so it never lands in the video. */
const FRAME_OUTSET = 4;
const PAGE_FIRST_FRAME_TIMEOUT_MS = 1500;
const TAB_FIRST_FRAME_TIMEOUT_MS = 3000;
/** Space around the preview of a shared tab, so the selection handles aren't clipped. */
const PREVIEW_PADDING = 16;

/** Output sizes. Choosing one frames the largest area of its shape and locks the shape. */
const PRESETS: Preset[] = [
  { label: "16:9 HD", width: 1280, height: 720 },
  { label: "16:9 Full HD", width: 1920, height: 1080 },
  { label: "9:16 vertical", width: 1080, height: 1920 },
  { label: "1:1 square", width: 1080, height: 1080 },
  { label: "4:3", width: 1440, height: 1080 },
];
/** Above this, the output is noticeably enlarged from what's captured. */
const UPSCALE_WARNING = 1.1;

const SOURCES: { value: CaptureSource; label: string }[] = [
  { value: "page", label: "Web page" },
  { value: "tab", label: "Tab or window" },
];

const MESSAGES = {
  shareTip: 'In the share dialog, choose this tab and keep "Also share tab audio" switched on.',
  tabShareTip:
    'Pick the tab or window to record. To include sound, pick a tab and keep "Also share tab audio" switched on.',
  noAudio:
    'This recording has no sound. To include it, switch on "Also share tab audio" in the share dialog. Only Chrome and Edge can capture tab audio.',
  audioFailed:
    "Sound couldn't be captured on this device, so you were asked to share again without it. Recordings will be silent.",
  tabNoAudio:
    'No sound is being shared, so recordings will be silent. To include sound, stop sharing and pick a tab with "Also share tab audio" switched on.',
  tabRecording:
    "Recording. Switch to the shared tab or window whenever you're ready, and come back here to stop.",
  tabCanvasFallback:
    "This browser can't record while this tab is in the background, so keep it visible. For example, move the shared tab into its own window, side by side with this one.",
  viewport:
    "This browser can't lock the recording to the page frame, so keep the red outline fully on screen and don't scroll until you stop.",
  wrongSurface:
    "You shared a window or screen, so the video wouldn't match your selection. Record again and choose this tab. Some browsers can't share a single tab; Chrome and Edge can.",
  noFrames: "The capture didn't start. Record again and keep this tab in front while it starts.",
  tabNoFrames: "The shared tab or window isn't sending any video. Pick it again.",
  empty: "Nothing was recorded. Record again.",
  encoder:
    "The browser's video encoder failed, so recording stopped. Try a smaller selection or the 720p output.",
  pipelineFailed: "Video processing stopped unexpectedly, so recording stopped. Record again.",
  unsupported:
    "Recording needs screen capture, which this browser doesn't offer. Use Chrome or Edge on a desktop computer.",
  unsupportedFormat: "This browser can't encode video in any supported format. Use the latest Chrome or Edge.",
  invalidUrl: "Enter a web address, such as example.com.",
  sameOrigin:
    "Pages from this site can't be loaded here, because they could break out of the frame's sandbox.",
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isUserCancel(err: unknown) {
  return err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError");
}

function errorMessage(err: unknown) {
  if (err instanceof Error && err.name === RECORDER_ERROR) return err.message;
  if (err instanceof DOMException && err.name === "NotSupportedError") return MESSAGES.unsupportedFormat;
  const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
  return `Recording couldn't start${detail}. Try again.`;
}

function hostLabel(pageUrl: string) {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, "") || "recording";
  } catch {
    return "recording";
  }
}

/** Plain-language name for a shared surface. */
function surfaceName(displaySurface: string | undefined) {
  if (displaySurface === "window") return "window";
  if (displaySurface === "monitor") return "screen";
  return "tab";
}

function buildFileName(prefix: string, ext: string) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${prefix}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const formatTime = (s: number) =>
  `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

const scaleRect = (r: SelectionRect, k: number): SelectionRect => ({
  x: Math.round(r.x * k),
  y: Math.round(r.y * k),
  w: Math.round(r.w * k),
  h: Math.round(r.h * k),
});

// ─── Component ───────────────────────────────────────────────────────────────

export default function ScreenRecorder() {
  const [source, setSource] = useState<CaptureSource>("page");
  const [url, setUrl] = useState("");
  const [loadedUrl, setLoadedUrl] = useState("");
  const [recState, setRecState] = useState<RecState>("idle");
  /** "Web page" selection, in CSS px of the iframe area. */
  const [selection, setSelection] = useState<SelectionRect>({ x: 50, y: 50, w: 400, h: 300 });
  /** "Tab or window" selection, in pixels of the shared source. */
  const [tabSelection, setTabSelection] = useState<SelectionRect>({ x: 0, y: 0, w: 0, h: 0 });
  const [sourceSize, setSourceSize] = useState<Size>({ w: 0, h: 0 });
  const [stageSize, setStageSize] = useState<Size>({ w: 0, h: 0 });
  const [sharedSurface, setSharedSurface] = useState("tab");
  const [hasStream, setHasStream] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);
  /** Record at exactly this size, or at the captured size when null. A preset always comes with a shape lock. */
  const [outputPreset, setOutputPreset] = useState<Preset | null>(null);
  /** Width ÷ height the selection is locked to while resizing, or null for free resizing. */
  const [aspectLock, setAspectLock] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<RecordingResult | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [supported, setSupported] = useState(true);

  // DOM
  const containerRef = useRef<HTMLDivElement>(null); // page: iframe area (selection coordinates)
  const iframeWrapRef = useRef<HTMLDivElement>(null); // page: Element Capture target
  const captureVideoRef = useRef<HTMLVideoElement>(null); // page: hidden capture video
  const stageRef = useRef<HTMLDivElement>(null); // tab: preview area
  const previewBoxRef = useRef<HTMLDivElement>(null); // tab: fitted preview (selection coordinates)
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const meterBarRef = useRef<HTMLDivElement>(null);

  // Capture pipeline (refs, so callbacks never read stale state)
  const sourceRef = useRef<CaptureSource>("page");
  const streamRef = useRef<MediaStream | null>(null);
  const streamCleanupRef = useRef<(() => void) | null>(null);
  const pipelineRef = useRef<FramePipeline | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const cropStopRef = useRef<(() => void) | null>(null);
  const scrollUnlockRef = useRef<(() => void) | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const baseTitleRef = useRef<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const isPage = source === "page";
  const busy = recState === "starting" || recState === "recording";
  const canEdit = isPage ? recState === "idle" : recState === "previewing";
  const activeSelection = isPage ? selection : tabSelection;
  const setActiveSelection = isPage ? setSelection : setTabSelection;
  const box = isPage ? null : fitBox(sourceSize, stageSize, PREVIEW_PADDING);
  const boxScale = box?.scale ?? 0;
  const showSelectionBar = isPage ? Boolean(loadedUrl) : hasStream && sourceSize.w > 0;

  // ── Notices & results ──

  const showNotice = useCallback((id: string, tone: NoticeTone, text: string) => {
    setNotices((list) => [...list.filter((n) => n.id !== id), { id, tone, text }]);
  }, []);

  const dismissNotice = useCallback((id: string) => {
    setNotices((list) => list.filter((n) => n.id !== id));
  }, []);

  /** Swaps the downloadable result, revoking the previous blob URL so it doesn't leak. */
  const replaceResult = useCallback((next: RecordingResult | null) => {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    resultUrlRef.current = next?.url ?? null;
    setResult(next);
  }, []);

  // ── Teardown ──

  /** Ends the share: stops the source tracks, previews and audio meter. Safe to call more than once. */
  const stopSharing = useCallback(() => {
    cancelAnimationFrame(meterRafRef.current);
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    streamCleanupRef.current?.();
    streamCleanupRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    for (const video of [captureVideoRef.current, previewVideoRef.current]) {
      if (video) video.srcObject = null;
    }
    setHasStream(false);
    setHasAudio(false);
  }, []);

  /** Stops the frame pipeline, crop polling, timer and title. Leaves the share running. */
  const teardownRecording = useCallback(() => {
    cropStopRef.current?.();
    cropStopRef.current = null;
    scrollUnlockRef.current?.();
    scrollUnlockRef.current = null;
    pipelineRef.current?.stop();
    pipelineRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = undefined;
    if (baseTitleRef.current !== null) {
      document.title = baseTitleRef.current;
      baseTitleRef.current = null;
    }
  }, []);

  /** Ends a recording. A shared tab keeps sharing (for another take) unless `keepSharing` is false. */
  const finishRecording = useCallback(
    (keepSharing: boolean) => {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      // stop() flushes the last chunk; onstop then builds the file.
      if (recorder && recorder.state !== "inactive") recorder.stop();
      teardownRecording();
      dismissNotice("tab-recording");
      if (keepSharing && streamRef.current) {
        setRecState("previewing");
      } else {
        stopSharing();
        setRecState("idle");
      }
    },
    [teardownRecording, stopSharing, dismissNotice]
  );

  const stopRecording = useCallback(() => {
    finishRecording(sourceRef.current === "tab");
  }, [finishRecording]);

  /** The user clicked the browser's own "Stop sharing" button. */
  const handleSourceEnded = useCallback(() => {
    if (recorderRef.current) {
      finishRecording(false);
    } else {
      teardownRecording();
      stopSharing();
      setRecState("idle");
    }
  }, [finishRecording, teardownRecording, stopSharing]);

  // ── Capture ──

  /** Live level meter, so users can see sound is being captured. Measures only; never plays back. */
  const startMeter = useCallback((track: MediaStreamTrack) => {
    try {
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      audioCtx.resume().catch(() => {});
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      // Deliberately not connected to audioCtx.destination, which would echo the audio.
      audioCtx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let level = 0;
      const tick = () => {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
        const db = 20 * Math.log10(Math.sqrt(sum / samples.length) || 1e-8);
        level = Math.max(Math.min(1, Math.max(0, (db + 60) / 60)), level * 0.9); // -60..0 dB, smooth decay
        if (meterBarRef.current) meterBarRef.current.style.transform = `scaleX(${level})`;
        meterRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // The meter is a nice-to-have; recording carries on without it.
    }
  }, []);

  /** Takes ownership of a freshly shared stream. */
  const attachStream = useCallback(
    (stream: MediaStream) => {
      streamRef.current = stream;
      setHasStream(true);
      stream.getVideoTracks()[0]?.addEventListener("ended", handleSourceEnded, { once: true });
      const [audioTrack] = stream.getAudioTracks();
      setHasAudio(Boolean(audioTrack));
      if (audioTrack) startMeter(audioTrack);
    },
    [handleSourceEnded, startMeter]
  );

  /**
   * Starts recording from the current share: builds the frame pipeline and the
   * MediaRecorder, and starts the clock. Throws if anything fails; the caller cleans up.
   */
  const beginRecording = useCallback(
    async (opts: {
      video: HTMLVideoElement;
      crop: CropRect;
      /** Re-read when the layout changes, so the crop follows what's on screen. Web page source only. */
      readCrop?: () => CropRect | null;
      /** The selection's width ÷ height; fixes the shape of the output. */
      aspect: number;
      preset: Preset | null;
      filePrefix: string;
    }): Promise<PipelineKind> => {
      const stream = streamRef.current;
      const canvas = canvasRef.current;
      const videoTrack = stream?.getVideoTracks()[0];
      if (!stream || !canvas || !videoTrack) fail(MESSAGES.noFrames);

      const output = computeOutputSize(
        opts.crop,
        opts.video.videoWidth,
        opts.video.videoHeight,
        opts.preset,
        opts.aspect
      );
      const pipeline = await createFramePipeline({
        sourceTrack: videoTrack,
        video: opts.video,
        canvas,
        output,
        crop: opts.crop,
        onError: () => {
          if (!mountedRef.current) return;
          showNotice("error", "error", MESSAGES.pipelineFailed);
          stopRecording();
        },
      });
      pipelineRef.current = pipeline;

      if (opts.readCrop) {
        cropStopRef.current = trackCrop(opts.readCrop, (next) => pipelineRef.current?.setCrop(next));
      }

      // Record the cropped video with the source's audio. Neither is the source
      // video track, so stopping the recording never ends the share.
      const [audioTrack] = stream.getAudioTracks();
      const recordStream = new MediaStream(audioTrack ? [pipeline.track, audioTrack] : [pipeline.track]);
      const settings = buildRecorderSettings(output);
      const recorder = new MediaRecorder(recordStream, {
        ...(settings.mimeType ? { mimeType: settings.mimeType } : {}),
        audioBitsPerSecond: settings.audioBitsPerSecond,
        videoBitsPerSecond: settings.videoBitsPerSecond,
      });

      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        if (!mountedRef.current) return;
        if (chunks.length === 0) {
          showNotice("error", "error", MESSAGES.empty);
          return;
        }
        const type = recorder.mimeType || settings.mimeType || "video/webm";
        const ext = type.includes("mp4") ? "mp4" : "webm";
        const blob = new Blob(chunks, { type });
        replaceResult({
          url: URL.createObjectURL(blob),
          fileName: buildFileName(opts.filePrefix, ext),
          ext,
          mimeType: type,
          size: blob.size,
        });
      };
      recorder.onerror = () => {
        showNotice("error", "error", MESSAGES.encoder);
        stopRecording();
      };

      recorder.start(1000);
      recorderRef.current = recorder;

      // Elapsed time, also shown in the tab title so it's visible from other tabs.
      const startedAt = performance.now();
      baseTitleRef.current = document.title;
      const tickClock = () => {
        const s = Math.floor((performance.now() - startedAt) / 1000);
        setElapsed(s);
        if (baseTitleRef.current !== null) document.title = `● ${formatTime(s)} ${baseTitleRef.current}`;
      };
      tickClock();
      timerRef.current = setInterval(tickClock, 250);

      return pipeline.kind;
    },
    [replaceResult, showNotice, stopRecording]
  );

  /** "Web page" source: share this tab, crop to the iframe selection, record. */
  const recordPage = useCallback(async () => {
    const container = containerRef.current;
    const wrap = iframeWrapRef.current;
    const video = captureVideoRef.current;
    if (!container || !wrap || !video || recorderRef.current || streamRef.current) return;

    // Freeze the crop and output settings for the whole take.
    const crop = normalizeSelection(selection, container.clientWidth, container.clientHeight, aspectLock);
    const preset = outputPreset;
    const filePrefix = hostLabel(loadedUrl);

    setSelection(crop);
    replaceResult(null);
    setNotices([]);
    showNotice("share-tip", "info", MESSAGES.shareTip);
    // Hides the selection overlay before the share dialog opens, so it's long
    // gone by the time the first frame is captured.
    setRecState("starting");

    let stream: MediaStream;
    let audioFailed: boolean;
    try {
      ({ stream, audioFailed } = await shareWithAudioFallback((withAudio) =>
        navigator.mediaDevices.getDisplayMedia(pageCaptureOptions(withAudio))
      ));
    } catch (err) {
      dismissNotice("share-tip");
      setRecState("idle");
      if (!isUserCancel(err)) showNotice("error", "error", errorMessage(err));
      return;
    }
    dismissNotice("share-tip");
    if (!mountedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    try {
      attachStream(stream);
      const [videoTrack] = stream.getVideoTracks();
      if (!videoTrack) fail(MESSAGES.noFrames);
      const surface = surfaceOf(videoTrack);
      if (surface && surface !== "browser") fail(MESSAGES.wrongSurface);

      // Prefer Element Capture: frames then contain only the iframe wrapper.
      // Restrict before attaching the video so no unrestricted frame is drawn.
      let mode: CaptureMode = (await restrictToElement(videoTrack, wrap)) ? "element" : "viewport";

      video.srcObject = stream;
      video.play().catch(() => {});

      let ready = await waitForVideoFrames(video, PAGE_FIRST_FRAME_TIMEOUT_MS);
      if (!ready && mode === "element") {
        // Chrome accepted the restriction but sends no frames for an element it
        // considers ineligible. Fall back to cropping the whole-tab capture.
        await removeRestriction(videoTrack);
        mode = "viewport";
        ready = await waitForVideoFrames(video, PAGE_FIRST_FRAME_TIMEOUT_MS);
      }
      if (!ready) fail(MESSAGES.noFrames);

      // Show notices first: each one adds a row above the recorder and pushes it down.
      if (audioFailed) showNotice("no-audio", "warning", MESSAGES.audioFailed);
      else if (!stream.getAudioTracks().length) showNotice("no-audio", "warning", MESSAGES.noAudio);
      if (mode === "viewport") showNotice("viewport", "info", MESSAGES.viewport);
      await nextPaint();

      // Sharing has started, so Chrome's sharing bar is showing and the layout has
      // settled: make sure the selection is on screen before the first frame is recorded.
      revealSelection(container, crop);
      await nextPaint();

      // Freeze the page scroll for the take: what part of the recorder is on
      // screen decides what Element Capture sends, so it mustn't move.
      scrollUnlockRef.current = lockPageScroll();
      await nextPaint();

      const readCrop = () => (mode === "element" ? elementCrop(wrap, crop) : viewportCrop(wrap, crop));
      const initialCrop = readCrop();
      if (!initialCrop) fail(MESSAGES.noFrames);
      await beginRecording({ video, crop: initialCrop, readCrop, aspect: crop.w / crop.h, preset, filePrefix });
      setRecState("recording");
    } catch (err) {
      // Always release the capture, or the browser's sharing bar stays on.
      teardownRecording();
      stopSharing();
      setRecState("idle");
      if (mountedRef.current) showNotice("error", "error", errorMessage(err));
    }
  }, [
    selection,
    outputPreset,
    aspectLock,
    loadedUrl,
    replaceResult,
    showNotice,
    dismissNotice,
    attachStream,
    beginRecording,
    teardownRecording,
    stopSharing,
  ]);

  /** "Tab or window" source: share something else and show it as a preview for framing. */
  const chooseTab = useCallback(async () => {
    const video = previewVideoRef.current;
    if (!video || streamRef.current || recState !== "idle") return;

    setNotices([]);
    showNotice("share-tip", "info", MESSAGES.tabShareTip);
    setRecState("starting");

    let stream: MediaStream;
    let audioFailed: boolean;
    try {
      ({ stream, audioFailed } = await shareWithAudioFallback(async (withAudio) => {
        // A CaptureController can only be used for one share, so each attempt gets its own.
        const focus = createFocusController();
        const shared = await navigator.mediaDevices.getDisplayMedia(tabCaptureOptions(withAudio, focus.controller));
        focus.keepFocusHere(); // must run straight after the share resolves
        return shared;
      }));
    } catch (err) {
      dismissNotice("share-tip");
      setRecState("idle");
      if (!isUserCancel(err)) showNotice("error", "error", errorMessage(err));
      return;
    }
    dismissNotice("share-tip");
    if (!mountedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    try {
      attachStream(stream);
      const [videoTrack] = stream.getVideoTracks();
      if (!videoTrack) fail(MESSAGES.tabNoFrames);
      setSharedSurface(surfaceName(surfaceOf(videoTrack)));

      video.srcObject = stream;
      video.play().catch(() => {});
      if (!(await waitForVideoFrames(video, TAB_FIRST_FRAME_TIMEOUT_MS))) fail(MESSAGES.tabNoFrames);

      // The shared tab or window can change size, e.g. when its window is resized.
      const onResize = () => {
        if (video.videoWidth > 0) setSourceSize({ w: video.videoWidth, h: video.videoHeight });
      };
      video.addEventListener("resize", onResize);
      streamCleanupRef.current = () => video.removeEventListener("resize", onResize);

      const size = { w: video.videoWidth, h: video.videoHeight };
      setSourceSize(size);
      setTabSelection(defaultSelection(size));
      setOutputPreset(null);
      setAspectLock(null);
      if (audioFailed) showNotice("no-audio", "warning", MESSAGES.audioFailed);
      else if (!stream.getAudioTracks().length) showNotice("no-audio", "warning", MESSAGES.tabNoAudio);
      setRecState("previewing");
    } catch (err) {
      stopSharing();
      setRecState("idle");
      if (mountedRef.current) showNotice("error", "error", errorMessage(err));
    }
  }, [recState, showNotice, dismissNotice, attachStream, stopSharing]);

  /** "Tab or window" source: record the framed area of the current share. */
  const recordTab = useCallback(async () => {
    const video = previewVideoRef.current;
    if (!video || !streamRef.current || recorderRef.current || video.videoWidth === 0) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const sel = normalizeSelection(tabSelection, vw, vh, aspectLock);
    // Anchored in source pixels: a resized tab or window keeps its content at the top-left,
    // so the same content stays in frame (and anything beyond the new edge records as black).
    const crop: CropRect = { unit: "px", ...sel };
    const preset = outputPreset;

    setTabSelection(sel);
    replaceResult(null);
    setNotices((list) => list.filter((n) => n.id === "no-audio"));
    setRecState("starting");

    try {
      const kind = await beginRecording({
        video,
        crop,
        aspect: sel.w / sel.h,
        preset,
        filePrefix: `${sharedSurface}-recording`,
      });
      if (kind === "worker") showNotice("tab-recording", "info", MESSAGES.tabRecording);
      else showNotice("background", "warning", MESSAGES.tabCanvasFallback);
      setRecState("recording");
    } catch (err) {
      teardownRecording();
      setRecState(streamRef.current ? "previewing" : "idle");
      if (mountedRef.current) showNotice("error", "error", errorMessage(err));
    }
  }, [
    tabSelection,
    outputPreset,
    aspectLock,
    sharedSurface,
    replaceResult,
    showNotice,
    beginRecording,
    teardownRecording,
  ]);

  const endShare = () => {
    stopSharing();
    setRecState("idle");
    setNotices((list) => list.filter((n) => n.id === "unsupported"));
  };

  const selectSource = (next: CaptureSource) => {
    if (next === source || busy) return;
    if (streamRef.current) stopSharing();
    sourceRef.current = next;
    setSource(next);
    setRecState("idle");
    setOutputPreset(null);
    setAspectLock(null);
    setNotices((list) => list.filter((n) => n.id === "unsupported"));
  };

  // Feature detection, and full cleanup on unmount.
  useEffect(() => {
    mountedRef.current = true;
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
      setSupported(false);
      showNotice("unsupported", "warning", MESSAGES.unsupported);
    }
    return () => {
      mountedRef.current = false;
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      teardownRecording();
      stopSharing();
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    };
  }, [showNotice, teardownRecording, stopSharing]);

  // Track the preview area's size, to fit the shared source inside it.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => setStageSize({ w: stage.clientWidth, h: stage.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [source]);

  // Keep the tab selection inside the source if the source changes size. Not while
  // recording: the crop is fixed for the take, and the outline should match it.
  useEffect(() => {
    if (recState !== "recording" && sourceSize.w > 0 && sourceSize.h > 0) {
      setTabSelection((p) => normalizeSelection(p, sourceSize.w, sourceSize.h, aspectLock));
    }
  }, [sourceSize, recState, aspectLock]);

  // ── Page loading & selection controls ──

  const loadUrl = () => {
    const raw = url.trim();
    if (!raw || busy) return;
    let parsed: URL;
    try {
      parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      showNotice("error", "error", MESSAGES.invalidUrl);
      return;
    }
    // With allow-scripts + allow-same-origin, a same-origin page could remove its own sandbox.
    if (parsed.origin === window.location.origin) {
      showNotice("error", "error", MESSAGES.sameOrigin);
      return;
    }
    dismissNotice("error");
    setLoadedUrl(parsed.href);
    replaceResult(null);
  };

  /** Bounds of the active selection: the iframe area (CSS px) or the shared source (source px). */
  const selectionBounds = (): Size | null => {
    if (isPage) {
      const c = containerRef.current;
      return c ? { w: c.clientWidth, h: c.clientHeight } : null;
    }
    return sourceSize.w > 0 ? sourceSize : null;
  };

  const updateDim = (key: keyof SelectionRect, val: string) => {
    let n = parseInt(val, 10);
    if (val === "") {
      n = NaN;
    } else if (isNaN(n)) {
      return;
    }
    setActiveSelection((p) => {
      // With the shape locked, typing a width sets the height to match, and vice versa.
      if (aspectLock && !isNaN(n) && key === "w") return { ...p, w: n, h: Math.round(n / aspectLock) };
      if (aspectLock && !isNaN(n) && key === "h") return { ...p, h: n, w: Math.round(n * aspectLock) };
      return { ...p, [key]: n };
    });
  };

  const handleBlur = () => {
    const b = selectionBounds();
    if (b) setActiveSelection((p) => normalizeSelection(p, b.w, b.h, aspectLock));
  };

  /** "native", or a preset's label: frames the largest area of that shape, locks it, and records at exactly that size. */
  const chooseOutput = (value: string) => {
    const preset = PRESETS.find((p) => p.label === value) ?? null;
    if (!preset) {
      setOutputPreset(null); // the shape lock stays as it is
      return;
    }
    const b = selectionBounds();
    if (!b) return;
    setActiveSelection((p) => presetSelection(p, preset, b.w, b.h));
    setOutputPreset(preset);
    setAspectLock(preset.width / preset.height);
  };

  /** Locks the current shape, or unlocks it. A preset needs a locked shape, so unlocking returns to native size. */
  const toggleLock = () => {
    if (aspectLock) {
      setAspectLock(null);
      setOutputPreset(null);
    } else if (activeSelection.w > 0 && activeSelection.h > 0) {
      setAspectLock(activeSelection.w / activeSelection.h);
    }
  };

  // How much the output enlarges what's captured. The page source captures at
  // roughly the screen's pixel density; the tab source's selection is already in captured pixels.
  const capturedWidth = activeSelection.w * (isPage && typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const upscale = outputPreset && capturedWidth > 0 ? outputPreset.width / capturedWidth : 1;

  /** The overlay works in on-screen pixels of the preview; the tab selection is in source pixels. */
  const handleTabOverlayChange = useCallback(
    (onScreen: SelectionRect) => {
      if (boxScale <= 0 || sourceSize.w <= 0) return;
      setTabSelection(
        normalizeSelection(scaleRect(onScreen, 1 / boxScale), sourceSize.w, sourceSize.h, aspectLock)
      );
    },
    [boxScale, sourceSize.w, sourceSize.h, aspectLock]
  );

  // ── Render ──

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Top bar */}
      <header className="flex items-center gap-3 px-4 py-2 border-b bg-card">
        <Monitor className="w-4 h-4 text-muted-foreground" />
        <span className="font-mono text-sm font-semibold tracking-tight text-foreground">ScreenCap</span>

        <div
          role="radiogroup"
          aria-label="What to record"
          className="flex h-8 items-center rounded-md border border-border bg-secondary p-0.5 ml-2"
        >
          {SOURCES.map((option) => {
            const checked = source === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => selectSource(option.value)}
                disabled={busy}
                className={`h-full px-2.5 rounded text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                  checked ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {isPage ? (
          <div className="flex-1 flex items-center gap-2 ml-2">
            <div className="relative flex-1 max-w-xl">
              <Link className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <input
                className="w-full h-8 pl-8 pr-3 text-sm font-mono bg-secondary border border-border rounded-md text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
                placeholder="Enter URL to record..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && loadUrl()}
                disabled={busy}
              />
            </div>
            <button
              onClick={loadUrl}
              disabled={busy}
              className="h-8 px-3 text-xs font-medium bg-primary text-primary-foreground rounded-md hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              Load
            </button>
          </div>
        ) : (
          <div className="flex-1 ml-2 text-xs text-muted-foreground truncate">
            {hasStream ? `Sharing a ${sharedSurface}` : ""}
          </div>
        )}

        <div className="flex items-center gap-1.5 border-l pl-3 ml-2">
          {hasStream && recState !== "starting" &&
            (hasAudio ? (
              <div className="flex items-center gap-1.5 px-1" title="Shared audio level">
                <Volume2 className="w-3.5 h-3.5 text-muted-foreground" />
                <div className="w-12 h-1.5 rounded-full bg-secondary overflow-hidden">
                  <div
                    ref={meterBarRef}
                    className="h-full w-full origin-left bg-accent"
                    style={{ transform: "scaleX(0)" }}
                  />
                </div>
              </div>
            ) : (
              <div
                className="flex items-center gap-1 px-1 text-xs text-muted-foreground whitespace-nowrap"
                title="No audio is being shared"
              >
                <VolumeX className="w-3.5 h-3.5" /> No audio
              </div>
            ))}

          {(recState === "idle" || recState === "previewing") && (
            <button
              onClick={() => void (isPage ? recordPage() : recordTab())}
              disabled={!supported || (isPage ? !loadedUrl : recState !== "previewing")}
              className="h-8 px-3 text-xs font-medium bg-destructive text-destructive-foreground rounded-md hover:opacity-90 transition-opacity flex items-center gap-1.5 disabled:opacity-30"
            >
              <Circle className="w-3 h-3 fill-current" /> Record
            </button>
          )}
          {recState === "previewing" && (
            <button
              onClick={endShare}
              className="h-8 px-3 text-xs font-medium bg-secondary text-foreground border border-border rounded-md hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              Stop sharing
            </button>
          )}
          {recState === "starting" && (
            <button
              disabled
              className="h-8 px-3 text-xs font-medium bg-destructive text-destructive-foreground rounded-md flex items-center gap-1.5 opacity-60"
            >
              <Loader2 className="w-3 h-3 animate-spin" /> Starting…
            </button>
          )}
          {recState === "recording" && (
            <>
              <div className="flex items-center gap-1.5 px-2">
                <span className="w-2 h-2 rounded-full bg-destructive animate-pulse" />
                <span className="font-mono text-xs text-destructive">{formatTime(elapsed)}</span>
              </div>
              <button
                onClick={stopRecording}
                className="h-8 px-3 text-xs font-medium bg-foreground text-background rounded-md hover:opacity-90 transition-opacity flex items-center gap-1.5"
              >
                <Square className="w-3 h-3 fill-current" /> Stop
              </button>
            </>
          )}
          {result && !busy && (
            <a
              href={result.url}
              download={result.fileName}
              title={result.fileName}
              className="h-8 px-3 text-xs font-medium bg-accent text-accent-foreground rounded-md hover:opacity-90 transition-opacity flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" /> Save {result.ext.toUpperCase()} ({formatBytes(result.size)})
            </a>
          )}
        </div>
      </header>

      {/* Notices */}
      {notices.length > 0 && (
        <div className="border-b bg-card">
          {notices.map((n) => (
            <NoticeRow key={n.id} notice={n} onDismiss={() => dismissNotice(n.id)} />
          ))}
        </div>
      )}

      {/* Selection inputs: CSS px of the iframe area, or pixels of the shared source */}
      {showSelectionBar && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-1.5 border-b bg-card text-xs">
          <span className="text-muted-foreground font-medium">Selection:</span>
          {(["x", "y", "w", "h"] as const).map((k) => (
            <label key={k} className="flex items-center gap-1">
              <span className="text-muted-foreground font-mono uppercase">{k}</span>
              <input
                type="number"
                className="w-16 h-6 px-1.5 font-mono text-xs bg-secondary border border-border rounded text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                value={isNaN(activeSelection[k]) ? "" : activeSelection[k]}
                onChange={(e) => updateDim(k, e.target.value)}
                onBlur={handleBlur}
                disabled={!canEdit}
              />
            </label>
          ))}
          <button
            type="button"
            onClick={toggleLock}
            disabled={!canEdit}
            aria-pressed={Boolean(aspectLock)}
            aria-label={aspectLock ? `Shape locked to ${ratioLabel(aspectLock)}. Unlock` : "Lock the current shape"}
            title={
              aspectLock
                ? outputPreset
                  ? "Unlock the shape. The output switches to native size."
                  : "Unlock the shape"
                : "Keep this shape while resizing"
            }
            className={`h-6 px-1.5 flex items-center gap-1 rounded border font-mono transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
              aspectLock
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-secondary text-muted-foreground border-border hover:text-foreground"
            }`}
          >
            {aspectLock ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            {aspectLock ? ratioLabel(aspectLock) : null}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-muted-foreground">
              Output
              <select
                value={outputPreset?.label ?? "native"}
                onChange={(e) => chooseOutput(e.target.value)}
                disabled={!canEdit}
                className="h-6 pl-1.5 pr-1 font-mono text-xs bg-secondary border border-border rounded text-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
              >
                <option value="native">Native size</option>
                {PRESETS.map((p) => (
                  <option key={p.label} value={p.label} title={p.label}>
                    {p.width}×{p.height} ({ratioLabel(p.width / p.height)})
                  </option>
                ))}
              </select>
            </label>
            {upscale > UPSCALE_WARNING && (
              <span
                className="flex items-center gap-1 text-amber-500 whitespace-nowrap"
                title="The framed area has fewer pixels than the output, so the video will be enlarged and may look soft. Frame a bigger area or choose a smaller output."
              >
                <AlertTriangle className="w-3.5 h-3.5" /> Upscaled {upscale.toFixed(1)}×
              </span>
            )}
            {/* The hint gives way to the warning, so the bar stays on one row. */}
            <span className={`hidden ${upscale > UPSCALE_WARNING ? "" : "lg:inline"} text-muted-foreground`}>
              {isPage
                ? "Move with the tab. Clicks inside reach the page."
                : "Drag the box or its tab to move, edges to resize."}
            </span>
          </div>
        </div>
      )}

      {/* Main display area */}
      <div className="flex-1 relative overflow-hidden bg-background">
        {isPage ? (
          !loadedUrl ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground">
              <Monitor className="w-12 h-12 opacity-20" />
              <p className="text-sm">Enter a URL above to get started</p>
            </div>
          ) : (
            <div ref={containerRef} className="relative w-full h-full">
              {/*
                Element Capture target: only this wrapper and the iframe inside it end
                up in the video. It must form its own stacking context (isolate), and
                needs an opaque background because captured frames have no alpha.
                The overlay and recording outline are siblings, so they're excluded.
              */}
              <div ref={iframeWrapRef} className="absolute inset-0 isolate bg-white">
                <iframe
                  src={loadedUrl}
                  className="block w-full h-full border-0"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                  title="Target page"
                />
              </div>
              {recState === "idle" && (
                <SelectionOverlay
                  containerRef={containerRef}
                  selection={selection}
                  onSelectionChange={setSelection}
                  lockRatio={aspectLock}
                />
              )}
              {recState === "recording" && (
                <RecordingOutline
                  left={selection.x}
                  top={selection.y}
                  width={selection.w}
                  height={selection.h}
                />
              )}
            </div>
          )
        ) : (
          <div ref={stageRef} className="relative w-full h-full bg-secondary/30">
            {!hasStream && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
                <AppWindow className="w-12 h-12 opacity-20" />
                <p className="text-sm max-w-sm">
                  Share another tab or window to record it. Sites that won't load in the frame work
                  here, including ones you're signed in to.
                </p>
                <button
                  onClick={() => void chooseTab()}
                  disabled={busy || !supported}
                  className="h-8 px-3 text-xs font-medium bg-primary text-primary-foreground rounded-md hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  Choose tab or window
                </button>
              </div>
            )}
            {/* Always mounted, so the video can load while hidden; shown once the source size is known. */}
            <div
              ref={previewBoxRef}
              className={hasStream && box ? "absolute" : "hidden"}
              style={box ? { left: box.left, top: box.top, width: box.w, height: box.h } : undefined}
            >
              <video ref={previewVideoRef} className="block w-full h-full bg-black" muted playsInline />
              {recState === "previewing" && box && (
                <SelectionOverlay
                  containerRef={previewBoxRef}
                  selection={scaleRect(tabSelection, box.scale)}
                  onSelectionChange={handleTabOverlayChange}
                  sizeLabel={`${tabSelection.w} × ${tabSelection.h}`}
                  // The preview can't be clicked through to the shared tab, so drag from anywhere.
                  interiorDrag
                  // At least one source pixel per arrow press, even when the preview is enlarged.
                  step={Math.max(1, Math.ceil(box.scale))}
                  lockRatio={aspectLock}
                />
              )}
              {recState === "recording" && box && (
                <RecordingOutline
                  left={tabSelection.x * box.scale}
                  top={tabSelection.y * box.scale}
                  width={tabSelection.w * box.scale}
                  height={tabSelection.h * box.scale}
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Hidden elements for capture */}
      <video ref={captureVideoRef} className="hidden" muted playsInline />
      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
}

/** Marks the recorded area. Drawn just outside the crop, so it never appears in the video. */
function RecordingOutline({
  left,
  top,
  width,
  height,
}: {
  left: number;
  top: number;
  width: number;
  height: number;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-10 rounded-sm border-2 border-destructive"
      style={{
        left: left - FRAME_OUTSET,
        top: top - FRAME_OUTSET,
        width: width + FRAME_OUTSET * 2,
        height: height + FRAME_OUTSET * 2,
      }}
    />
  );
}

const NOTICE_TONE_CLASSES: Record<NoticeTone, string> = {
  info: "text-muted-foreground",
  warning: "text-amber-500",
  error: "text-destructive",
};

function NoticeRow({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  const Icon = notice.tone === "info" ? Info : AlertTriangle;
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2 px-4 py-1.5 text-xs ${NOTICE_TONE_CLASSES[notice.tone]}`}
    >
      <Icon className="w-3.5 h-3.5 mt-px shrink-0" />
      <p className="flex-1">{notice.text}</p>
      <button
        onClick={onDismiss}
        aria-label="Dismiss"
        className="shrink-0 opacity-60 hover:opacity-100 transition-opacity"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
