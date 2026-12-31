import { useEffect, useState } from "react";

/** Whole seconds from `read`, kept up to date while `running`. */
export function useElapsed(read: () => number, running: boolean) {
  const [seconds, setSeconds] = useState(() => Math.floor(read()));
  useEffect(() => {
    const update = () => setSeconds(Math.floor(read()));
    update();
    if (!running) return;
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [read, running]);
  return seconds;
}
