import { msg } from "../i18n";
import { SquarePen } from "lucide-react";
import type { ConversationSummary } from "./types";

export default function ConversationSidebar({
  conversations,
  activeId,
  disabled,
  loading,
  onNew,
  onSelect,
  activity,
}: {
  conversations: ConversationSummary[];
  activeId?: string;
  disabled: boolean;
  loading: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  activity?: (id: string) => string | undefined;
}) {
  const recent = conversations.filter(
    (row) => !row.archived || row.id === activeId,
  );
  return (
    <section className="workbench-history" aria-label={msg("最近会话")}>
      <button
        className="workbench-new-chat"
        type="button"
        title={msg("新建会话")}
        disabled={disabled}
        onClick={onNew}
      >
        <SquarePen size={16} aria-hidden="true" />
        {msg("新建会话")}
      </button>
      <h2>{msg("最近会话")}</h2>
      {!recent.length && (
        <p role="status">
          {loading ? msg("正在读取会话…") : msg("发送问题后，会话将出现在这里。")}
        </p>
      )}
      <ul>
        {recent.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              aria-current={activeId === row.id ? "true" : undefined}
              disabled={disabled}
              title={row.title}
              onClick={() => onSelect(row.id)}
            >
              <span>
                {row.title}
                {row.archived && msg(" · 已归档")}
                {activity?.(row.id) && <small className="conversation-activity">{activity(row.id)}</small>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
