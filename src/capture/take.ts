// One take: from a live share to a finished file. Owns everything that has to be released afterwards.

import { AUDIO_BITRATE, MIME_CANDIDATES, videoBitrate } from "../core/encoding";
import { computeOutputSize } from "../core/geometry";
import { createStopwatch } from "../core/stopwatch";
import type { CropRect, FrameRate, Preset, Quality, Recording } from "../core/types";
import { mixAudio } from "./audio";
import { trackCrop } from "./page-crop";
import { createFramePipeline } from "./pipeline";

export interface TakeOptions {
  /** A <video> already playing the shared stream. */
  video: HTMLVideoElement;
  videoTrack: MediaStreamTrack;
  audioTracks: MediaStreamTrack[];
  crop: CropRect;
  /** Re-read when the layout changes, so the crop follows what's on screen. */
  readCrop?: () => CropRect | null;
  /** The selection's width ÷ height; fixes the shape of the output. */
  aspect: number;
  preset: Preset | null;
  frameRate: FrameRate;
  quality: Quality;
  /** Called if processing or encoding fails mid-take. The take still has to be stopped. */
  onFail: (message: string) => void;
}

export interface ActiveTake {
  /** False when frames are cropped on this page, which pauses while the tab is hidden. */
  runsInBackground: boolean;
  seconds: () => number;
  /** Returns true if the take is now paused. */
  togglePause: () => boolean;
  /** Ends the take. Resolves null if nothing was recorded. The share itself keeps running. */
  stop: () => Promise<Recording | null>;
}

export async function startTake(opts: TakeOptions): Promise<ActiveTake> {
  const { video, frameRate, quality } = opts;
  const output = computeOutputSize(opts.crop, video.videoWidth, video.videoHeight, opts.preset, opts.aspect);
  const pipeline = await createFramePipeline({
    sourceTrack: opts.videoTrack,
    video,
    output,
    crop: opts.crop,
    frameRate,
    onError: () => opts.onFail("Video processing stopped unexpectedly, so recording stopped. Record again."),
  });
  const sound = mixAudio(opts.audioTracks);
  const release = () => {
    pipeline.stop();
    sound.close();
  };

  let recorder: MediaRecorder;
  const chunks: Blob[] = [];
  let finished: Promise<unknown>;
  try {
    // Never the source video track itself, so stopping the take doesn't end the share.
    recorder = new MediaRecorder(new MediaStream(sound.track ? [pipeline.track, sound.track] : [pipeline.track]), {
      mimeType: MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type)),
      audioBitsPerSecond: AUDIO_BITRATE,
      videoBitsPerSecond: videoBitrate(output, frameRate, quality),
    });
    finished = new Promise((resolve) => recorder.addEventListener("stop", resolve, { once: true }));
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () =>
      opts.onFail("The browser's video encoder failed, so recording stopped. Try a smaller frame or output size.");
    recorder.start(1000);
  } catch (err) {
    release();
    throw err;
  }

  const stopTracking = opts.readCrop && trackCrop(opts.readCrop, pipeline.setCrop);
  const watch = createStopwatch();

  return {
    runsInBackground: pipeline.kind === "worker",
    seconds: watch.seconds,
    togglePause() {
      if (recorder.state === "recording") {
        recorder.pause();
        watch.pause();
      } else if (recorder.state === "paused") {
        recorder.resume();
        watch.resume();
      }
      return recorder.state === "paused";
    },
    async stop() {
      watch.pause();
      stopTracking?.();
      if (recorder.state !== "inactive") recorder.stop(); // flushes the last chunk
      release();
      await finished;
      if (chunks.length === 0) return null;
      const type = recorder.mimeType || "video/webm";
      return {
        blob: new Blob(chunks, { type }),
        ext: type.includes("mp4") ? "mp4" : "webm",
        seconds: watch.seconds(),
        size: output,
      };
    },
  };
}
