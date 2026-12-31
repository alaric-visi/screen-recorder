# Web Screen Recorder

A browser-native React + TypeScript tool for recording a framed region of a webpage, or of any other tab or window, to video (`.mp4` or `.webm`) with sound. There are no browser extensions and no servers: everything runs in the browser.

It records from two sources:

- **Web page:** load a URL in the built-in frame, drag a box over the part you want, and record it.
- **Tab or window:** share any other tab, window or screen, frame the shot on a live preview, and record while you work in that tab. This covers sites that refuse to load in a frame and pages you're signed in to.

**Browser support:** desktop Chrome and Edge. The cleanest Web page capture (Element Capture) needs Chrome 132 or later; older versions fall back automatically. Other browsers can't share a single tab or capture tab audio, so recording is limited there.

---

## 🚀 Quick start

### Add it to a project

You need React 18 or 19, TypeScript, `lucide-react`, and Tailwind CSS with shadcn/ui-style colour tokens (`background`, `card`, `foreground`, `primary`, `secondary`, `accent`, `destructive`, `muted-foreground`, `border`, `ring`).

1. Copy the nine files into one folder. There are no subfolders.
2. Make sure Tailwind's `content` setting scans that folder.
3. Render `ScreenRecorderPage` on a route, or render `ScreenRecorder` inside any container with a fixed height.
4. `ScreenRecorderPage` expects a background image at `/hero-bg.png`.

Screen capture only works on HTTPS or `localhost`. If the recorder itself is embedded in an iframe, that iframe needs `allow="display-capture"`.

**About the worker:** `capture.ts` starts `cropWorker.ts` with `new Worker(new URL("./cropWorker.ts", import.meta.url), { type: "module" })`. Vite, webpack 5, Next.js and Parcel all recognise this pattern and emit the worker as its own file. If your bundler doesn't, the recorder still works but falls back to cropping on the main thread, which pauses whenever the recorder's tab is in the background.

### Record a web page

1. Make sure **Web page** is selected, enter a URL and press **Load**.
2. Frame the shot. Move the box by dragging the tab that shows its size, and resize it by dragging any edge or corner, or type exact values. Clicks inside the box reach the page, so you can set up the page while framing it.
   - For a fixed size, pick one from the **Output** menu: 1280×720 or 1920×1080 (16:9), 1080×1920 (9:16, vertical), 1080×1080 (1:1) or 1440×1080 (4:3). The box takes that shape and keeps it while you resize.
   - To keep any shape without a fixed output size, press the lock button next to the size boxes.
