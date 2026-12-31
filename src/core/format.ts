const pad = (n: number) => String(n).padStart(2, "0");

/** "04:09", or "1:04:09" from an hour up. */
export function formatTime(seconds: number) {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const rest = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return h > 0 ? `${h}:${rest}` : rest;
}

export function formatBytes(bytes: number) {
  const mb = bytes / (1024 * 1024);
  return mb < 1 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${mb.toFixed(1)} MB`;
}

/** "example.com-2026-10-16-143205": sorts by date, and two takes a minute apart don't clash. */
export function takeName(prefix: string, date: Date) {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${prefix}-${day}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Drops the characters Windows and macOS don't allow in file names. */
export function safeFileName(name: string) {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/^[.\s]+|[.\s]+$/g, "");
  return clean || "recording";
}
