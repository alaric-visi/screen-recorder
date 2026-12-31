import { useMemo, useState } from "react";

export type NoticeTone = "info" | "warning" | "error";

export interface Notice {
  /** Showing a notice with an existing id replaces it. */
  id: string;
  tone: NoticeTone;
  text: string;
}

export function useNotices() {
  const [list, setList] = useState<Notice[]>([]);
  const actions = useMemo(
    () => ({
      show: (id: string, tone: NoticeTone, text: string) =>
        setList((old) => [...old.filter((n) => n.id !== id), { id, tone, text }]),
      dismiss: (id: string) => setList((old) => old.filter((n) => n.id !== id)),
      clear: () => setList([]),
    }),
    []
  );
  return { list, ...actions };
}

export type NoticeActions = Omit<ReturnType<typeof useNotices>, "list">;
