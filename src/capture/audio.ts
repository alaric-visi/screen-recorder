// Combining and measuring sound. Nothing here plays back: connecting to the speakers would echo.

/** MediaRecorder records one audio track, so shared sound and the microphone have to be mixed. */
export function mixAudio(tracks: MediaStreamTrack[]): { track: MediaStreamTrack | undefined; close: () => void } {
  if (tracks.length < 2) return { track: tracks[0], close: () => {} };
  const context = new AudioContext();
  context.resume().catch(() => {});
  const output = context.createMediaStreamDestination();
  for (const track of tracks) context.createMediaStreamSource(new MediaStream([track])).connect(output);
  return { track: output.stream.getAudioTracks()[0], close: () => void context.close().catch(() => {}) };
}

/** Calls `onLevel` with 0–1 (-60 to 0 dB, falling smoothly) once per frame. Returns a stop function. */
export function measureLevel(track: MediaStreamTrack, onLevel: (level: number) => void): () => void {
  const context = new AudioContext();
  context.resume().catch(() => {});
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let level = 0;
  let raf = 0;
  const tick = () => {
    analyser.getFloatTimeDomainData(samples);
    const power = samples.reduce((sum, s) => sum + s * s, 0) / samples.length;
    const db = 10 * Math.log10(power || 1e-16);
    level = Math.max(Math.min(1, (db + 60) / 60), level * 0.9, 0);
    onLevel(level);
    raf = requestAnimationFrame(tick);
  };
  tick();
  return () => {
    cancelAnimationFrame(raf);
    context.close().catch(() => {});
  };
}
