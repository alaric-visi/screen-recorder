import { useCallback, useEffect, useRef, useState } from "react";
import { takeName } from "../../core/format";
import type { Recording, Take } from "../../core/types";

/** Recordings made since the page was opened, newest first. They're held in memory until deleted. */
export function useTakes() {
  const [takes, setTakes] = useState<Take[]>([]);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const open = urls.current;
    return () => open.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const add = useCallback((recording: Recording, prefix: string): string => {
    const url = URL.createObjectURL(recording.blob);
    urls.current.add(url);
    const take = { ...recording, id: crypto.randomUUID(), name: takeName(prefix, new Date()), url, saved: false };
    setTakes((list) => [take, ...list]);
    return take.id;
  }, []);

  const update = useCallback((id: string, patch: Partial<Pick<Take, "name" | "saved">>) => {
    setTakes((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const remove = useCallback((take: Take) => {
    URL.revokeObjectURL(take.url);
    urls.current.delete(take.url);
    setTakes((list) => list.filter((t) => t.id !== take.id));
  }, []);

  return { takes, add, update, remove };
}
