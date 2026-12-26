import { useEffect, useRef, useState } from "react";
import { Draggable } from "@fullcalendar/react/interaction";
import { CalendarClock, ChevronDown, GripVertical } from "lucide-react";
import { translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import type { WorkspaceCalendarView } from "./projectCalendarView";
import type { ProjectTask } from "../tasks/project";

export function unscheduledKey({ document, task }: ProjectTask) {
  return JSON.stringify([document.documentId, document.hash, task.id]);
}

export default function UnscheduledTasks({
  items,
  view,
  locked,
  onSelect,
}: {
  items: ProjectTask[];
  view: WorkspaceCalendarView;
  locked: boolean;
  onSelect: (key: string) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(20);
  function search(value: string) {
    setQ(value);
    setLimit(20);
  }
  useEffect(() => {
    if (!holder.current || view === "agenda" || locked) return;
    const drag = new Draggable(holder.current, {
      itemSelector: "button[data-task-key]:not(:disabled)",
      minDistance: 6,
      eventData: {
        duration: view === "month" ? { days: 1 } : "01:00",
        create: false,
      },
    });
    return () => drag.destroy();
  }, [view, locked]);
  const visible = items.filter(({ document, task }) =>
    [task.title, document.title].some((x) =>
      x.toLowerCase().includes(q.trim().toLowerCase()),
    ),
  );
  return (
    <details
      className="schedule-queue"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          !event.currentTarget.open ||
          isImeEvent(event.nativeEvent)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (event.target instanceof HTMLInputElement && q) {
          search("");
          return;
        }
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary>
        <CalendarClock size={16} aria-hidden /> {t("未安排执行时段", "No time slot")}
        <span className="schedule-count">{items.length}</span>
        <span className="schedule-hint">
          {view === "week"
            ? t("拖入周历或点击安排", "Drag to the week or click to schedule")
            : view === "month"
              ? t("拖到日期或点击安排", "Drag to a date or click to schedule")
              : t("点击安排执行时间", "Click to schedule")}
        </span>
        <span className="schedule-toggle" aria-hidden>
          <span className="schedule-expand">{t("展开", "Expand")}</span>
          <span className="schedule-collapse">{t("收起", "Collapse")}</span>
          <ChevronDown size={16} />
        </span>
      </summary>
      {items.length > 8 && (
        <input
          type="search"
          aria-label={t("查找待安排任务", "Find unscheduled tasks")}
          placeholder={t("查找任务或文档", "Find task or note")}
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      )}
      <div className="schedule-items" ref={holder}>
        {visible.slice(0, limit).map((row) => (
          <button
            type="button"
            key={
              row.task.duplicate
                ? unscheduledKey(row) + ":" + row.task.line
                : unscheduledKey(row)
            }
            disabled={locked || !!row.task.duplicate}
            data-task-key={unscheduledKey(row)}
            title={[row.task.title, row.document.title, row.task.due && t("截止 ","Due ")+row.task.due].filter(Boolean).join(" · ")}
            onClick={() => onSelect(unscheduledKey(row))}
          >
            {view !== "agenda" && <GripVertical size={14} aria-hidden />}
            <strong>{row.task.title}</strong>
            <small>
              {row.document.title}
              {row.task.due && t(" · 截止 "," · Due ") + row.task.due}
              {row.task.duplicate && t(" · 标记重复", " · Duplicate ID")}
            </small>
          </button>
        ))}
        {!visible.length && (
          <span role="status">{t("没有匹配的任务", "No matching tasks")}</span>
        )}
        {visible.length > limit && (
          <button type="button" onClick={() => setLimit(limit + 20)}>
            {t("显示更多", "Show more")}
          </button>
        )}
      </div>
    </details>
  );
}
