import { useState } from "react";
import type { KeyboardEvent } from "react";

interface NumberFieldProps {
  label: string;
  title: string;
  value: number;
  onCommit: (value: number) => void;
  disabled?: boolean;
}

/** Applies on Enter or on leaving the field, so half-typed numbers never move the frame. */
export function NumberField({ label, title, value, onCommit, disabled }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    const typed = parseInt(draft ?? "", 10);
    if (!Number.isNaN(typed) && typed !== value) onCommit(typed);
    setDraft(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") setDraft(null);
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const step = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1);
      onCommit((parseInt(draft ?? "", 10) || value) + step);
      setDraft(null);
    }
  };

  return (
    <label className="number-field" title={title}>
      <span aria-hidden="true">{label}</span>
      <input
        type="text"
        inputMode="numeric"
        className="field"
        aria-label={title}
        value={draft ?? value}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    </label>
  );
}
