import type { FrameRate, Preset, Quality, Size } from "./types";

/** Output sizes. Choosing one frames the largest area of its shape and locks the shape. */
export const PRESETS: Preset[] = [
  { label: "HD", width: 1280, height: 720 },
  { label: "Full HD", width: 1920, height: 1080 },
  { label: "Vertical", width: 1080, height: 1920 },
  { label: "Square", width: 1080, height: 1080 },
  { label: "Classic", width: 1440, height: 1080 },
];

/** Bits per pixel per frame. 0.08 keeps small text sharp without huge files. */
const BITS_PER_PIXEL: Record<Quality, number> = { low: 0.04, standard: 0.08, high: 0.14 };

export const AUDIO_BITRATE = 192_000;

export function videoBitrate(out: Size, fps: FrameRate, quality: Quality) {
  const wanted = Math.round(out.w * out.h * fps * BITS_PER_PIXEL[quality]);
  return Math.min(40_000_000, Math.max(1_500_000, wanted));
}

/**
 * Output formats, best first. Naming the audio codec matters: given plain "video/mp4", Chrome can
 * put Opus audio in the MP4, which QuickTime, Photos and many editors play back as silence.
 */
export const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1,mp4a.40.2", // H.264 + AAC, plays everywhere
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];
