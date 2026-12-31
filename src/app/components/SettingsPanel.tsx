import type { ReactNode } from "react";
import { PRESETS, videoBitrate, AUDIO_BITRATE } from "../../core/encoding";
import { computeOutputSize, ratioLabel } from "../../core/geometry";
import { isBusy } from "../../core/types";
import type { FrameRate, Quality } from "../../core/types";
import type { Framing } from "../hooks/useFraming";
import { MIC_DEFAULT, MIC_OFF } from "../hooks/useMicrophone";
import type { Microphone } from "../hooks/useMicrophone";
import type { Recorder } from "../hooks/useRecorder";
import type { Settings } from "../hooks/useSettings";
import { Icon } from "./Icon";
import { LevelMeter } from "./LevelMeter";
import { NumberField } from "./NumberField";
import { Segmented } from "./Segmented";

/** Above this, the output is noticeably enlarged from what's captured. */
const UPSCALE_WARNING = 1.1;

const FIELDS = [
  { key: "w", label: "W", title: "Width" },
  { key: "h", label: "H", title: "Height" },
  { key: "x", label: "X", title: "Distance from the left" },
  { key: "y", label: "Y", title: "Distance from the top" },
] as const;

const COUNTDOWNS = [
  { value: 0, label: "Off" },
  { value: 3, label: "3 s" },
  { value: 5, label: "5 s" },
] as const;
const FRAME_RATES: { value: FrameRate; label: string }[] = [
  { value: 30, label: "30 fps" },
  { value: 60, label: "60 fps" },
];
const QUALITIES: { value: Quality; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "standard", label: "Standard" },
  { value: "high", label: "High" },
];

interface SettingsPanelProps {
  /** The controls for choosing what to record. */
  children: ReactNode;
  recorder: Recorder;
  /** Null until there's something to frame. */
  frame: Framing | null;
  /** Offer the floating controls: they only help when working in another tab or window. */
  offerFloating: boolean;
  /** Captured pixels per unit of the selection. */
  density: number;
  mic: Microphone;
  settings: Settings;
  onSettingsChange: (patch: Partial<Settings>) => void;
}

export function SettingsPanel(props: SettingsPanelProps) {
  const { children, recorder, frame, offerFloating, density, mic, settings, onSettingsChange } = props;
  const { phase, share } = recorder;
  const locked = isBusy(phase);

  return (
    <aside className="settings" aria-label="Recording settings">
      {children}
      {frame && <FrameSection frame={frame} density={density} settings={settings} disabled={locked} />}

      <section className="setting-group">
        <h2 className="setting-title">Sound</h2>
        <div className="setting-row">
          <span>Shared sound</span>
          {share?.audio ? (
            <LevelMeter track={share.audio} label="Shared sound level" />
          ) : (
            <span className="setting-note">{share ? "Not shared" : "Chosen when you share"}</span>
          )}
        </div>
        <div className="setting-row">
          <label htmlFor="microphone">Microphone</label>
          <select
            id="microphone"
            className="select"
            value={mic.choice}
            disabled={locked}
            onChange={(e) => void mic.choose(e.target.value)}
          >
            <option value={MIC_OFF}>Off</option>
            <option value={MIC_DEFAULT}>Default</option>
            {mic.devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        {mic.track && (
          <div className="setting-row">
            <span className="setting-note">{mic.muted ? "Muted" : locked ? "Your voice" : "Say something to test it"}</span>
            <LevelMeter track={mic.track} label="Microphone level" />
          </div>
        )}
      </section>

      <section className="setting-group">
        <h2 className="setting-title">Recording</h2>
        <div className="setting-row">
          <span>Countdown</span>
          <Segmented
            label="Countdown"
            options={COUNTDOWNS}
            value={settings.countdown}
            disabled={locked}
            onChange={(countdown) => onSettingsChange({ countdown })}
          />
        </div>
        <div className="setting-row">
          <span>Frame rate</span>
          <Segmented
            label="Frame rate"
            options={FRAME_RATES}
            value={settings.frameRate}
            disabled={locked}
            onChange={(frameRate) => onSettingsChange({ frameRate })}
          />
        </div>
        <div className="setting-row">
          <span>Quality</span>
          <Segmented
            label="Quality"
            options={QUALITIES}
            value={settings.quality}
            disabled={locked}
            onChange={(quality) => onSettingsChange({ quality })}
          />
        </div>
        {offerFloating && (
          <label className="setting-row" title="Shows pause and stop above your other windows while you record a tab or window">
            <span>Floating controls</span>
            <input
              type="checkbox"
              className="switch"
              checked={settings.floatingControls}
              disabled={locked}
              onChange={(e) => onSettingsChange({ floatingControls: e.target.checked })}
            />
          </label>
        )}
      </section>
    </aside>
  );
}

interface FrameSectionProps {
  frame: Framing;
  density: number;
  settings: Settings;
  disabled: boolean;
}

function FrameSection({ frame, density, settings, disabled }: FrameSectionProps) {
  const { selection, ratio, preset } = frame;
  const captured = { w: selection.w * density, h: selection.h * density };
  const output = computeOutputSize({ unit: "px", x: 0, y: 0, ...captured }, 0, 0, preset, selection.w / selection.h);
  const upscale = preset ? preset.width / captured.w : 1;
  const bitrate = videoBitrate(output, settings.frameRate, settings.quality) + AUDIO_BITRATE;
  const mbPerMinute = Math.round((bitrate * 60) / 8 / 1_000_000);

  return (
    <section className="setting-group">
      <h2 className="setting-title">Frame</h2>
      <div className="setting-row">
        <label htmlFor="output">Output</label>
        <select
          id="output"
          className="select"
          value={preset?.label ?? ""}
          disabled={disabled}
          onChange={(e) => frame.choosePreset(PRESETS.find((p) => p.label === e.target.value) ?? null)}
        >
          <option value="">Same as frame</option>
          {PRESETS.map((p) => (
            <option key={p.label} value={p.label}>
              {p.label}, {p.width} × {p.height}
            </option>
          ))}
        </select>
      </div>
      <div className="frame-fields">
        {FIELDS.map(({ key, label, title }) => (
          <NumberField
            key={key}
            label={label}
            title={title}
            value={Math.round(selection[key])}
            disabled={disabled}
            onCommit={(value) => frame.setField(key, value)}
          />
        ))}
      </div>
      <div className="setting-row">
        <span className="setting-note">
          {output.w} × {output.h}, up to {mbPerMinute} MB a minute
        </span>
        <button
          type="button"
          className="btn btn-xs"
          aria-pressed={Boolean(ratio)}
          disabled={disabled}
          title={ratio ? "Let the frame take any shape" : "Keep this shape while resizing"}
          onClick={frame.toggleLock}
        >
          <Icon name={ratio ? "lock" : "unlock"} size={13} />
          {ratio ? ratioLabel(ratio) : "Lock shape"}
        </button>
      </div>
      {upscale > UPSCALE_WARNING && (
        <p className="setting-warning">
          Enlarged {upscale.toFixed(1)}×, so it may look soft. Use a bigger frame or a smaller output.
        </p>
      )}
    </section>
  );
}
