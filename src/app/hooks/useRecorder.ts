import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { readPageCrop, startPageCapture } from "../../capture/page-crop";
import { requestShare, stopTracks, waitForVideoFrames } from "../../capture/share";
import type { Share } from "../../capture/share";
import { startTake } from "../../capture/take";
import type { ActiveTake } from "../../capture/take";
import { RecorderError, fail } from "../../core/errors";
import { normalizeSelection } from "../../core/geometry";
import { hostLabel } from "../../core/page-url";
import { isRolling } from "../../core/types";
import type { CaptureSource, Phase, Recording, Size } from "../../core/types";
import { MESSAGES } from "../messages";
import { useFraming } from "./useFraming";
import type { NoticeActions } from "./useNotices";
import type { Settings } from "./useSettings";

const TAB_FIRST_FRAME_TIMEOUT_MS = 3000;
/** Long enough for the countdown to leave the screen, and the captured frames, before recording. */
const SETTLE_MS = 150;

interface RecorderOptions {
  source: CaptureSource;
  /** The address loaded in the frame, for the file name. */
  pageUrl: string;
  /** The size of the area the page is shown in. */
  pageSize: Size;
  settings: Settings;
  micTrack: MediaStreamTrack | null;
  notices: NoticeActions;
  /** The element around the page's iframe: the only thing Element Capture records. */
  pageWrapRef: RefObject<HTMLElement>;
  previewRef: RefObject<HTMLVideoElement>;
  onRecorded: (recording: Recording, namePrefix: string) => void;
}

/** Resolves after `ms`, or rejects as soon as `signal` aborts. */
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function describeError(err: unknown) {
  if (err instanceof RecorderError) return err.message;
  if (err instanceof DOMException && err.name === "NotSupportedError") return MESSAGES.unsupportedFormat;
  const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
  return `Recording couldn't start${detail}. Try again.`;
}

/**
 * Runs the capture: share, preview, countdown, record, stop.
 *
 * Starting something is an "attempt" with an AbortSignal. Whatever interrupts it (cancelling,
 * the browser's own Stop sharing button, leaving the page) aborts the signal and cleans up, so
 * the attempt itself only has to stop.
 */
