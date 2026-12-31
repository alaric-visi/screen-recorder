import type { ReactNode } from "react";
import { Dialog } from "./Dialog";

const DETAILS: [string, ReactNode][] = [
  ["Web page", "Load a page here and record any part of it. Clicks inside the frame reach the page"],
  ["Tab or window", "Record anything you can share, including pages you're signed in to and sites that can't be loaded here"],
  ["Sound", "The shared tab's sound, your microphone, or both mixed together. Tab sound needs Chrome or Edge"],
  ["Format", "MP4 (H.264 and AAC) where the browser can make it, otherwise WebM. Up to 4K"],
  [
    "Shortcuts",
    <>
      <kbd>R</kbd> record or stop, <kbd>P</kbd> pause or resume, <kbd>M</kbd> mute the microphone, <kbd>Esc</kbd> cancel
      the countdown. Click outside a loaded page first, or the page gets the key
    </>,
  ],
  ["Framing", <>Arrow keys move the frame or a selected handle. Hold <kbd>Shift</kbd> for steps of 10</>],
  ["Your data", "Everything happens in your browser and nothing is uploaded. Takes are lost when you close this tab unless you save them"],
];

export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog title="About ScreenCap" open={open} onClose={onClose}>
      <p className="about-lead">Record any part of a web page, tab or window, and keep the file to yourself.</p>
      <table className="about-table">
        <tbody>
          {DETAILS.map(([name, detail]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
