import { useState } from "react";
import type { FormEvent } from "react";
import type { Recorder } from "../hooks/useRecorder";

interface PagePickerProps {
  pageUrl: string;
  disabled: boolean;
  onLoad: (input: string) => void;
  onUseTab: () => void;
}

export function PagePicker({ pageUrl, disabled, onLoad, onUseTab }: PagePickerProps) {
  const [draft, setDraft] = useState(pageUrl);
  const [shownUrl, setShownUrl] = useState(pageUrl);
  if (shownUrl !== pageUrl) {
    // Loaded from somewhere else, such as an example.
    setShownUrl(pageUrl);
    setDraft(pageUrl);
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim()) onLoad(draft);
  };

  return (
    <section className="setting-group">
      <h2 className="setting-title">
        <label htmlFor="page-url">Web page</label>
      </h2>
      <form className="url-form" onSubmit={submit}>
        <input
          id="page-url"
          className="field"
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="example.com"
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="btn" disabled={disabled}>
          Load
        </button>
      </form>
      {pageUrl && (
        <p className="setting-note">
          Blank page? Some sites can't be loaded here.{" "}
          <button type="button" className="link-button" disabled={disabled} onClick={onUseTab}>
            Record it as a tab
          </button>
        </p>
      )}
    </section>
  );
}

export function TabPicker({ recorder }: { recorder: Recorder }) {
  const { share, sourceSize, phase, stopSharing } = recorder;
  return (
    <section className="setting-group">
      <h2 className="setting-title">Tab or window</h2>
      {share && phase !== "starting" ? (
        <div className="setting-row">
          <span className="setting-note">
            Sharing a {share.surface ?? "tab"}, {sourceSize.w} × {sourceSize.h}
          </span>
          <button type="button" className="btn btn-xs" onClick={stopSharing}>
            Stop sharing
          </button>
        </div>
      ) : (
        <p className="setting-note">Nothing shared yet.</p>
      )}
    </section>
  );
}
