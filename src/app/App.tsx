import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatTime } from "../core/format";
import { parsePageUrl } from "../core/page-url";
import { isBusy, isRolling } from "../core/types";
import type { CaptureSource, Recording } from "../core/types";
import { AboutDialog } from "./components/AboutDialog";
import { Icon } from "./components/Icon";
import { NoticeList } from "./components/NoticeList";
import { Segmented } from "./components/Segmented";
import { SettingsPanel } from "./components/SettingsPanel";
import { PagePicker, TabPicker } from "./components/SourcePicker";
import { PageStage, TabStage } from "./components/Stage";
import { TakesDialog } from "./components/TakesDialog";
import { TransportControls } from "./components/TransportControls";
import { useElapsed } from "./hooks/useElapsed";
import { useElementSize } from "./hooks/useElementSize";
import { canFloat, useFloatingWindow } from "./hooks/useFloatingWindow";
import { useMicrophone } from "./hooks/useMicrophone";
import { useNotices } from "./hooks/useNotices";
import { useRecorder } from "./hooks/useRecorder";
import type { Recorder } from "./hooks/useRecorder";
import { useSettings } from "./hooks/useSettings";
import { useShortcuts } from "./hooks/useShortcuts";
import { useTakes } from "./hooks/useTakes";
import { MESSAGES } from "./messages";

const SOURCES: { value: CaptureSource; label: string }[] = [
  { value: "page", label: "Web page" },
  { value: "tab", label: "Tab or window" },
];

const supported = "getDisplayMedia" in (navigator.mediaDevices ?? {}) && "MediaRecorder" in globalThis;

