import { formatTime } from "../../core/format";
import { useElapsed } from "../hooks/useElapsed";
import type { Microphone } from "../hooks/useMicrophone";
import type { Recorder } from "../hooks/useRecorder";
import { Icon } from "./Icon";

/** The countdown, or the clock with mute, pause and stop. Used on the page and in the floating window. */
export function TransportControls({ recorder, mic }: { recorder: Recorder; mic: Microphone }) {
  const { phase, countdown, togglePause, stop, cancelCountdown } = recorder;

  if (phase === "countdown") {
    return (
      <div className="transport">
        <p className="transport-status" role="status">
          Recording in {countdown}
        </p>
        <button type="button" className="btn" onClick={cancelCountdown}>
          Cancel
        </button>
      </div>
    );
  }

  if (phase !== "recording" && phase !== "paused") {
    return (
      <div className="transport">
        <p className="transport-status" role="status">
          Starting…
        </p>
      </div>
    );
  }

  const paused = phase === "paused";
  return (
    <div className="transport">
      <p className="transport-status" data-state={phase}>
        <span className="rec-dot" />
        <Clock recorder={recorder} />
        <span className="transport-word">{paused ? "Paused" : "Recording"}</span>
      </p>
      {mic.track && (
        <button
          type="button"
          className="btn btn-icon"
          aria-pressed={mic.muted}
          aria-label="Mute microphone"
          title={mic.muted ? "Unmute microphone (M)" : "Mute microphone (M)"}
          onClick={mic.toggleMute}
        >
          <Icon name={mic.muted ? "micOff" : "mic"} />
        </button>
      )}
      <button type="button" className="btn" title={paused ? "Resume (P)" : "Pause (P)"} onClick={togglePause}>
        <Icon name={paused ? "play" : "pause"} size={14} /> {paused ? "Resume" : "Pause"}
      </button>
      <button type="button" className="btn btn-primary" title="Stop (R)" onClick={() => void stop()}>
        <span className="stop-square" /> Stop
      </button>
    </div>
  );
}

function Clock({ recorder }: { recorder: Recorder }) {
  const seconds = useElapsed(recorder.elapsed, recorder.phase === "recording");
  return <span className="clock">{formatTime(seconds)}</span>;
}
