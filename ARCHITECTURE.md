# Architecture

How a take gets from the screen to a file, and why the less obvious parts are the way they are. See the [README](README.md) for what the app does.

## Layers

| Folder | Holds | May import |
| --- | --- | --- |
| `src/core` | Pure logic. No DOM, so it's unit tested and shared with the worker | nothing |
| `src/capture` | Browser media APIs. No React | `core` |
| `src/app` | React state (`hooks/`) and interface (`components/`) | `core`, `capture` |

## The recorder

[`useRecorder`](src/app/hooks/useRecorder.ts) runs everything through one `Phase`:

| Phase | Meaning |
| --- | --- |
| `idle` | Nothing is shared |
| `starting` | The share dialog is open, or capture is warming up |
| `previewing` | Tab or window only: shared, and being framed |
| `countdown` | 3, 2, 1 |
| `recording`, `paused` | A take is running |

- **Web page:** `idle` → `starting` → `countdown` → `recording` → `idle`
- **Tab or window:** `idle` → `starting` → `previewing` → `countdown` → `recording` → `previewing`

**Starting is an attempt with an `AbortSignal`.** The share dialog, first frame and countdown can all be interrupted: by Cancel, by the browser's own Stop sharing button, or by leaving the page. Whatever interrupts aborts the signal and cleans up; the attempt just stops. An attempt that fails for any other reason shows a message and settles back to where the next take can start.

**A take owns its resources.** [`startTake`](src/capture/take.ts) returns an object with `togglePause`, `seconds` and `stop`. Stopping releases the pipeline and sound mixer and resolves with the file. It never ends the share, because the recorder isn't given the source's video track.

## Sharing

[`share.ts`](src/capture/share.ts)

- Requests up to 4K. Without explicit limits, Chrome can scale captures down to the screen size.
- For a web page, `surfaceSwitching: "exclude"` hides Chrome's "Share this tab instead" button, which would swap the source mid-take.
- For a tab, Conditional Focus (`CaptureController`) stops Chrome jumping to it, so the shot can be framed first. This only works if it's set straight after the share resolves.
- If sound can't start, Chrome rejects the whole share. The dialog is shown once more without sound.
- Closing the dialog is quiet. A block by the operating system looks almost the same, but gets an explanation.

## Cropping a web page

[`page-crop.ts`](src/capture/page-crop.ts)

| Mode | When | Frames contain |
| --- | --- | --- |
| `element` | Element Capture, Chrome 132+ | Only the page's wrapper, and only the part inside the window |
| `viewport` | Otherwise | The whole tab |

- The restriction is applied before the video is attached, so no unrestricted frame is drawn.
- Chrome can accept a restriction and then send no frames. After 1.5 seconds the restriction is lifted and `viewport` mode takes over.
- The wrapper needs its own stacking context (`isolation: isolate`) and an opaque background, since captured frames have no transparency.
- The frame, outline and countdown are siblings of the wrapper, so `element` mode never records them. The outline is also drawn 4px outside the crop for `viewport` mode.
- Notices and Chrome's sharing bar make the page area shorter. The frame is fitted to what's left just before recording, or its bottom edge would record as black.
- `trackCrop` re-reads the crop on resize and scroll, and five times a second as a safety net.

## Cropping a tab or window

The frame is stored in the source's own pixels, anchored to its top-left corner, where content stays put when a window is resized.

If the source becomes too small for the frame, `refitSelection` moves and shrinks it, keeping its shape. This is common: Chrome's sharing bar shortens a tab when you switch to it. The refit happens where each frame is drawn, so it needs no messages between threads, and the outline uses the same function.

## The frame pipeline

[`pipeline.ts`](src/capture/pipeline.ts) turns the capture into a cropped, fixed-size track, using the first of these that works:

1. **Worker, Chrome's API:** `MediaStreamTrackProcessor` and `MediaStreamTrackGenerator` streams are transferred to [`crop-worker.ts`](src/capture/crop-worker.ts).
2. **Worker, standard API:** a clone of the track is transferred instead. Untested, as no browser at hand uses this path.
3. **Canvas:** a `requestAnimationFrame` loop on the page. It pauses when the tab is hidden, so the user is told to keep it visible.

- The output size is fixed for the take, because many players break if it changes. Its shape comes from the frame and its sides are even, as encoders need.
- Every `VideoFrame` is closed after drawing. Unclosed frames stall capture.
- The worker is terminated before its track is stopped, so a normal stop is never reported as a failure.

## Sound

[`audio.ts`](src/capture/audio.ts)

- `MediaRecorder` records one audio track, so shared sound and the microphone are mixed with Web Audio. A single source is passed through untouched.
- The microphone opens when it's chosen, not when recording starts. Its level can be checked first, and the permission prompt never interrupts a take.
- Nothing is connected to the speakers, which would echo.

## Encoding

[`encoding.ts`](src/core/encoding.ts)

- MP4 with H.264 and AAC first, then WebM. The audio codec is named because Chrome can otherwise put Opus in an MP4, which QuickTime and many editors play as silence.
- The bitrate is width × height × frame rate × 0.04, 0.08 or 0.14, kept between 1.5 and 40 Mbps.
- Recorded WebM files don't state their length, so the review player seeks past the end once to find it.

## Floating controls

Document Picture-in-Picture opens a small always-on-top window, and React renders into it through a portal. It has to open directly from the click on Record. It isn't opened when a whole screen is shared, since it would be in the picture.

## Styles

Plain CSS in cascade layers, with every colour, size and duration in [`tokens.css`](src/styles/tokens.css). Near-black is for actions, brass marks what's selected, and orange is only ever a signal.

## Testing

`npm test` covers `core/`. Recording itself needs a real browser. To automate Chrome with Playwright:

- `--auto-accept-this-tab-capture` accepts the web page source's request.
- `--auto-select-tab-capture-source-by-title=<title>` picks a tab for the other source.
- Leave out Playwright's default `--mute-audio`, or sound records as silence.
- Use `viewport: null` when testing `viewport` mode, so the page's reported size matches the real window.
- Load a page of solid colour blocks from a second port, then check the saved file's size, length, loudness and corner colours with `ffprobe` and `ffmpeg`.

Worth checking by hand after changing `capture/`: the real share dialog, sharing a window and a whole screen, and a long take with the recorder in the background.
