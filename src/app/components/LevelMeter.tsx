import { useEffect, useRef } from "react";
import { measureLevel } from "../../capture/audio";

/** A live bar, so people can see that sound is coming in before they record. */
export function LevelMeter({ track, label }: { track: MediaStreamTrack; label: string }) {
  const barRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    try {
      // Written straight to the element: 60 React renders a second would be wasteful.
      return measureLevel(track, (level) => {
        if (barRef.current) barRef.current.style.transform = `scaleX(${level})`;
      });
    } catch {
      // Only an indicator; recording carries on without it.
    }
  }, [track]);

  return (
    <span className="meter" role="img" aria-label={label}>
      <span ref={barRef} className="meter-bar" />
    </span>
  );
}
