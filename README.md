# ScreenCap — Browser-Native Screen & Webpage Recorder

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6.0-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3.4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Zero Backend](https://img.shields.io/badge/Architecture-100%25_Client--Side-10B981)](#architecture--capture-pipeline)

A standalone, privacy-first, purely client-side React + TypeScript application for recording cropped regions of web pages, browser tabs, application windows, or displays directly to `.mp4` or `.webm` with audio—requiring **no browser extensions**, **no servers**, and **no external uploads**.

---

## Table of Contents

- [Key Capabilities](#key-capabilities)
- [Architecture & Capture Pipeline](#architecture--capture-pipeline)
- [Technical Deep Dive](#technical-deep-dive)
  - [1. Recorder State Machine](#1-recorder-state-machine)
  - [2. Capture Modes & Browser Media APIs](#2-capture-modes--browser-media-apis)
  - [3. Coordinate Systems & Dynamic Crop Math](#3-coordinate-systems--dynamic-crop-math)
  - [4. Off-Main-Thread Frame Pipeline](#4-off-main-thread-frame-pipeline)
  - [5. Interactive Selection Overlay & Aspect-Ratio Math](#5-interactive-selection-overlay--aspect-ratio-math)
  - [6. Audio Capture & Live Level Metering](#6-audio-capture--live-level-metering)
  - [7. Encoding, Bitrate Scaling & Export](#7-encoding-bitrate-scaling--export)
  - [8. Security & Sandboxing](#8-security--sandboxing)
- [Project Structure](#project-structure)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Browser Compatibility](#browser-compatibility)
- [Known Limitations](#known-limitations)
- [Roadmap](#roadmap)

---

## Key Capabilities

- **Two Capture Modes**
  - **Web page mode**: Loads any embeddable URL into a sandboxed `<iframe>`, lets you interact with the page through a click-through selection box, and records using **Element Capture** (`RestrictionTarget.fromElement`) with automatic fallback to full-viewport capture.
  - **Tab or window mode**: Shares any external tab, application window, or monitor via `getDisplayMedia`, renders a live scaled preview (`fitBox`), and records a pixel-anchored crop while you work in the target surface—bypassing `X-Frame-Options` / `CSP` restrictions and preserving authenticated sessions.
- **Interactive Framing & Output Presets**
  - Click-through interior (in Web page mode), 10px edge hit strips, 8 corner/edge resize handles, keyboard nudging (`Arrow` keys, `Shift` for 10× steps), and numeric `X / Y / W / H` inputs.
  - Output resolution presets (`16:9 HD` 1280×720, `16:9 Full HD` 1920×1080, `9:16 vertical` 1080×1920, `1:1 square` 1080×1080, `4:3` 1440×1080, or **Native size**).
  - Arbitrary or preset-driven **aspect-ratio lock** with automatic upscale warning (`> 1.1×`).
- **Background-Safe Off-Main-Thread Cropping**
  - Runs frame-by-frame cropping inside a dedicated ES Module Web Worker (`src/components/cropWorker.ts`) via `OffscreenCanvas`, `VideoFrame`, and Insertable Streams (`MediaStreamTrackProcessor` / `MediaStreamTrackGenerator`), ensuring recording continues smoothly when the recorder tab is backgrounded.
  - Falls back cleanly to a 30 fps `requestAnimationFrame` canvas loop on browsers without stream processing support.
- **Tab Audio Capture & Real-Time Metering**
  - Captures raw tab/system audio (`echoCancellation`, `noiseSuppression`, and `autoGainControl` disabled for clean fidelity) with automatic silent fallback if audio capture fails.
  - Includes a live Web Audio `AnalyserNode` RMS level meter (`-60 dB` to `0 dB`) active during both preview and recording.
- **Universal Playback Encoding**
  - Automatically prefers H.264 + AAC (`video/mp4;codecs=avc1,mp4a.40.2`) for out-of-the-box compatibility with QuickTime, macOS/Windows players, and NLEs, falling back to VP9/VP8 WebM.

---

## Architecture & Capture Pipeline

```mermaid
flowchart LR
  subgraph Sources["Capture Sources (getDisplayMedia)"]
    P["Web page mode\n(preferCurrentTab: true)"]
    T["Tab or window mode\n(selfBrowserSurface: exclude)"]
  end

  P --> EC{"Element Capture\n(Chrome 132+)?"}
  EC -- "Yes (frames arrive < 1.5s)" --> E["elementCrop()\nVisible wrapper intersection"]
  EC -- "No / watchdog timeout" --> V["viewportCrop()\nFull-tab offset mapping"]
  T --> S["Pixel-anchored CropRect\n(top-left source px)"]

  E --> FP
  V --> FP
  S --> FP

  subgraph Pipeline["Frame Pipeline (createFramePipeline)"]
    FP{"Worker + Stream\nAPIs available?"}
    FP -- "Chromium streams\nor Standard track" --> W["cropWorker.ts\nOffscreenCanvas + VideoFrame\n(Background-safe)"]
    FP -. "Fallback" .-> C["Canvas 2D rAF loop\n(Main thread, 30 fps)"]
  end

  W --> Track["Cropped Video Track\n(Fixed even W×H, ≤4K)"]
  C --> Track

  P -. "Tab Audio Track" .-> Mix["MediaStream\n(Cropped Video + Source Audio)"]
  T -. "Tab/System Audio" .-> Mix
  Track --> Mix

  Mix --> MR["MediaRecorder\n(MP4 H.264+AAC / WebM VP9+Opus)\n1s timeslice chunks"]
  MR --> Blob["In-Memory Blob\nDirect Download"]
```

For an even deeper narrative walkthrough and automated Playwright testing notes, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Technical Deep Dive

### 1. Recorder State Machine

The recorder transitions across four states defined by `RecState` in [src/components/types.ts](./src/components/types.ts):

| State | Meaning | Active Sources |
|-------|---------|----------------|
| `idle` | No active `MediaStream`; ready to load a URL or pick a surface. | `page`, `tab` |
| `starting` | Share dialog is open, or capture/pipeline/first-frame warm-up is running. Selection overlay is hidden so it never leaks into initial frames. | `page`, `tab` |
| `previewing` | Shared surface is live on the preview stage; user can frame the crop, adjust presets, check the audio meter, and record multiple takes without re-sharing. | `tab` only |
| `recording` | Frame pipeline and `MediaRecorder` are active; elapsed time updates in the header and `document.title` (`● MM:SS ...`). | `page`, `tab` |

- **Web page** transitions: `idle` → `starting` → `recording` → `idle`.
- **Tab or window** transitions: `idle` → `starting` → `previewing` → `starting` → `recording` → `previewing` (until **Stop sharing** or browser stop returns to `idle`).

### 2. Capture Modes & Browser Media APIs

All browser media orchestration lives in [src/components/capture.ts](./src/components/capture.ts):

- **High-Resolution Constraints**: Requests `width: { max: 3840 }`, `height: { max: 2160 }`, `frameRate: { ideal: 30 }`, and `displaySurface: "browser"` so Chromium does not prematurely downscale captures to logical viewport size.
- **Web Page Capture (`pageCaptureOptions`)**:
  - Sets `preferCurrentTab: true`, `selfBrowserSurface: "include"`, and `surfaceSwitching: "exclude"` (preventing mid-take tab switching that would invalidate crop coordinates).
  - Validates `track.getSettings().displaySurface === "browser"` so accidental window/monitor shares fail fast with a clear explanation.
- **Element Capture & Watchdog (`restrictToElement`, `waitForVideoFrames`)**:
  - Uses `RestrictionTarget.fromElement(iframeWrap)` and `track.restrictTo(target)` **before** attaching the track to `<video>` so no unrestricted frame is ever drawn.
  - Because Chromium can accept a restriction yet emit zero frames for ineligible elements, a 1.5-second watchdog (`PAGE_FIRST_FRAME_TIMEOUT_MS`) automatically calls `restrictTo(null)` and falls back to `viewport` mode.
- **Tab/Window Capture (`tabCaptureOptions` + Conditional Focus)**:
  - Sets `selfBrowserSurface: "exclude"`, `surfaceSwitching: "include"`, and `systemAudio: "include"`.
  - Uses `CaptureController.setFocusBehavior("no-focus-change")` immediately upon `getDisplayMedia` resolution (before any subsequent `await`) so Chrome stays on the recorder tab while the user frames the shot.
- **Audio Failure Recovery (`shareWithAudioFallback`)**:
  - If Chromium rejects `getDisplayMedia` with `NotReadableError` mentioning audio (e.g., missing/unavailable audio device), the recorder automatically retries once with `audio: false` and displays a warning rather than aborting.

### 3. Coordinate Systems & Dynamic Crop Math

Pure geometry and cropping helpers live in [src/components/crop.ts](./src/components/crop.ts) with zero DOM dependencies so both the main thread and `cropWorker.ts` share identical logic:

- **Dual `CropRect` Units**:
  - `"px"` (**Tab or window**): Source-pixel coordinates anchored to the top-left of the shared surface. If the shared tab/window resizes mid-take, content remains anchored without shifting or stretching; out-of-bounds areas render black.
  - `"fraction"` (**Web page**): Normalized `0..1` coordinates relative to the captured frame dimensions, recalculated whenever layout shifts occur.
- **Visible-Intersection Element Cropping (`elementCrop`)**:
  - Element Capture emits frames containing *only* the portion of the target wrapper currently inside the browser viewport. `elementCrop` computes the intersection of `wrap.getBoundingClientRect()` with `[0, window.innerWidth] × [0, window.innerHeight]` and maps the user's selection relative to that visible slice.
- **Layout Stability During Recording**:
  1. Notices are rendered first (since they alter vertical layout), followed by `nextPaint()`.
  2. `revealSelection()` injects a temporary marker with `scrollMargin: "16px"` and calls `scrollIntoView({ block: "nearest", inline: "nearest" })` so Chrome's sharing banner doesn't push the crop off-screen.
  3. `lockPageScroll()` sets `overflow: hidden` with `scrollbar-gutter: stable` on `<html>` to freeze outer scrolling without horizontal layout shift (scrolling *inside* the framed page remains unaffected).
  4. `trackCrop()` listens to `resize`, capture-phase `scroll`, `visualViewport.resize`, and a `200ms` safety interval, deduplicating unchanged rects via `sameRect()` before messaging the worker.
- **Zero-Distortion Cropping (`drawCropped`)**:
  - Clips the requested source rectangle against `[0, frameW] × [0, frameH]` and draws only the valid intersection into the exact corresponding sub-rectangle of the fixed output canvas, filling out-of-bounds regions with `#000`. The recorded aspect ratio never squashes or drifts.

### 4. Off-Main-Thread Frame Pipeline

`createFramePipeline` in [src/components/capture.ts](./src/components/capture.ts) selects the best available execution tier:

1. **Chromium Worker Pipeline (`start-streams`)**: Instantiates `MediaStreamTrackProcessor` and `MediaStreamTrackGenerator` on the main thread and transfers `readable` and `writable` streams into `cropWorker.ts`.
2. **Standard Worker Pipeline (`start-track`)**: When the worker reports worker-scope `MediaStreamTrackProcessor` and `VideoTrackGenerator`, clones the source track, transfers the clone to the worker, and receives the generated output `MediaStreamTrack` back.
3. **Canvas 2D Fallback (`canvasPipeline`)**: If workers or Insertable Streams are unavailable (or worker startup exceeds the 3-second `WORKER_READY_TIMEOUT_MS`), falls back to a 30 fps `requestAnimationFrame` loop drawing into a hidden `<canvas>` and exporting via `canvas.captureStream(30)`.

Inside [src/components/cropWorker.ts](./src/components/cropWorker.ts):
- Pipes frames through a `TransformStream<CapturedFrame, CapturedFrame>` backed by `OffscreenCanvas` (`alpha: false`).
- Enforces strictly monotonic microsecond timestamps (`ts <= lastTimestamp` advances by `+1000 µs`) to keep hardware encoders happy.
- Always invokes `frame.close()` in a `finally` block so capture buffer pools never exhaust or stall.
- On stop, the main thread terminates the worker *before* stopping the output track so normal teardown never triggers false error callbacks.

### 5. Interactive Selection Overlay & Aspect-Ratio Math

[src/components/SelectionOverlay.tsx](./src/components/SelectionOverlay.tsx) implements an accessible, precision framing widget:

- **Click-Through vs. Interior Drag**: Uses `pointer-events: none` on the interior in Web page mode so users can click buttons, scroll, or interact with the embedded site while framing. Switches to `interiorDrag={true}` on the static Tab/window preview.
- **Hit Targets & Drag Shield**:
  - Four invisible 10px edge strips (`EDGE_HIT = 10`) centered on the 2px border allow resizing without hunting for tiny handles.
  - Eight corner/edge button handles plus a movable size-badge tab that flips inside the box when `selection.y < 28px` (`TAB_FLIP_Y`).
  - While dragging, mounts a full-container transparent shield (`z-[9]`) and calls `setPointerCapture` so cross-origin `<iframe>`s cannot swallow pointer events.
- **Aspect-Ratio Lock (`lockedResize`)**:
  - Edge drags anchor the opposite axis around its center and clamp smoothly inside container bounds.
  - Corner drags anchor the opposite corner and let whichever axis moved further drive the locked dimension.
  - Numeric width/height inputs dynamically mirror each other when locked, and `normalizeSelection` preserves the ratio on blur and window resize.
- **Upscaling Detection**: Warns when the output resolution exceeds the captured pixel dimensions by more than `1.1×` (accounting for `window.devicePixelRatio` in Web page mode and exact video pixels in Tab/window mode).

### 6. Audio Capture & Live Level Metering

- Requests `echoCancellation: false`, `noiseSuppression: false`, and `autoGainControl: false` to preserve original media/application audio.
- Attaches the source audio track directly alongside the cropped video track in `new MediaStream([pipeline.track, audioTrack])`. Because the original source video track is not passed to `MediaRecorder`, stopping a take never terminates the browser share.
- `startMeter` creates an `AudioContext` + `AnalyserNode` (`fftSize = 1024`), computes RMS dB (`20 * log10(rms)` mapped over `-60..0 dB` with `0.9` exponential decay), and drives a GPU-composited `scaleX()` bar—deliberately **not** connected to `audioCtx.destination` to prevent audio echo.

### 7. Encoding, Bitrate Scaling & Export

- **Codec Selection (`MIME_CANDIDATES`)**:
  ```ts
  const MIME_CANDIDATES = [
    "video/mp4;codecs=avc1,mp4a.40.2", // H.264 + AAC
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  ```
  Explicitly specifying `mp4a.40.2` prevents Chromium from muxing Opus into an MP4 container, which plays back as silence in QuickTime and many native editors.
- **Output Dimensions (`computeOutputSize`)**:
  - Fixed for the entire recording take. Presets output exact even dimensions; Native mode uses captured pixel size capped at 4K (`3840 × 2160`), preserving the selection's aspect ratio and rounding to even numbers (`even()`) for video encoders.
- **Adaptive Bitrate (`buildRecorderSettings`)**:
  - Video: `clamp(round(w * h * 30 * 0.08), 2.5 Mbps, 25 Mbps)` (~0.08 bits/pixel/frame for sharp UI text without excessive file sizes).
  - Audio: `192 kbps`.
- **Chunking & Memory Hygiene**:
  - Collects chunks every `1000ms`, generates timestamped filenames (`<host>-YYYY-MM-DD-HHMM.mp4` or `<surface>-recording-YYYY-MM-DD-HHMM.mp4`), and revokes previous object URLs via `URL.revokeObjectURL` on replacement or unmount.

### 8. Security & Sandboxing

- **Iframe Sandbox**: Web page mode mounts URLs with:
  ```html
  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
  ```
- **Same-Origin Protection**: Loading a URL matching `window.location.origin` is explicitly blocked, because combining `allow-scripts` + `allow-same-origin` on a same-origin document would allow it to strip its own sandbox.
- **Secure Context Requirement**: `navigator.mediaDevices.getDisplayMedia` requires `https://` or `localhost`. If this app is embedded inside another iframe, the host iframe must grant `allow="display-capture"`.

---

## Project Structure

```text
screen-recorder/
├── index.html                        # Entry HTML (dark theme, metadata)
├── package.json                      # Dependencies & npm scripts
├── vite.config.ts                    # Vite config with ES module worker format
├── tsconfig.json                     # Strict TypeScript config (ES2022 + DOM + WebWorker)
├── tailwind.config.js                # Tailwind theme tokens & Geist / JetBrains Mono fonts
├── ARCHITECTURE.md                   # Extended architectural notes & Playwright E2E guide
└── src/
    ├── main.tsx                      # React root mount & variable font imports
    ├── App.tsx                       # Full-viewport application shell
    ├── index.css                     # Tailwind directives & HSL design tokens
    └── components/
        ├── ScreenRecorder.tsx        # Main UI, state machine, MediaRecorder & audio meter
        ├── SelectionOverlay.tsx      # Interactive crop box, handles, edge strips & keyboard UX
        ├── capture.ts                # getDisplayMedia options, Element Capture, focus & pipeline
        ├── crop.ts                   # Pure geometry, aspect-ratio, fitBox & drawCropped helpers
        ├── cropWorker.ts             # Dedicated Web Worker for OffscreenCanvas frame cropping
        └── types.ts                  # Shared TypeScript interfaces & worker message protocol
```

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | React 18.3, TypeScript 5.7 |
| Build Tool | Vite 6.0 (`worker.format: "es"`) |
| Styling & Icons | Tailwind CSS 3.4, `lucide-react`, `@fontsource-variable/geist`, `@fontsource-variable/jetbrains-mono` |
| Browser Media APIs | Screen Capture API (`getDisplayMedia`), Element Capture (`RestrictionTarget`), Conditional Focus (`CaptureController`), Insertable Streams (`MediaStreamTrackProcessor` / `MediaStreamTrackGenerator`), WebCodecs (`VideoFrame`), `OffscreenCanvas`, Web Audio API (`AnalyserNode`), `MediaRecorder` |

---

## Getting Started

### Prerequisites

- **Node.js** 18+ and **npm**
- Desktop **Google Chrome** or **Microsoft Edge** (Chrome 132+ recommended for Element Capture)

### Installation & Local Development

```bash
git clone https://github.com/alaric-visi/screen-recorder.git
cd screen-recorder
npm install
npm run dev
```

Open the local URL printed by Vite (e.g. `http://localhost:5173`).

### Available Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start the Vite development server with HMR |
| `npm run build` | Type-check (`tsc --noEmit`) and build production bundle into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Run strict TypeScript type checking without emitting files |

---

## Browser Compatibility

| Feature | Chrome / Edge 132+ | Chrome / Edge 109–131 | Firefox / Safari |
|---------|--------------------|-----------------------|------------------|
| Web page capture (Element Capture) | ✅ Native | ⚠️ Viewport fallback | ⚠️ Limited |
| Tab / window capture | ✅ Full support | ✅ Full support | ⚠️ Limited (no single-tab audio) |
| Tab audio capture | ✅ Full support | ✅ Full support | ❌ Unsupported |
| Background-safe worker cropping | ✅ Chromium streams | ✅ Chromium streams | ⚠️ Canvas fallback / untested standard API |
| MP4 (H.264 + AAC) recording | ✅ Supported | ✅ Supported | ⚠️ WebM fallback |

---

## Known Limitations

- **Sites blocking iframe embedding**: Pages sending `X-Frame-Options: DENY` or restrictive `Content-Security-Policy: frame-ancestors` cannot load in Web page mode—use **Tab or window** mode instead.
- **Cross-origin URL bar sync**: Navigating links inside a cross-origin iframe does not update the recorder's URL input due to browser security boundaries.
- **On-screen requirement (Web page mode)**: Captured frames only contain the visible portion of the viewport; scrolling the selection out of view during capture records the hidden area as black.
- **In-memory recording buffer**: Recorded chunks accumulate in memory until saved; very long high-bitrate recordings consume significant RAM.

---

## Roadmap

- [ ] **Microphone narration**: Mix microphone audio with tab audio via Web Audio `GainNode`s → `MediaStreamAudioDestinationNode` with independent level controls.
- [ ] **Pre-roll countdown**: Optional 3–2–1 countdown before recording begins.
- [ ] **Quality controls**: UI controls for target frame rate and bitrate (supported by `RecorderSettings`).
- [ ] **Pause & resume**: `MediaRecorder.pause()` / `resume()` with synchronized elapsed timer.
- [ ] **In-browser review & trimming**: Playback preview with trim handles and GIF export.
- [ ] **OPFS / IndexedDB chunk streaming**: Stream chunks to disk during recording for crash-safe long sessions.
