import { describe, expect, it } from "vitest";
import { videoBitrate } from "../src/core/encoding";
import { formatBytes, formatTime, safeFileName, takeName } from "../src/core/format";
import { hostLabel, parsePageUrl } from "../src/core/page-url";
import { createStopwatch } from "../src/core/stopwatch";

describe("format", () => {
  it("formats times, with hours only when needed", () => {
    expect(formatTime(0)).toBe("00:00");
    expect(formatTime(249.9)).toBe("04:09");
    expect(formatTime(3849)).toBe("1:04:09");
  });

  it("formats sizes", () => {
    expect(formatBytes(10)).toBe("1 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });

  it("names takes by date and time", () => {
    expect(takeName("example.com", new Date(2026, 9, 6, 4, 3, 2))).toBe("example.com-2026-10-06-040302");
  });

  it("makes typed names safe to save", () => {
    expect(safeFileName("../Q3: demo?")).toBe("-Q3- demo-");
    expect(safeFileName(" . ")).toBe("recording");
  });
});

describe("parsePageUrl", () => {
  const own = "http://localhost:5173";

  it("adds https when it's missing", () => {
    expect(parsePageUrl(" example.com/a ", own)).toBe("https://example.com/a");
    expect(parsePageUrl("http://localhost:3000", own)).toBe("http://localhost:3000/");
  });

  it.each(["", "ftp://example.com", "https://", "javascript://x"])("refuses %j", (input) => {
    expect(() => parsePageUrl(input, own)).toThrow("Enter a web address");
  });

  it("refuses its own origin", () => {
    expect(() => parsePageUrl("http://localhost:5173/x", own)).toThrow("sandbox");
  });

  it("labels files with the host", () => {
    expect(hostLabel("https://www.example.com/a")).toBe("example.com");
  });
});

it("doesn't count pauses", () => {
  let now = 0;
  const watch = createStopwatch(() => now);
  now = 2000;
  watch.pause();
  now = 9000;
  watch.pause();
  expect(watch.seconds()).toBe(2);
  watch.resume();
  now = 10_000;
  expect(watch.seconds()).toBe(3);
});

it("scales the bitrate with size, rate and quality, within limits", () => {
  const hd = { w: 1920, h: 1080 };
  expect(videoBitrate(hd, 60, "standard")).toBe(2 * videoBitrate(hd, 30, "standard"));
  expect(videoBitrate({ w: 100, h: 100 }, 30, "low")).toBe(1_500_000);
  expect(videoBitrate({ w: 3840, h: 2160 }, 60, "high")).toBe(40_000_000);
});
