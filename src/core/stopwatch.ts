/** Elapsed seconds, not counting pauses. */
export function createStopwatch(now: () => number = () => performance.now()) {
  let banked = 0;
  let startedAt: number | null = now();
  return {
    seconds: () => (banked + (startedAt === null ? 0 : now() - startedAt)) / 1000,
    pause() {
      if (startedAt === null) return;
      banked += now() - startedAt;
      startedAt = null;
    },
    resume() {
      startedAt ??= now();
    },
  };
}