3. Press **Record**. In the share dialog, choose this tab and keep **Also share tab audio** switched on.
4. Use the page as normal. A red outline marks the recorded area, and the meter in the header shows the audio level.
5. Press **Stop** (or the browser's own **Stop sharing**), then **Save**.

### Record another tab or window

1. Select **Tab or window** and press **Choose tab or window**.
2. Pick what to share. To include sound, pick a tab and keep **Also share tab audio** switched on.
3. The shared tab appears as a preview. Drag the box (from inside, or by its tab) to frame the shot; the numbers are in the shared tab's own pixels. The Output menu and lock work the same way as for a web page.
4. Press **Record**, then switch to the shared tab and use it. Recording carries on in the background, and the elapsed time shows in this tab's title.
5. Come back and press **Stop**, then **Save**. The tab stays shared, so you can record another take straight away; press **Stop sharing** when you're done.

---

## 📁 File structure

| File | Purpose |
|------|---------|
| `ScreenRecorderPage.tsx` | Page wrapper: hero backdrop, header, back link and the recorder card |
| `ScreenRecorder.tsx` | The recorder UI and its state: source switch, URL loading, iframe, tab preview, selection, recording flow, audio meter and notices |
| `capture.ts` | Main-thread capture code: share-dialog options, Element Capture, focus control, crop readers, encoder settings, and the frame pipeline (worker or canvas) |
| `cropWorker.ts` | Web Worker that crops each video frame off the main thread |
| `crop.ts` | Pure geometry and drawing helpers, shared by the main thread and the worker |
| `SelectionOverlay.tsx` | The selection box: click-through inside, a move tab showing the size, resizable from any edge or corner with an optional shape lock, and keyboard control |
| `types.ts` | Shared types, including `CaptureSource`, `RecState`, `CropRect`, `PipelineKind` and the worker message types |
| `ui.tsx` | Portable helpers: `cn`, `BackToTools`, and a no-op `Toaster` placeholder for the host site |
| `README.md` | This guide |

---

## ⚙️ How it works

The recorder moves through four states:

- `idle`: nothing is shared.
- `starting`: the share dialog is open, or capture is warming up.
- `previewing`: the Tab or window source is shared and you're framing the shot.
- `recording`.

The Web page source goes straight from `starting` to `recording`, and back to `idle` when you stop. The Tab or window source returns to `previewing` after each take.

```mermaid
flowchart LR
  P["Web page: share this tab"] --> EC{"Element Capture works?"}
  EC -- yes --> E["Frames show only the iframe wrapper"]
  EC -- "no, or no frames" --> V["Frames show the whole tab"]
  T["Tab or window: share another surface"] --> S["Frames show the shared surface"]
  E --> FP["Frame pipeline: crop + scale to a fixed size"]
  V --> FP
  S --> FP
  FP -- "worker (keeps running in background tabs)" --> R["Recording stream"]
  FP -. "canvas fallback" .-> R
  P -- "tab audio" --> R
  T -- "tab audio" --> R
  R --> M["MediaRecorder (MP4 or WebM)"] --> B["Blob, then Save"]
```

### 1. Page display and sandboxing (Web page source)

The target page loads in an iframe inside its own wrapper div:

```tsx
<div ref={iframeWrapRef} className="absolute inset-0 isolate bg-white">
  <iframe
    src={loadedUrl}
    sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
    allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
    title="Target page"
  />
</div>
```

- The wrapper is the Element Capture target. `isolate` gives it the stacking context Chrome requires. `bg-white` matters because captured frames have no alpha channel: a page with no background of its own would otherwise record on black.
- `allow="autoplay"` lets the framed page start media with sound. Without it, cross-origin frames can only autoplay muted.
- URLs on the recorder's own origin are refused. With both `allow-scripts` and `allow-same-origin`, a same-origin page could remove its own sandbox.

> **X-Frame-Options:** sites that send `X-Frame-Options: DENY` or a strict `Content-Security-Policy: frame-ancestors` refuse to load in the iframe, and the parent page can't reliably detect this. Use the Tab or window source for those.

### 2. Selection

- `SelectionOverlay.tsx` draws the box. Its inside lets clicks through (`pointer-events: none`), so the page under it stays usable while you frame the shot. The interactive parts sit on top:
  - **Move tab.** The size label doubles as a grab tab. When the box is within 28px of the top, the tab moves inside the box so it isn't cut off.
  - **Edges.** An invisible 10px strip along each edge resizes from that side, so you don't need to hit a handle exactly.
  - **Handles.** Eight handles resize from the corners and the middle of each edge.
  - **Keyboard.** The tab and handles are focusable buttons with labels for screen readers. Arrow keys on the tab move the box, and arrow keys on a handle resize from that side. Shift gives 10× steps.
  - **Dragging.** Pointer capture plus a temporary cover over the container keep dragging smooth over the iframe.
- The `interiorDrag` prop makes the whole inside draggable instead, for content that can't be clicked. The Tab or window preview uses it. The `step` prop sets the arrow-key step in on-screen pixels; the preview passes its scale, so one press always moves at least one source pixel.
- All drag and keyboard changes go through one pure function, `dragResult`, which keeps the box inside its container and at least 20px in each direction.
- **Web page:** values are CSS pixels relative to the iframe area.
- **Tab or window:** the shared surface is shown as a preview scaled to fit the panel (`fitBox`). The selection is stored in the shared surface's own pixels and scaled for display. The overlay's `sizeLabel` prop shows source pixels rather than on-screen pixels.
- `normalizeSelection` fills blank inputs and clamps the box when an input loses focus and when recording starts.
- **Output presets.** Picking one from the Output menu runs `presetSelection`, which frames the largest area of the preset's shape that fits (never bigger than the preset), centred on the current box. It also locks that shape, and the output is exactly the preset size.
- **Shape lock.** The selection's width ÷ height is held in `aspectLock`, and every way of changing the box respects it:
  - **Dragging and arrow keys:** the overlay's `lockRatio` prop switches `dragResult` to `lockedResize`. On an edge, the dragged edge sets the size and the box grows or shrinks evenly on the other axis, shifting if it would leave the area. On a corner, the opposite corner stays put and whichever direction moved further sets the size.
  - **Typing:** a width sets the matching height, and vice versa.
  - **Clamping:** `normalizeSelection` takes the ratio too, so fitting the box into a smaller area keeps its shape.
- **Locking and unlocking.** The lock button locks whatever shape the box has, named when it's a familiar one (`ratioLabel`, e.g. "16:9", otherwise "1.68:1"). A preset needs a locked shape, so unlocking switches the Output menu to Native size, visibly, rather than the output silently changing.
- **Upscaling warning.** If the framed area has noticeably fewer pixels than the chosen output (more than 1.1×), the bar shows "Upscaled 2.0×" or similar, because the video will look soft. For the Web page source this is estimated from the screen's pixel density; for Tab or window it's exact.

### 3. Sharing

Both sources request video at up to 4K. Without explicit limits, Chrome can scale a capture down to fit the screen size, which loses detail.

```ts
const VIDEO_CONSTRAINTS = {
  displaySurface: "browser", // opens the share dialog on the Tabs list
  frameRate: { ideal: 30 },
  width: { max: 3840 },
  height: { max: 2160 },
};
```

**`pageCaptureOptions`** (Web page source):
- `preferCurrentTab: true` asks for this tab.
- `surfaceSwitching: "exclude"` hides Chrome's "Share this tab instead" button, so the source can't change mid-take.
- If the user shares a window or screen instead, recording stops with an explanation, because the crop wouldn't line up.

**`tabCaptureOptions`** (Tab or window source):
- `selfBrowserSurface: "exclude"` keeps the recorder's own tab out of the dialog, since sharing it would show a mirror of itself.
- `surfaceSwitching: "include"` and `systemAudio: "include"` are set.
- `createFocusController` uses Chrome's Conditional Focus so the browser doesn't jump to the shared tab the moment it's picked. That lets the user frame the shot first.

**Audio fallback:** when Chrome can't start audio capture (for example with no working audio device), it rejects the whole share. `shareWithAudioFallback` retries once without audio and tells the user, rather than failing outright. The user sees the share dialog a second time.

### 4. Crops

A `CropRect` is the area of each captured frame to record. Its `unit` says how to read it.

**Tab or window source: `"px"`, anchored to the top-left.** A shared tab or window keeps its content at the top-left when it's resized, so a pixel-anchored crop keeps showing the same content. Anything that falls beyond a new, smaller edge records as black. The crop is fixed for the whole take.

**Web page source: `"fraction"`, tracked on layout changes.** Element Capture frames contain only the part of the wrapper that is inside the browser window, scaled up (measured: 366px of a 713px-tall wrapper on screen gave a frame 366px tall), so the selection is mapped onto the visible part, never onto the whole wrapper. The page's own scroll is locked for the take (`lockPageScroll`), so that visible part stays put; `trackCrop` still re-reads the crop on resize/scroll events and a 200ms safety timer (for example when Chrome's sharing bar appears) and sends changes to the pipeline, which ignores unchanged values. Which reader runs depends on the capture mode:

