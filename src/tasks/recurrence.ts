import { addDays, dateInZone, dateTimeInput } from "../content/calendar";
import {
  taskLine,
  setTaskPlan,
  scanTrackedTasks,
  type TaskHelpDraft,
} from "../content/tasks";
import { translate as t } from "../i18n";
import { offset, rules, movedInstant } from "../calendar/repeatRules";
import { chatOrigin } from "./TaskChat";
export const seriesInfo = (content: string) =>
  /^<!--inkstone-series:v1 ([a-f0-9-]{36}) (1|7|5|31|32) (\d+) (\d+)-->$/m.exec(
    content,
  );
export const reminder = "<!--inkstone-reminder:v1-->";
export function withReminder(content: string, enabled: boolean) {
  if (content.includes(reminder) === enabled) return content;
  return enabled
    ? content.trimEnd() + "\n\n" + reminder
    : content.replace(/\n*<!--inkstone-reminder:v1-->/, "");
}
// Materialize a bounded series in one atomic write. Dates and reminders are per instance.
export function repeatTask(
  task: TaskHelpDraft,
  interval: number,
  count: number,
  alert: boolean,
  fromChat = false,
) {
  if (
    !rules.includes(interval) ||
    !Number.isInteger(count) ||
    count < 2 ||
    count > 52 ||
    (!task.due && !task.plan && !task.slot) ||
    task.done
  )
    throw Error(
      t(
        "请先给未完成的任务设定日期，重复次数为 2 到 52 次。",
        "Choose a date for an open task and 2–52 occurrences.",
      ),
    );
  const anchor = task.slot
    ? dateTimeInput(task.slot.start, task.slot.zone).slice(0, 10)
    : (task.plan?.start ?? task.due!);
  return Array.from({ length: count }, (_, i) => {
    const days = offset(anchor, interval, i),
      id = i ? crypto.randomUUID() : task.id;
    const shift = (day: string) => addDays(day, days);
    const instant = (value: string) =>
      movedInstant(value, task.slot!.zone, days * 1440);
    const slot = task.slot;
    const draft = {
      ...task,
      id,
      due: task.due && shift(task.due),
      followOn: task.followOn && shift(task.followOn),
      slot: slot && {
        zone: slot.zone,
        start: instant(slot.start),
        end: instant(slot.end),
      },
    };
    let content = taskLine(draft);
    if (task.plan)
      content = setTaskPlan(content, id, {
        start: shift(task.plan.start),
        end: shift(task.plan.end),
      });
    if (fromChat) content += "\n\n" + chatOrigin;
    const series =
      "<!--inkstone-series:v1 " +
      task.id +
      " " +
      interval +
      " " +
      (i + 1) +
      " " +
      count +
      "-->";
    return {
      id,
      content: withReminder(content.trimEnd() + "\n\n" + series, alert),
    };
  });
}
export function dueReminder(
  content: string,
  now: Date,
  pending: Record<string, number> = {},
) {
  if (!content.includes(reminder)) return;
  const task = scanTrackedTasks(content)[0];
  if (!task || task.done) return;
  const today = dateInZone(now);
  const day = task.slot
    ? dateInZone(new Date(task.slot.start))
    : task.due || task.plan?.start;
  if (!day) return;
  // Keep outstanding occurrences after midnight, without inventing missed
  // notifications for dates when the app was not running.
  const id = task.id + "@" + (task.slot?.start || day);
  if (
    day < today
      ? !Object.hasOwn(pending, id)
      : day > today ||
        (task.slot
          ? Date.parse(task.slot.start) > now.getTime()
          : now.getHours() < 9)
  )
    return;
  return { id, taskId: task.id, title: task.title };
}
