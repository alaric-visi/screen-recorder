import type { RefObject } from "react";
import { fitBox, refitSelection, scaleRect } from "../../core/geometry";
import { isRolling } from "../../core/types";
import type { Rect } from "../../core/types";
import { useElementSize } from "../hooks/useElementSize";
import type { Recorder } from "../hooks/useRecorder";
import { EmptyState } from "./EmptyState";
import { SelectionOverlay, placeAt } from "./SelectionOverlay";

/** The outline sits this far outside the crop, so it never lands in the video. */
const OUTLINE_GAP = 4;
const EXAMPLES = ["en.wikipedia.org", "example.com"];

function RecordingOutline({ rect, paused }: { rect: Rect; paused: boolean }) {
  const outer = {
    x: rect.x - OUTLINE_GAP,
    y: rect.y - OUTLINE_GAP,
    w: rect.w + OUTLINE_GAP * 2,
    h: rect.h + OUTLINE_GAP * 2,
  };
  return <div className="recording-outline" data-paused={paused || undefined} style={placeAt(outer)} aria-hidden="true" />;
}

function Countdown({ recorder }: { recorder: Recorder }) {
  if (recorder.phase !== "countdown") return null;
  return (
    <div className="countdown" aria-hidden="true">
      <span key={recorder.countdown}>{recorder.countdown}</span>
    </div>
  );
}

const sizeLabel = (r: Rect) => `${Math.round(r.w)} × ${Math.round(r.h)}`;

interface PageStageProps {
  url: string;
  recorder: Recorder;
  wrapRef: RefObject<HTMLDivElement>;
  measureRef: (element: HTMLElement | null) => void;
  onLoad: (url: string) => void;
}

export function PageStage({ url, recorder, wrapRef, measureRef, onLoad }: PageStageProps) {
  const { phase, frame } = recorder;
  if (!url) {
    return (
      <EmptyState
        title={
          <>
            Record any part of a <span className="underlined">web page</span>
          </>
        }
        steps={["Load a page", "Drag the frame over the part you want", "Record, then review and save"]}
      >
        <span className="empty-hint">Try one:</span>
        {EXAMPLES.map((example) => (
          <button key={example} type="button" className="chip" onClick={() => onLoad(example)}>
            {example}
          </button>
        ))}
      </EmptyState>
    );
  }
  return (
    <div ref={measureRef} className="page-area">
      {/* The Element Capture target: only this and the iframe inside it are recorded, so the frame,
          outline and countdown are siblings. CSS gives it the stacking context Chrome requires. */}
      <div ref={wrapRef} className="page-wrap">
        <iframe
          src={url}
          title="Page to record"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        />
      </div>
      {(phase === "idle" || phase === "countdown") && frame.selection.w > 0 && (
        <SelectionOverlay
          selection={frame.selection}
          bounds={frame.bounds}
          onSelectionChange={frame.select}
          label={sizeLabel(frame.selection)}
          ratio={frame.ratio}
        />
      )}
      {isRolling(phase) && <RecordingOutline rect={frame.selection} paused={phase === "paused"} />}
      <Countdown recorder={recorder} />
    </div>
  );
}

interface TabStageProps {
  recorder: Recorder;
  previewRef: RefObject<HTMLVideoElement>;
}

export function TabStage({ recorder, previewRef }: TabStageProps) {
  const { phase, frame, share, sourceSize } = recorder;
  const [stageRef, stageSize] = useElementSize();
  const box = share && phase !== "idle" ? fitBox(sourceSize, stageSize, 0) : null;
  // The outline has to show what's really recorded if the source has changed size during the take.
  const onScreen = box && scaleRect(refitSelection(frame.selection, sourceSize), box.scale);

  return (
    <div ref={stageRef} className="tab-area">
      {!share && (
        <EmptyState
          title={
            <>
              Record another <span className="underlined">tab or window</span>
            </>
          }
          steps={[
            "Choose what to share",
            "Frame the part you want on a live preview",
            "Record while you work in it, as many takes as you like",
          ]}
        >
          <span className="empty-hint">Works with sites you're signed in to and sites that can't be loaded here.</span>
        </EmptyState>
      )}
      {/* Always here, so the video can start before its size is known. */}
      <div className="preview" hidden={!box} style={box ? placeAt(box) : undefined}>
        <video ref={previewRef} muted playsInline />
        {box && onScreen && (phase === "previewing" || phase === "countdown") && (
          <SelectionOverlay
            selection={onScreen}
            bounds={box}
            onSelectionChange={(next) => frame.select(scaleRect(next, 1 / box.scale))}
            label={sizeLabel(frame.selection)}
            ratio={frame.ratio}
            interiorDrag
            // At least one source pixel per arrow press, even when the preview is enlarged.
            step={Math.max(1, Math.ceil(box.scale))}
          />
        )}
        {onScreen && isRolling(phase) && <RecordingOutline rect={onScreen} paused={phase === "paused"} />}
        <Countdown recorder={recorder} />
      </div>
    </div>
  );
}
