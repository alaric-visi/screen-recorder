import type { Notice } from "../hooks/useNotices";
import { Icon } from "./Icon";

export function NoticeList({ notices, onDismiss }: { notices: Notice[]; onDismiss?: (id: string) => void }) {
  if (notices.length === 0) return null;
  return (
    <div className="notices">
      {notices.map((notice) => (
        <div
          key={notice.id}
          role={notice.tone === "error" ? "alert" : "status"}
          className={`notice notice-${notice.tone}`}
        >
          <Icon name={notice.tone === "info" ? "info" : "warning"} />
          <p>{notice.text}</p>
          {onDismiss && (
            <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => onDismiss(notice.id)}>
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