| Mode | Used when | Frames contain | Crop reader |
|------|-----------|----------------|-------------|
| `element` | Desktop Chrome 132+, and the user shared this tab | Only the iframe wrapper, and only the part of it that's inside the browser window | `elementCropReader` maps the selection onto the visible part of the wrapper |
| `viewport` | Anything else | The whole tab viewport | `viewportCropReader` adds the wrapper's on-screen offset; a notice asks the user to keep the area on screen |

`restrictToElement` is called *before* the track is attached to the video element, so no unrestricted frame is ever drawn. Chrome can accept a restriction and then send no frames if it considers the element ineligible. `waitForVideoFrames` acts as a watchdog: after 1.5 seconds with no frames it removes the restriction and falls back to `viewport` mode.

**Keeping the selection on screen.** Captures only contain what's on screen. When sharing starts, Chrome adds a "sharing this tab" bar that shrinks the window, which can push a selection near the bottom out of view. So once frames are flowing, the recorder:

1. Shows any notices first, because each notice adds a row above the recorder and pushes it down.
2. Calls `revealSelection`, which scrolls the selection fully into view with a 16px margin.

The red recording outline is drawn 4px outside the crop, so it never appears in the video. In `element` mode it's excluded anyway, because it isn't inside the wrapper.

### 5. Frame pipeline

