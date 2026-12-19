import {
  addDays,
  dateTimeInput,
  type CalendarDocument,
} from "../content/calendar";
import {
  changeTrackedTask,
  scanTrackedTasks,
  setTaskPlan,
  type TrackedTask,
} from "../content/tasks";
import {
  distance,
  localMinutes,
  movedInstant,
  type Scope,
} from "../calendar/repeatRules";
import { reminder, seriesInfo } from "./recurrence";
import type { CalendarPatch } from "../calendar/ProjectCalendar";
import { translate as t } from "../i18n";

export const exception = "<!--inkstone-exception:v1-->";
const dayOf = (task: TrackedTask) =>
  task.slot
    ? dateTimeInput(task.slot.start, task.slot.zone).slice(0, 10)
    : undefined;

function differences(a: TrackedTask, b: TrackedTask) {
  const days = (start?: string, end?: string) =>
    start && end ? distance(start, end) : 0;
  const slot = a.slot && b.slot && a.slot.zone === b.slot.zone;
  return {
    start: days(a.plan?.start, b.plan?.start),
    end: days(a.plan?.end, b.plan?.end),
    due: days(a.due, b.due),
    follow: days(a.followOn, b.followOn),
    slotStart: slot
      ? localMinutes(a.slot!.start, b.slot!.start, a.slot!.zone)
      : 0,
    slotEnd: slot ? localMinutes(a.slot!.end, b.slot!.end, a.slot!.zone) : 0,
    slotDays: slot ? days(dayOf(a), dayOf(b)) : 0,
  };
}
type Delta = ReturnType<typeof differences>;
const move = (content: string, task: TrackedTask, d: Delta) => {
  const next = { ...task };
  if (task.due && d.due) next.due = addDays(task.due, d.due);
  if (task.followOn && d.follow)
    next.followOn = addDays(task.followOn, d.follow);
  if (task.slot && (d.slotStart || d.slotEnd)) {
    const { start, end, zone } = task.slot;
    next.slot = {
      zone,
      start: movedInstant(start, zone, d.slotStart),
      end: movedInstant(end, zone, d.slotEnd),
    };
  }
  let changed = changeTrackedTask(content, task, next);
  if (task.plan && (d.start || d.end))
    changed = setTaskPlan(changed, task.id, {
      start: addDays(task.plan.start, d.start),
      end: addDays(task.plan.end, d.end),
    });
  return changed;
};
export function rescheduleRequest(
  docs: CalendarDocument[],
  patch: CalendarPatch,
) {
  if (
    !patch.content ||
    patch.occurrences ||
    !patch.documentId.startsWith("personal:")
  )
    return;
  const source = docs.find(
    (d) =>
      d.documentId === patch.documentId &&
      d.personal &&
      d.hash === patch.expectedHash,
  );
  const series = source && seriesInfo(source.content);
  if (!source || !series) return;
  const before = scanTrackedTasks(source.content)[0],
    after = scanTrackedTasks(patch.content)[0];
  if (!before || !after || after.done || before.done) return;
  const delta = differences(before, after);
  const changes = Boolean(
    delta.due ||
    delta.start ||
    delta.end ||
    delta.follow ||
    delta.slotStart ||
    delta.slotEnd,
  );
  if (!changes) return;
  const rows = docs
    .flatMap((doc) => {
      const info = doc.personal && seriesInfo(doc.content);
      if (
        !info ||
        info[1] !== series[1] ||
        source.documentId === doc.documentId
      )
        return [];
      const task = scanTrackedTasks(doc.content)[0];
      return task ? [{ doc, task, index: Number(info[3]) }] : [];
    })
    .sort((a, b) => a.index - b.index);
  const n = Number(series[3]);
  const skip = rows.filter(
    ({ task, doc }) => task.done || doc.content.includes(exception),
  );
  const others = rows.filter((r) => !skip.includes(r));
  const shifts = [
    delta.start,
    delta.end,
    delta.slotDays,
    delta.due,
    delta.follow,
  ].filter(Boolean);
  const common =
    shifts[0] && shifts.every((x) => x === shifts[0]) ? shifts[0] : 0;
  const linkable =
    !!common &&
    !!(
      (after.plan && !delta.start && !delta.end) ||
      (after.slot && !delta.slotStart && !delta.slotEnd) ||
      (after.due && !delta.due) ||
      (after.followOn && !delta.follow)
    );
  return {
    source,
    patch,
    before,
    after,
    n,
    others,
    skip,
    delta,
    linkable,
    common,
  };
}
export type Request = NonNullable<ReturnType<typeof rescheduleRequest>>;
export function previewMove(req: Request, scope: Scope, linked: boolean) {
  const { delta, common, patch, after, linkable, others, n } = req;
  let content = patch.content;
  if (linked && linkable) {
    content = move(content, after, {
      start: !delta.start && !delta.end ? common : 0,
      end: !delta.start && !delta.end ? common : 0,
      due: delta.due ? 0 : common,
      follow: delta.follow ? 0 : common,
      slotStart: !delta.slotStart && !delta.slotEnd ? common * 1440 : 0,
      slotEnd: !delta.slotStart && !delta.slotEnd ? common * 1440 : 0,
      slotDays: 0,
    });
  }
  if (scope === "one" && !content.includes(exception))
    content = content.trimEnd() + "\n\n" + exception;
  const current = scanTrackedTasks(content)[0];
  const shift = differences(req.before, current);
  const updates =
    scope === "one"
      ? []
      : others.flatMap(({ doc, task, index }) => {
          if (scope === "future" && index < n) return [];
          const changed = move(doc.content, task, shift);
          if (changed === doc.content) return [];
          return [
            {
              id: task.id,
              expectedHash: doc.hash,
              content: changed,
              index,
              task: scanTrackedTasks(changed)[0],
            },
          ];
        });
  const result: CalendarPatch = { ...patch, content };
  if (updates.length)
    result.occurrences = updates.map(({ id, expectedHash, content }) => ({
      id,
      expectedHash,
      content,
    }));
  return { result, current, updates };
}
export function dates(task: TrackedTask, content: string) {
  const stamp = task.slot
    ? dateTimeInput(task.slot.start, task.slot.zone).replace("T", " ")
    : undefined;
  const end = task.slot
    ? dateTimeInput(task.slot.end, task.slot.zone).replace("T", " ")
    : undefined;
  const due = task.due || task.plan?.start;
  return [
    task.plan ? task.plan.start + " – " + task.plan.end : "",
    task.due || "",
    stamp && end
      ? stamp +
        " – " +
        (stamp.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end) +
        " · " +
        task.slot!.zone
      : "",
    task.followOn || "",
    content.includes(reminder)
      ? stamp || (due ? due + " 09:00" : "")
      : t("关闭", "Off"),
  ];
}
