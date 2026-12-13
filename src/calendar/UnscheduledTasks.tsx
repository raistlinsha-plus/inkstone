import { useEffect, useRef, useState } from "react";
import { Draggable } from "@fullcalendar/react/interaction";
import { CalendarClock, GripVertical } from "lucide-react";
import { translate as t } from "../i18n";
import type { ProjectTask } from "../tasks/project";

export function unscheduledKey({ document, task }: ProjectTask) {
  return JSON.stringify([document.documentId, document.hash, task.id]);
}

export default function UnscheduledTasks({
  items,
  week,
  locked,
  onSelect,
}: {
  items: ProjectTask[];
  week: boolean;
  locked: boolean;
  onSelect: (key: string) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(20);
  useEffect(() => {
    if (!holder.current || !week || locked) return;
    const drag = new Draggable(holder.current, {
      itemSelector: "button[data-task-key]:not(:disabled)",
      minDistance: 6,
      eventData: { duration: "01:00", create: false },
    });
    return () => drag.destroy();
  }, [week, locked]);
  const visible = items.filter(({ document, task }) =>
    [task.title, document.title].some((x) =>
      x.toLowerCase().includes(q.trim().toLowerCase()),
    ),
  );
  return (
    <details className="schedule-queue">
      <summary>
        <CalendarClock size={15} /> {t("待安排", "Unscheduled")} ·{" "}
        {items.length}
        <span>
          {week
            ? t("拖入周历或点击安排", "Drag to the week or click to schedule")
            : t("点击安排执行时间", "Click to schedule")}
        </span>
      </summary>
      {items.length > 8 && (
        <input
          type="search"
          aria-label={t("查找待安排任务", "Find unscheduled tasks")}
          placeholder={t("查找任务或文档", "Find task or note")}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setLimit(20);
          }}
        />
      )}
      <div ref={holder}>
        {visible.slice(0, limit).map((row) => (
          <button
            type="button"
            key={unscheduledKey(row)}
            disabled={locked || !!row.task.duplicate}
            data-task-key={unscheduledKey(row)}
            onClick={() => onSelect(unscheduledKey(row))}
          >
            {week && <GripVertical size={14} />}
            <strong>{row.task.title}</strong>
            <small>
              {row.document.title}
              {row.task.due && " · " + row.task.due}
              {row.task.duplicate && t(" · 标记重复", " · Duplicate ID")}
            </small>
          </button>
        ))}
        {!visible.length && (
          <span>{t("没有匹配的任务", "No matching tasks")}</span>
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
