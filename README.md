# ScreenCap

Records any part of a web page, tab or window, with its sound and your voice, then lets you review, name and save the video.

It runs entirely in the browser. There's no extension to install, no server, and nothing is uploaded.

![Framing part of a web page, ready to record in HD](docs/screenshots/web-page.png)

## Contents

- [Screenshots](#screenshots)
- [What it does](#what-it-does)
- [Getting started](#getting-started)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Browser support](#browser-support)
- [How it's built](#how-its-built)
- [Privacy and security](#privacy-and-security)
- [Known limits](#known-limits)

## Screenshots

### Start
![The start screen, with three steps and example pages](docs/screenshots/start.png)

### Recording another tab
The orange outline marks what's being recorded. It never appears in the video.

![Recording a shared tab with its sound and a microphone](docs/screenshots/tab-recording.png)

### Floating controls
A small window that stays on top while you work in the tab or window you're recording.

![Floating controls with the time, mute, pause and stop](docs/screenshots/floating-controls.png)

### Review
![Reviewing a take, with a list of the takes made so far](docs/screenshots/review.png)

## What it does

**Two sources**

- **Web page:** load a page and drag a frame over the part you want. Clicks inside the frame reach the page, so you can use it while you set up and record.
- **Tab or window:** share any other tab, window or screen and frame it on a live preview. This covers sites that refuse to be loaded in a frame, and pages you're signed in to. It stays shared between takes.

**Framing**

- Drag the frame, its edges or its corners, use the arrow keys, or type exact numbers.
- Pick an output size (HD, Full HD, vertical, square or 4:3) or record at the captured size, up to 4K. A warning appears if the output would be enlarged.
- Lock any shape so it holds while you resize.

**Recording**

- Shared sound, your microphone, or both mixed together, each with a live level.
- An optional countdown, pause and resume, 30 or 60 fps, and three quality levels.
- Recording carries on while you're in another tab.

**Takes**

- Each recording opens for review. Rename it, save it, or delete it.
- Earlier takes stay in a list until you close the tab. You're warned before leaving with unsaved ones.

## Getting started

Needs Node.js 18+ and npm, and a desktop copy of Chrome or Edge.

```bash
git clone https://github.com/alaric-visi/screen-recorder.git
cd screen-recorder
npm install
npm run dev
```

Open the address Vite prints, usually `http://localhost:5173`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server |
| `npm run build` | Type-checks, then builds into `dist/` |
| `npm run preview` | Serves the build locally |
| `npm test` | Runs the unit tests |
| `npm run typecheck` | Type-checks only |

`dist/` is a static site and can be hosted anywhere that serves **HTTPS**, which browsers require for screen capture.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `R` | Record or stop |
| `P` | Pause or resume |
| `M` | Mute or unmute the microphone |
| `Esc` | Cancel the countdown |
| Arrow keys | Move the frame, or resize from the selected handle. `Shift` moves 10 at a time |

If you've clicked inside a loaded page, the page gets the keys. Click outside it first.

## Browser support

| Feature | Chrome and Edge | Elsewhere |
| --- | --- | --- |
| Record a tab, window or screen | Yes | Depends on the browser; not on phones |
| Tab sound | Yes | Mostly no |
| Record only the page, never what's over it | 132+ | Records the tab and crops it |
| Floating controls | 116+ | Hidden |
| Keep recording in the background | Yes | Falls back to a mode that needs the tab visible |
| MP4 (H.264 and AAC) | Recent versions | WebM |

Tested in desktop Chrome. Firefox and Safari haven't been tested.

## How it's built

React 18, TypeScript and Vite, with plain CSS and no interface library.

```text
src/
├── core/       Pure logic: geometry, dragging, encoding choices, formatting, addresses
├── capture/    Browser media: sharing, page cropping, the frame pipeline and its worker, sound, takes
├── app/        The interface: App, hooks/ for state and components/ for what's on screen
└── styles/     Design tokens, then base, layout, controls, stage and dialogs
tests/          Unit tests for core/
```

Imports go one way: `core` ← `capture` ← `app`.

```mermaid
flowchart LR
  P["Web page"] --> S["Share<br/>getDisplayMedia"]
  T["Tab or window"] --> S
  S --> C["Crop each frame<br/>in a worker"]
  S -- "sound" --> A["Mix"]
  M["Microphone"] --> A
  C --> R["MediaRecorder"]
  A --> R
  R --> V["Review and save"]
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains each stage and the browser quirks behind it.

## Privacy and security

- Recordings stay in the tab's memory until you save them. The app sends them nowhere.
- Only your settings are remembered, in `localStorage`.
- Fonts are bundled, so the app itself makes no third-party requests. A page you load makes its own, as it would in any tab.
- Loaded pages run in a sandboxed frame. Pages from the app's own address are refused, because they could remove that sandbox.
- The microphone is only opened when you choose it.

## Known limits

- Some sites refuse to be loaded in a frame, and browsers don't report it reliably. If the page stays blank, use **Tab or window**.
- Takes are held in memory, so very long recordings use a lot of it. Save and delete as you go.
- There's no trimming yet.

## License

[MIT](LICENSE)
