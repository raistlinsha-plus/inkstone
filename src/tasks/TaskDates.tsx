import { dateTimeInput } from "../content/calendar";
import { translate as t } from "../i18n";
import type { ProjectTask, taskViewState } from "./project";

export default function TaskDates({
  task,
  state,
  zone,
}: {
  task: ProjectTask["task"];
  state: ReturnType<typeof taskViewState>;
  zone: string;
}) {
  const waiting = !task.done && task.waiting;
  if (!task.plan && !task.due && !task.slot && !waiting) return null;
  return (
    <div className="task-row-dates">
      {task.plan && (
        <small data-date-kind="plan">
          {t("计划 ", "Plan ")}
          {task.plan.start} – {task.plan.end}
        </small>
      )}
      {task.due && (
        <small data-date-kind="due" data-late={state.dueOverdue || undefined}>
          {t("截止 ", "Due ")}
          {task.due}
          {state.dueOverdue && t(" · 已逾期", " · Overdue")}
        </small>
      )}
      {task.slot && (
        <small data-date-kind="slot">
          {t("执行 ", "Scheduled ")}
          {dateTimeInput(task.slot.start, zone).replace("T", " ")}
        </small>
      )}
      {waiting && (
        <small
          data-date-kind="follow"
          data-late={state.followOverdue || undefined}
        >
          {t("等回复", "Waiting")}
          {task.followOn && " · " + t("跟进 ", "Follow up ") + task.followOn}
          {state.followOverdue && t(" · 已逾期", " · Overdue")}
        </small>
      )}
    </div>
  );
}
