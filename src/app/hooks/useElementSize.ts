import { useEffect, useState } from "react";
import type { Size } from "../../core/types";

/** Pass the first value as an element's `ref`; the second is its size, 0 × 0 until it's on the page. */
export function useElementSize() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ w: element.clientWidth, h: element.clientHeight }));
    observer.observe(element); // also reports the starting size
    return () => observer.disconnect();
  }, [element]);
  return [setElement, size] as const;
}
