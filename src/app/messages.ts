/** Everything the recorder tells the user about a share or a take. */
export const MESSAGES = {
  pageShareTip: 'In the share dialog, choose this tab and keep "Also share tab audio" switched on.',
  tabShareTip:
    'Pick the tab or window to record. To include its sound, pick a tab and keep "Also share tab audio" switched on.',
  pageNoAudio:
    'The page\'s sound isn\'t being shared. To include it, stop, record again and switch on "Also share tab audio".',
  tabNoAudio:
    'No sound is being shared. To include it, stop sharing and pick a tab with "Also share tab audio" switched on.',
  audioFailed: "Shared sound couldn't be captured on this device, so you were asked to share again without it.",
  tabRecording: "Recording. Switch to the shared tab or window whenever you're ready.",
  tabCanvasFallback:
    "This browser can't record while this tab is in the background, so keep it visible. For example, put the shared tab in its own window beside this one.",
  viewport:
    "This browser can't limit the recording to the page, so keep the orange outline fully on screen until you stop.",
  wrongSurface:
    "You shared a window or screen, so the video wouldn't match your frame. Record again and choose this tab.",
  noFrames: "The shared tab or window isn't sending any video. Try sharing it again.",
  empty: "Nothing was recorded. Record again.",
  unsupported: "This browser can't record the screen. Open this page in Chrome or Edge on a computer.",
  unsupportedFormat: "This browser can't encode video in any supported format. Use the latest Chrome or Edge.",
};