`createFramePipeline` turns the captured video into a cropped, fixed-size video track, trying these options in order:

1. **Worker, Chrome and Edge.** It creates `MediaStreamTrackProcessor` and `MediaStreamTrackGenerator` on the main thread, which is where Chrome provides them. It transfers their readable and writable streams to `cropWorker.ts`.
2. **Worker, standard API.** If the worker reports worker-only `MediaStreamTrackProcessor` and `VideoTrackGenerator`, a clone of the track is transferred to it instead. This is the shape of the standard; it's untested so far.
3. **Canvas fallback.** If neither works, or the worker doesn't report in within 3 seconds, a `requestAnimationFrame` loop draws into a canvas on the main thread. It pauses whenever the tab is hidden, so the Tab or window source warns the user to keep this tab visible.

In the worker, each frame is drawn into an `OffscreenCanvas` at the output size, wrapped in a new `VideoFrame` with the original timestamp, and the original frame is closed. Unclosed frames would stall capture.

Other details:

- **Output size** is fixed for the whole take, because changing it mid-stream breaks many players. A preset gives an exact size. Otherwise the output is the captured pixel size, capped at 4K. The shape always comes from the selection's aspect ratio, so a frame captured mid-scroll can't distort it. Dimensions are rounded to even numbers for the encoder.
- **`drawCropped`** draws only the part of the crop inside the frame, at the matching position, and leaves the rest black. The picture never shifts or squashes.
- **Stopping** a pipeline terminates the worker before ending its track, so a normal stop is never reported as a failure.

### 6. Audio

- The source's audio track is recorded as-is next to the cropped video. Neither track is the source video track, so stopping a recording never ends the share.
- If there's no audio track, a warning appears and the header shows **No audio**.
- A level meter reads the audio through a Web Audio `AnalyserNode`. It runs while previewing as well as recording, so you can check for sound before you start. The analyser is deliberately *not* connected to the speakers, which would echo.

### 7. Encoding and export

`MediaRecorder` picks the first supported format:

```ts
const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1,mp4a.40.2", // H.264 + AAC, plays everywhere
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];
```

Naming the audio codec matters. Given plain `video/mp4`, Chrome can put Opus audio in the MP4, which QuickTime, Photos and many editors play as silence.

- **Bitrate** scales with output size: about 0.08 bits per pixel per frame, kept between 2.5 and 25 Mbps.
- **Chunks** are collected once a second.
- **File names** use the page's host (`example.com-2026-10-16-1432.mp4`) or the kind of surface shared (`tab-recording-…`, `window-recording-…`, `screen-recording-…`).
- **Blob URLs** are revoked whenever a recording is replaced or the component unmounts.

### 8. Errors and cleanup

- `stopSharing` ends the share: source tracks, previews and the audio meter.
- `teardownRecording` stops the pipeline, crop polling, timer and title, but leaves the share running.
- Both run on any failure after sharing starts, and on unmount, so the browser's sharing bar never gets stuck on.
- Clicking the browser's own **Stop sharing** finishes any recording and returns to `idle`.
- Messages appear in an inline bar under the header. Each has a stable id, so showing the same message again replaces it. Errors use `role="alert"`.
- Cancelling the share dialog returns quietly to `idle`.

---

## ⚠️ Known limitations

