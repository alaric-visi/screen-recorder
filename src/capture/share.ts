// Asking the browser to share a tab, window or screen.

import { RecorderError } from "../core/errors";
import type { CaptureSource, FrameRate } from "../core/types";

export type Surface = "tab" | "window" | "screen";

export interface Share {
  stream: MediaStream;
  video: MediaStreamTrack;
  audio: MediaStreamTrack | undefined;
  /** Undefined where the browser doesn't say. */
  surface: Surface | undefined;
  /** Sound was asked for, but this device couldn't capture it. */
  audioFailed: boolean;
}

const SURFACES: Record<string, Surface> = { browser: "tab", window: "window", monitor: "screen" };

const AUDIO_CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

function shareOptions(source: CaptureSource, frameRate: FrameRate, withAudio: boolean) {
  return {
    video: {
      displaySurface: "browser", // opens the share dialog on the Tabs list
      frameRate: { ideal: frameRate },
      // Without explicit limits, Chrome can scale captures down to fit the screen size.
      width: { max: 3840 },
      height: { max: 2160 },
    },
    audio: withAudio && AUDIO_CONSTRAINTS,
    ...(source === "page"
      ? {
          preferCurrentTab: true,
          selfBrowserSurface: "include",
          // Hides "Share this tab instead", which would swap the source mid-take.
          surfaceSwitching: "exclude",
        }
      : {
          // Sharing this tab here would show a mirror of itself.
          selfBrowserSurface: "exclude",
          surfaceSwitching: "include",
          systemAudio: "include",
        }),
  };
}

// Conditional Focus (Chrome 109+). By default Chrome jumps to a tab the moment it's shared;
// staying here lets the user frame the shot first.
type CaptureController = { setFocusBehavior?: (behavior: string) => void };
const { CaptureController } = globalThis as { CaptureController?: new () => CaptureController };

async function getDisplayMedia(source: CaptureSource, frameRate: FrameRate, withAudio: boolean) {
  // A controller only works for one share, so each attempt gets its own.
  const controller = source === "tab" && CaptureController ? new CaptureController() : undefined;
  const options = { ...shareOptions(source, frameRate, withAudio), ...(controller && { controller }) };
  const stream = await navigator.mediaDevices.getDisplayMedia(options as DisplayMediaStreamOptions);
  try {
    controller?.setFocusBehavior?.("no-focus-change"); // only allowed straight after the share resolves
  } catch {
    // Not supported for this surface, such as a whole screen.
  }
  return stream;
}

/** Chrome rejects the whole share when it can't start audio, e.g. with no working audio device. */
const isAudioStartFailure = (err: unknown) =>
  err instanceof DOMException && err.name === "NotReadableError" && /audio/i.test(err.message);

/**
 * Opens the share dialog. If sound can't start, asks once more without it, so the user can still
 * record video. Resolves null if the user closes the dialog.
 */
export async function requestShare(source: CaptureSource, frameRate: FrameRate): Promise<Share | null> {
  let audioFailed = false;
  try {
    const stream = await getDisplayMedia(source, frameRate, true).catch((err) => {
      if (!isAudioStartFailure(err)) throw err;
      audioFailed = true;
      return getDisplayMedia(source, frameRate, false);
    });
    const [video] = stream.getVideoTracks();
    const [audio] = stream.getAudioTracks();
    const surface = SURFACES[video.getSettings().displaySurface ?? ""];
    return { stream, video, audio, surface, audioFailed };
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;
    if (err.name === "NotAllowedError" && /system/i.test(err.message)) {
      throw new RecorderError(
        "Your computer is blocking screen recording. Allow it for this browser in your system's privacy settings, then restart the browser."
      );
    }
    if (err.name === "NotAllowedError" || err.name === "AbortError") return null;
    throw err;
  }
}

export const stopTracks = (stream: MediaStream | null | undefined) =>
  stream?.getTracks().forEach((track) => track.stop());

/** Resolves true once the video has a frame to show, or false after `timeoutMs`. */
export function waitForVideoFrames(video: HTMLVideoElement, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = performance.now() + timeoutMs;
    const check = () => {
      if (video.videoWidth > 0 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) resolve(true);
      else if (performance.now() > deadline) resolve(false);
      else setTimeout(check, 16); // not requestAnimationFrame, which stops if this tab is hidden
    };
    check();
  });
}
