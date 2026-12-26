import { dateTimeInput } from "../content/calendar";
import { translate as t } from "../i18n";
import { taskDates, type TaskView, type ProjectTask, type taskViewState } from "./project";

export default function TaskDates({
  task,
  state,
  zone,
  today,view,
}: {
  today?:string;view?:TaskView;
  task: ProjectTask["task"];
  state: ReturnType<typeof taskViewState>;
  zone: string;
}) {
  const dates=taskDates(task,zone);
  const active=view==="today" && today;
  const matched=active || (view==="upcoming"?state.next:undefined);
  const reasons=matched ? [
    dates.start && (active ? dates.start<=matched && !!dates.end && dates.end>=matched:dates.start===matched) && t("执行","Time slot"),
    task.plan && (active?task.plan.start<=matched && task.plan.end>=matched:task.plan.start===matched) && t("计划","Plan"),
    (dates.due===matched || active && state.dueOverdue) && t("截止","Due"),
    (dates.follow===matched || active && state.followOverdue) && t("跟进","Follow-up")
  ].filter(Boolean):[];
  const waiting = !task.done && task.waiting;
  if (!task.plan && !task.due && !task.slot && !waiting) return null;
  return (
    <div className="task-row-dates"
      title={reasons.length ? t("匹配","Matched")+" · "+reasons.join(" / "):undefined}>
      {!!reasons.length && <small className="task-match-reason">{t("匹配","Matched")} · {reasons.join(" / ")}</small>}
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