- **Embedding blocked.** Sites that refuse to be framed can't use the Web page source; use Tab or window.
- **URL field doesn't follow navigation.** For cross-origin pages, the URL field doesn't update when the user follows links inside the iframe.
- **Web page: the selection must stay on screen.** The recorder scrolls it into view when recording starts. If you then scroll it out of view, that part records as black.
- **Browser support.** Tab capture and tab audio need desktop Chrome or Edge. The standard-API worker path, the route for browsers that follow the newer standard (Safari and later Firefox), is untested.
- **Memory.** Recordings are held in memory until saved, so very long takes use a lot of RAM.

---

## ✅ Testing

### Manual checklist

- **Sound, Web page:** load a page with audio (for example a `youtube.com/embed/...` link), record with tab audio on, and check the meter moves. The saved MP4 should play *with sound* in QuickTime or Windows Media Player.
- **Sound, Tab or window:** share a tab that's playing audio. The meter should move while previewing, before you press Record.
- **No sound:** record with tab audio switched off. You should see the warning and the **No audio** badge.
- **Background:** with the Tab or window source, start recording, work in the shared tab for a while, then come back and stop. The video should cover the whole time, not freeze when you left.
- **Scrolled page:** scroll so the bottom of the recorder card is below the window's edge, put the selection near the bottom, and record. The page should scroll the selection into view, with no black strip in the video.
- **Cancel and browser stop:** dismiss the share dialog; the recorder should return to idle with no error. Click the browser's **Stop sharing**; the recording should finish and **Save** should appear.
- **Presets:** choose each Output size and record. Each saved file should be exactly that size (check the file info or run `ffprobe`), and the picture shouldn't be stretched.
- **Shape lock:** with 9:16 chosen, drag an edge, a corner and the size boxes. The box should stay 9:16, and the Output menu should stay on 1080×1920. Unlock, and the menu should switch to Native size.
- **Click-through:** with a page loaded, click a link or button inside the box. It should work as normal, and the box shouldn't move.
- **Keyboard:** press Tab until the size tab is focused, then use the arrow keys to move the box. Tab on to a handle and use the arrow keys to resize from that side.

### Automating it

This version was tested end to end in headless Chromium 141 with Playwright, recording a test page on a second origin. The page had four solid-colour quadrants, a region that brightens over time, and a 440 Hz tone. Each run checked the saved file's size, duration and pixel colours at two moments, plus the audio level. Some setup notes if you build something similar:

- `--auto-accept-this-tab-capture` accepts the Web page source's request for this tab. `--auto-select-tab-capture-source-by-title=<title>` picks a tab for the Tab or window source.
- Don't add `--use-fake-ui-for-media-stream` for tab tests: it shares the calling tab instead.
- Playwright mutes Chromium by default. Drop `--mute-audio` (with `ignoreDefaultArgs`) and provide an audio output, such as a PulseAudio null sink, or audio capture fails or records silence.
- Use `viewport: null` with `--window-size`, so the page's reported size matches the real window, and the capture lines up with what's on screen.
- Open-source Chromium has no H.264/AAC encoder, so tests record WebM; regular Chrome records MP4.
- Stubbing `requestAnimationFrame` mid-recording is a quick way to imitate a background tab, since headless Chrome reports every tab as visible.
- To test click-through, have the test page log `pointerdown` positions, and read them with Playwright's frame API, which can reach cross-origin iframes. Then click inside the box and check the page received the click at the expected spot.

---

## 🗺️ Roadmap

1. **Microphone narration (suggested next):** record a voice-over alongside the page's sound. Mix the mic with tab audio using Web Audio, combining `GainNode`s into a `MediaStreamAudioDestinationNode`, with a level slider for each. `MediaRecorder` records only one audio track, so mixing is required.
2. **Countdown:** 3, 2, 1 before recording starts.
3. **Quality controls:** a frame-rate and bitrate picker. `RecorderSettings` already carries both values.
4. **Pause and resume:** using `recorder.pause()` and `recorder.resume()`, with the timer adjusted to match.
5. **Review step:** a preview player with trimming and GIF export. WebCodecs plus an MP4 muxer library gives full control over the output.
6. **Safer long recordings:** write chunks to OPFS or IndexedDB as they arrive, so long takes don't fill memory and a crash doesn't lose the recording.
