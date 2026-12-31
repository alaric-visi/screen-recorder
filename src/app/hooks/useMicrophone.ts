import { useCallback, useEffect, useRef, useState } from "react";
import { stopTracks } from "../../capture/share";
import type { NoticeActions } from "./useNotices";

export const MIC_OFF = "off";
export const MIC_DEFAULT = "default";

/**
 * The microphone for narration. It's opened when chosen rather than when recording starts, so its
 * level can be checked first and the permission prompt never interrupts a take.
 */
export function useMicrophone({ show, dismiss }: NoticeActions) {
  const [choice, setChoice] = useState(MIC_OFF);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [muted, setMuted] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef(0);

  const choose = useCallback(
    async (next: string) => {
      const request = ++requestRef.current;
      stopTracks(streamRef.current);
      streamRef.current = null;
      setTrack(null);
      setMuted(false);
      setChoice(next);
      dismiss("mic");
      if (next === MIC_OFF) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: next === MIC_DEFAULT ? true : { deviceId: { exact: next } },
        });
        if (request !== requestRef.current) return stopTracks(stream); // changed again meanwhile
        const [mic] = stream.getAudioTracks();
        streamRef.current = stream;
        setTrack(mic);
        mic.addEventListener("ended", () => {
          if (streamRef.current !== stream) return;
          void choose(MIC_OFF);
          show("mic", "warning", "The microphone was disconnected, so your voice is no longer being recorded.");
        });
        // Names are only available once permission is given.
        const all = await navigator.mediaDevices.enumerateDevices();
        setDevices(all.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== MIC_DEFAULT));
      } catch (err) {
        if (request !== requestRef.current) return;
        setChoice(MIC_OFF);
        const blocked = err instanceof DOMException && err.name === "NotAllowedError";
        show(
          "mic",
          "warning",
          blocked
            ? "The microphone is blocked. Allow it for this site in your browser's address bar, then choose it again."
            : "That microphone couldn't be opened. Check it's connected and not in use, then choose it again."
        );
      }
    },
    [show, dismiss]
  );

  useEffect(
    () => () => {
      requestRef.current++;
      stopTracks(streamRef.current);
      streamRef.current = null;
    },
    []
  );

  const toggleMute = useCallback(() => {
    if (!track) return;
    track.enabled = !track.enabled;
    setMuted(!track.enabled);
  }, [track]);

  return { choice, choose, devices, track, muted, toggleMute };
}

export type Microphone = ReturnType<typeof useMicrophone>;