export function useRecorder(options: RecorderOptions) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [share, setShare] = useState<Share | null>(null);
  const [sourceSize, setSourceSize] = useState<Size>({ w: 0, h: 0 });
  const [countdown, setCountdown] = useState(0);

  // One frame per source: page pixels for a web page, captured pixels for a shared tab.
  const pageFrame = useFraming(options.pageSize, isRolling(phase));
  const tabFrame = useFraming(sourceSize, isRolling(phase));
  const frame = options.source === "page" ? pageFrame : tabFrame;

  // Read at the moment they're needed, so a slow share dialog never leaves stale values behind.
  const latest = useRef({ ...options, frame });
  latest.current = { ...options, frame };
  const shareRef = useRef<Share | null>(null);
  const takeRef = useRef<ActiveTake | null>(null);
  const attemptRef = useRef<AbortController | null>(null);
  const pageVideoRef = useRef<HTMLVideoElement | null>(null);

  // ── Ending things ──

  const endShare = useCallback(() => {
    attemptRef.current?.abort();
    attemptRef.current = null;
    stopTracks(shareRef.current?.stream);
    shareRef.current = null;
    if (pageVideoRef.current) pageVideoRef.current.srcObject = null;
    if (latest.current.previewRef.current) latest.current.previewRef.current.srcObject = null;
    setShare(null);
    setPhase("idle");
  }, []);

  /** Back to where the next take can start: a shared tab stays shared, a page doesn't. */
  const settle = useCallback(() => {
    if (latest.current.source === "tab" && shareRef.current) setPhase("previewing");
    else endShare();
  }, [endShare]);

  const finishTake = useCallback(async () => {
    const take = takeRef.current;
    if (!take) return;
    takeRef.current = null;
    const { source, pageUrl, notices, onRecorded } = latest.current;
    const prefix = source === "page" ? hostLabel(pageUrl) : `${shareRef.current?.surface ?? "tab"}-recording`;
    notices.dismiss("rolling");
    const saving = take.stop();
    settle();
    const recording = await saving;
    if (recording) onRecorded(recording, prefix);
    else notices.show("error", "error", MESSAGES.empty);
  }, [settle]);

  /** Stops the take, if there is one, then the share. */
  const stopSharing = useCallback(() => {
    void finishTake();
    endShare();
  }, [finishTake, endShare]);

  // ── Starting things ──

  const attempt = useCallback(
    async (work: (signal: AbortSignal) => Promise<void>) => {
      if (attemptRef.current || takeRef.current) return;
      const controller = new AbortController();
      attemptRef.current = controller;
      try {
        await work(controller.signal);
      } catch (err) {
        if (controller.signal.aborted) return;
        latest.current.notices.show("error", "error", describeError(err));
        settle();
      } finally {
        if (attemptRef.current === controller) attemptRef.current = null;
      }
    },
    [settle]
  );

  /** Opens the share dialog and takes ownership of the result. Null if the user closed it. */
  const openShare = useCallback(
    async (signal: AbortSignal) => {
      const { source, settings, notices } = latest.current;
      notices.clear();
      notices.show("share-tip", "info", source === "page" ? MESSAGES.pageShareTip : MESSAGES.tabShareTip);
      setPhase("starting");
      const next = await requestShare(source, settings.frameRate).finally(() => notices.dismiss("share-tip"));
      if (signal.aborted) stopTracks(next?.stream);
      signal.throwIfAborted();
      if (!next) {
        setPhase("idle");
        return null;
      }
      shareRef.current = next;
      setShare(next);
      next.video.addEventListener("ended", () => {
        if (shareRef.current === next) stopSharing();
      });
      if (next.audioFailed) notices.show("no-audio", "warning", MESSAGES.audioFailed);
      else if (!next.audio) {
        notices.show("no-audio", "warning", source === "page" ? MESSAGES.pageNoAudio : MESSAGES.tabNoAudio);
      }
      return next;
    },
    [stopSharing]
  );

  const runCountdown = useCallback(async (signal: AbortSignal) => {
    const { countdown: seconds } = latest.current.settings;
    if (seconds > 0) {
      setPhase("countdown");
      for (let left = seconds; left > 0; left--) {
        setCountdown(left);
        await wait(1000, signal);
      }
    }
    setPhase("starting"); // takes the countdown and the selection handles off the screen
    await wait(SETTLE_MS, signal);
  }, []);

  const roll = useCallback(
    async (
      signal: AbortSignal,
      current: Share,
      framing: Pick<Parameters<typeof startTake>[0], "video" | "crop" | "readCrop" | "aspect">
    ) => {
      const { settings, frame, micTrack, notices } = latest.current;
      const take = await startTake({
        ...framing,
        videoTrack: current.video,
        audioTracks: [current.audio, micTrack].filter((track) => track != null),
        preset: frame.preset,
        frameRate: settings.frameRate,
        quality: settings.quality,
        onFail: (message) => {
          notices.show("error", "error", message);
          void finishTake();
        },
      });
      if (signal.aborted) void take.stop();
      signal.throwIfAborted();
      takeRef.current = take;
      setPhase("recording");
      return take;
    },
    [finishTake]
  );

  /** "Web page" source: share this tab, then record the framed part of the page. */
  const recordPage = useCallback(
    () =>
      attempt(async (signal) => {
        const current = await openShare(signal);
        if (!current) return;
        if (current.surface && current.surface !== "tab") fail(MESSAGES.wrongSurface);
        const { pageWrapRef, notices } = latest.current;
        const wrap = pageWrapRef.current;
        if (!wrap) return endShare();

        const video = (pageVideoRef.current ??= Object.assign(document.createElement("video"), {
          muted: true,
          playsInline: true,
        }));
        const mode = await startPageCapture(current.stream, current.video, wrap, video);
        signal.throwIfAborted();
        if (mode === "viewport") notices.show("viewport", "info", MESSAGES.viewport);
        await runCountdown(signal);

        // Notices and the browser's sharing bar have made the page shorter by now. Fit the frame to
        // what's left, or its bottom edge would record as black.
        const { frame } = latest.current;
        const sel = normalizeSelection(frame.selection, { w: wrap.clientWidth, h: wrap.clientHeight }, frame.ratio);
        frame.select(sel);
        const readCrop = () => readPageCrop(mode, wrap, sel);
        const crop = readCrop() ?? fail(MESSAGES.noFrames);
        await roll(signal, current, { video, crop, readCrop, aspect: sel.w / sel.h });
      }),
    [attempt, openShare, endShare, runCountdown, roll]
  );

  /** "Tab or window" source: share something else and show it, ready for framing. */
  const chooseTab = useCallback(
    () =>
      attempt(async (signal) => {
        const video = latest.current.previewRef.current;
        const current = video && (await openShare(signal));
        if (!current) return;
        video.srcObject = current.stream;
        video.play().catch(() => {});
        const ready = await waitForVideoFrames(video, TAB_FIRST_FRAME_TIMEOUT_MS);
        signal.throwIfAborted();
        if (!ready) {
          endShare();
          latest.current.notices.show("error", "error", MESSAGES.noFrames);
          return;
        }
        const size = { w: video.videoWidth, h: video.videoHeight };
        setSourceSize(size);
        latest.current.frame.reset(size);
        setPhase("previewing");
      }),
    [attempt, openShare, endShare]
  );

  const recordTab = useCallback(
    () =>
      attempt(async (signal) => {
        const current = shareRef.current;
        const video = latest.current.previewRef.current;
        if (!current || !video) return;
        const { settings, notices } = latest.current;
        notices.dismiss("error");
        // The frame rate may have been changed since the tab was shared.
        await current.video
          .applyConstraints({ ...current.video.getConstraints(), frameRate: { ideal: settings.frameRate } })
          .catch(() => {});
        await runCountdown(signal);
        // Anchored in source pixels: a resized window keeps its content at the top-left, so the
        // same content stays in frame.
        const { selection } = latest.current.frame;
        const take = await roll(signal, current, {
          video,
          crop: { unit: "px", ...selection },
          aspect: selection.w / selection.h,
        });
        if (take.runsInBackground) notices.show("rolling", "info", MESSAGES.tabRecording);
        else notices.show("rolling", "warning", MESSAGES.tabCanvasFallback);
      }),
    [attempt, runCountdown, roll]
  );

  // ── During a take ──

  const togglePause = useCallback(() => {
    if (takeRef.current) setPhase(takeRef.current.togglePause() ? "paused" : "recording");
  }, []);

  const cancelCountdown = useCallback(() => {
    attemptRef.current?.abort();
    attemptRef.current = null;
    settle();
  }, [settle]);

  const elapsed = useCallback(() => takeRef.current?.seconds() ?? 0, []);

  // The shared tab or window can change size, e.g. when its window is resized.
  useEffect(() => {
    const video = options.previewRef.current;
    if (!video || !share) return;
    const onResize = () => {
      if (video.videoWidth > 0) setSourceSize({ w: video.videoWidth, h: video.videoHeight });
    };
    video.addEventListener("resize", onResize);
    return () => video.removeEventListener("resize", onResize);
  }, [share, options.previewRef]);

  // Leaving the page: release the capture, or the browser's sharing bar stays on.
  useEffect(
    () => () => {
      void takeRef.current?.stop();
      takeRef.current = null;
      endShare();
    },
    [endShare]
  );

  return {
    phase,
    frame,
    share,
    sourceSize,
    countdown,
    elapsed,
    record: options.source === "page" ? recordPage : recordTab,
    chooseTab,
    stop: finishTake,
    stopSharing,
    togglePause,
    cancelCountdown,
  };
}

export type Recorder = ReturnType<typeof useRecorder>;