export function App() {
  const [source, setSource] = useState<CaptureSource>("page");
  const [pageUrl, setPageUrl] = useState("");
  const [panelOpen, setPanelOpen] = useState(true);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [openTakeId, setOpenTakeId] = useState<string | null>(null);

  const [settings, changeSettings] = useSettings();
  const notices = useNotices();
  const mic = useMicrophone(notices);
  const { takes, add: addTake, update: updateTake, remove: removeTake } = useTakes();
  const floating = useFloatingWindow();

  const pageWrapRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const [measureRef, pageSize] = useElementSize();

  const onRecorded = useCallback(
    (recording: Recording, prefix: string) => setOpenTakeId(addTake(recording, prefix)),
    [addTake]
  );
  const recorder = useRecorder({
    source,
    pageUrl,
    pageSize,
    settings,
    micTrack: mic.track,
    notices,
    pageWrapRef,
    previewRef,
    onRecorded,
  });
  const { phase, frame, share, elapsed } = recorder;
  const onPage = source === "page";
  const rolling = isRolling(phase);
  const active = isBusy(phase);

  // ── Actions ──

  const selectSource = (next: CaptureSource) => {
    if (next === source || active) return;
    recorder.stopSharing();
    notices.clear();
    setSource(next);
  };

  const loadPage = (input: string) => {
    try {
      setPageUrl(parsePageUrl(input, window.location.origin));
      notices.dismiss("error");
    } catch (err) {
      notices.show("error", "error", (err as Error).message);
    }
  };

  const canRecord = supported && (onPage ? Boolean(pageUrl) : phase === "previewing");
  const record = () => {
    if (!canRecord || active) return;
    // Opened now because it needs the click. A shared screen would have the controls in the picture.
    if (!onPage && settings.floatingControls && share?.surface !== "screen") void floating.open();
    void recorder.record();
  };
  const chooseTab = () => {
    if (supported) void recorder.chooseTab();
  };

  useShortcuts({
    r: () => {
      if (rolling) void recorder.stop();
      else if (onPage || share) record();
      else if (!active) chooseTab();
    },
    p: recorder.togglePause,
    m: mic.toggleMute,
    escape: () => {
      if (phase === "countdown") recorder.cancelCountdown();
    },
  });

  // ── Side effects of the phase ──

  const { close: closeFloating } = floating;
  useEffect(() => {
    if (!active) closeFloating();
  }, [active, closeFloating]);

  const unsaved = takes.some((take) => !take.saved);
  useEffect(() => {
    if (!rolling && !unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [rolling, unsaved]);

  // ── Render ──

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-start">
          <h1 className="brand">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <circle cx="12" cy="12" r="3.6" className="brand-signal" />
            </svg>
            ScreenCap
          </h1>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Settings panel"
            aria-pressed={panelOpen}
            title={panelOpen ? "Hide settings for a bigger frame" : "Show settings"}
            disabled={active}
            onClick={() => setPanelOpen(!panelOpen)}
          >
            <Icon name="panel" />
          </button>
        </div>
        <Segmented large label="What to record" options={SOURCES} value={source} onChange={selectSource} disabled={active} />
        <div className="header-end">
          <button
            type="button"
            className="btn"
            disabled={takes.length === 0 || active}
            onClick={() => setOpenTakeId(takes[0].id)}
          >
            <Icon name="film" /> <span className="header-label">Takes</span> {takes.length > 0 && takes.length}
            {unsaved && <span className="unsaved-dot" title="Some takes aren't saved" />}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="About ScreenCap"
            title="About ScreenCap"
            disabled={active}
            onClick={() => setAboutOpen(true)}
          >
            <Icon name="info" />
          </button>
        </div>
      </header>

      <div className="workspace">
        {panelOpen && (
          <SettingsPanel
            recorder={recorder}
            frame={frame.selection.w > 0 && (onPage ? pageUrl : share) ? frame : null}
            offerFloating={!onPage && canFloat}
            // A page is captured at about the screen's pixel density. A shared tab's frame is
            // already in captured pixels.
            density={onPage ? window.devicePixelRatio || 1 : 1}
            mic={mic}
            settings={settings}
            onSettingsChange={changeSettings}
          >
            {onPage ? (
              <PagePicker pageUrl={pageUrl} disabled={active} onLoad={loadPage} onUseTab={() => selectSource("tab")} />
            ) : (
              <TabPicker recorder={recorder} />
            )}
          </SettingsPanel>
        )}

        <main className="stage">
          {!supported && (
            <NoticeList notices={[{ id: "unsupported", tone: "warning", text: MESSAGES.unsupported }]} />
          )}
          <NoticeList notices={notices.list} onDismiss={notices.dismiss} />
          <div className="stage-body">
            {onPage ? (
              <PageStage
                url={pageUrl}
                recorder={recorder}
                wrapRef={pageWrapRef}
                measureRef={measureRef}
                onLoad={loadPage}
              />
            ) : (
              <TabStage recorder={recorder} previewRef={previewRef} />
            )}
          </div>
          <footer className="dock">
            {active ? (
              <>
                <TransportControls recorder={recorder} mic={mic} />
                {!onPage && canFloat && !floating.target && phase !== "starting" && (
                  <button type="button" className="btn btn-ghost" onClick={() => void floating.open()}>
                    <Icon name="float" /> Float controls
                  </button>
                )}
              </>
            ) : (
              <>
                {!onPage && !share ? (
                  <button type="button" className="btn btn-primary btn-lg" disabled={!supported} onClick={chooseTab}>
                    Choose tab or window
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-lg" disabled={!canRecord} onClick={record}>
                    <span className="rec-dot" /> Record
                  </button>
                )}
                {onPage && !pageUrl ? (
                  <span className="dock-hint">Load a page first</span>
                ) : (
                  <span className="dock-hint">
                    or press <kbd>R</kbd>
                  </span>
                )}
              </>
            )}
          </footer>
        </main>
      </div>

      {rolling && <TitleClock elapsed={elapsed} running={phase === "recording"} />}
      {floating.target &&
        createPortal(
          <div className="floating">
            <TransportControls recorder={recorder} mic={mic} />
          </div>,
          floating.target.document.body
        )}
      <TakesDialog
        takes={takes}
        selectedId={openTakeId}
        onSelect={setOpenTakeId}
        onUpdate={updateTake}
        onRemove={removeTake}
      />
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
}

/** Puts the time in the tab's title, so it can be seen from other tabs. */
function TitleClock({ elapsed, running }: { elapsed: Recorder["elapsed"]; running: boolean }) {
  const seconds = useElapsed(elapsed, running);
  useEffect(() => {
    const original = document.title;
    return () => {
      document.title = original;
    };
  }, []);
  useEffect(() => {
    document.title = `${running ? "●" : "Paused"} ${formatTime(seconds)} ScreenCap`;
  }, [seconds, running]);
  return null;
}
