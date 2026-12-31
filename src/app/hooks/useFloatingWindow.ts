import { useCallback, useEffect, useRef, useState } from "react";

// Document Picture-in-Picture (desktop Chrome and Edge 116+): a small always-on-top window.
type PictureInPicture = { requestWindow(options: { width: number; height: number }): Promise<Window> };
const { documentPictureInPicture } = globalThis as { documentPictureInPicture?: PictureInPicture };

export const canFloat = Boolean(documentPictureInPicture);

/** Render into `target.document.body` with a portal while it's open. */
export function useFloatingWindow() {
  const [target, setTarget] = useState<Window | null>(null);
  const targetRef = useRef<Window | null>(null);

  const close = useCallback(() => {
    targetRef.current?.close();
    targetRef.current = null;
    setTarget(null);
  }, []);

  /** Has to be called straight from a click or key press. */
  const open = useCallback(async () => {
    if (!documentPictureInPicture || targetRef.current) return;
    try {
      const win = await documentPictureInPicture.requestWindow({ width: 400, height: 92 });
      targetRef.current = win;
      win.document.title = "ScreenCap controls";
      win.document.documentElement.lang = "en";
      for (const node of document.querySelectorAll('style, link[rel="stylesheet"]')) {
        win.document.head.append(node.cloneNode(true));
      }
      win.addEventListener("pagehide", () => {
        if (targetRef.current !== win) return;
        targetRef.current = null;
        setTarget(null);
      });
      setTarget(win);
    } catch {
      // Refused. The controls on the page still work.
    }
  }, []);

  useEffect(() => close, [close]);

  return { target, open, close };
}
