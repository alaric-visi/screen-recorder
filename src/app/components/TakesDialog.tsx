import { useEffect, useState } from "react";
import type { SyntheticEvent } from "react";
import { formatBytes, formatTime, safeFileName } from "../../core/format";
import type { Take } from "../../core/types";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

interface TakesDialogProps {
  takes: Take[];
  /** The take on show, or null while the dialog is closed. */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onUpdate: (id: string, patch: Partial<Pick<Take, "name" | "saved">>) => void;
  onRemove: (take: Take) => void;
}

export function TakesDialog({ takes, selectedId, onSelect, onUpdate, onRemove }: TakesDialogProps) {
  const take = takes.find((t) => t.id === selectedId);

  const remove = (doomed: Take) => {
    onSelect(takes.find((t) => t.id !== doomed.id)?.id ?? null);
    onRemove(doomed);
  };

  return (
    <Dialog title="Takes" open={Boolean(take)} onClose={() => onSelect(null)}>
      {take && (
        <div className="takes">
          <TakeReview key={take.id} take={take} onUpdate={onUpdate} onRemove={remove} />
          {takes.length > 1 && (
            <ul className="take-list" aria-label="All takes">
              {takes.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className="take-item"
                    aria-current={t.id === take.id}
                    onClick={() => onSelect(t.id)}
                  >
                    <span className="take-item-name">{t.name}</span>
                    <span className="take-item-meta">
                      {formatTime(t.seconds)}, {formatBytes(t.blob.size)}
                      {!t.saved && <span className="unsaved">Not saved</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** Recorded WebM files don't state their length. Seeking past the end makes the browser work it out. */
function findDuration(e: SyntheticEvent<HTMLVideoElement>) {
  const video = e.currentTarget;
  if (video.duration !== Infinity) return;
  video.addEventListener("seeked", () => (video.currentTime = 0), { once: true });
  video.currentTime = 1e9;
}

interface TakeReviewProps extends Pick<TakesDialogProps, "onUpdate" | "onRemove"> {
  take: Take;
}

function TakeReview({ take, onUpdate, onRemove }: TakeReviewProps) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(timer);
  }, [confirming]);

  return (
    <div className="take-review">
      <video className="take-player" src={take.url} controls playsInline onLoadedMetadata={findDuration} />
      <p className="take-facts">
        {formatTime(take.seconds)}, {take.size.w} × {take.size.h}, {formatBytes(take.blob.size)}
      </p>
      <div className="take-actions">
        <label className="take-name">
          <input
            type="text"
            className="field"
            aria-label="File name"
            value={take.name}
            spellCheck={false}
            onChange={(e) => onUpdate(take.id, { name: e.target.value })}
          />
          <span>.{take.ext}</span>
        </label>
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => (take.saved || confirming ? onRemove(take) : setConfirming(true))}
        >
          {confirming ? "Delete unsaved take?" : "Delete"}
        </button>
        <a
          className="btn btn-primary"
          href={take.url}
          download={`${safeFileName(take.name)}.${take.ext}`}
          onClick={() => onUpdate(take.id, { saved: true })}
        >
          <Icon name="download" /> {take.saved ? "Save again" : "Save"}
        </a>
      </div>
    </div>
  );
}
