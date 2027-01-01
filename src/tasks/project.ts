import {
  calendarBlocks,
  addDays,
  dateInZone,
  type CalendarDocument,
  type CalendarEvent,
} from "../content/calendar";
import { progressPrefix } from "../content/taskProgress";
import { planPrefix } from "../content/tasksPlan";
import { readTaskMarker, scanTrackedTasks, type TrackedTask } from "../content/tasks";
export interface ProjectTask {
  document: CalendarDocument;
  task: TrackedTask;
}
// Use the snapshot the user chose to open. A background refresh must leave an
// existing draft stale, but reopening the same line must read the new version.
export function taskFormKey(
  { document, task }: ProjectTask,
  scheduleAt?: Date | true,
) {
  return JSON.stringify([
    document.documentId,
    document.hash,
    task.id,
    task.line,
    scheduleAt instanceof Date ? scheduleAt.getTime() : scheduleAt,
  ]);
}

export interface PlanningSource {
  path: string;
  line: number;
  taskId?: string;
  documentId?: string;
  event?: { blockId: string; eventId: string };
}

export function resolvePlanningLine(content: string, source: PlanningSource) {
  if (source.event) {
    const { blockId, eventId } = source.event;
    const blocks = calendarBlocks(content).filter(
      (b) => b.data?.id === blockId,
    );
    if (
      blocks.length !== 1 ||
      blocks[0].data?.events.filter((e) => e.id === eventId).length !== 1
    )
      return undefined;
    return blocks[0].line;
  }
  if (!source.taskId) return source.line;
  const id = source.taskId.toLowerCase();
  const task = scanTrackedTasks(content).find(
    (row) => row.id.toLowerCase() === id,
  );
  return task && !task.duplicate ? task.line : undefined;
}

// The workspace adapter reuses unchanged documents across planning screens.
// Keep parsed rows for exactly the lifetime of those objects. A document title,
// path, or hash alone is not unique across spaces or unsaved edits.
type Projection = Pick<CalendarDocument, "hash" | "content" | "taskHash" | "taskRows"> & {
  rows: ProjectTask[];
};
const projection = new WeakMap<CalendarDocument, Projection>();

// Personal records usually contain just one taskLine. Avoid building a
// Markdown syntax tree per record for this unambiguous plain-text subset.
// Rich titles, progress, plans and legacy formats still use the full scanner.
function personalTaskLine(content: string): TrackedTask[] | undefined {
  if (content.length > 3600) return;
  const match = /^- \[([ x])\] ([\p{L}\p{N}\p{M} ，。！？、：；（）《》.!,?:;()-]+) (<!--inkstone-task:v1 [^<>\r\n]+-->)$/u.exec(content);
  if (!match || match[2] !== match[2].trim()) return;
  const meta = readTaskMarker(match[3]);
  if (!meta) return;
  return [{
    ...meta,
    title: match[2],
    done: match[1] === "x",
    line: 1,
    checkFrom: 3,
    titleFrom: 6,
    markerFrom: content.length - match[3].length,
    markerTo: content.length,
    duplicate: false,
  }];
}

function tasksForDocument(document: CalendarDocument) {
  const { hash, content, taskHash, taskRows } = document;
  const previous = projection.get(document);
  if (
    previous &&
    previous.content === content &&
    previous.hash === hash &&
    previous.taskRows === taskRows &&
    previous.taskHash === taskHash
  )
    return previous.rows;
  const staleProjection =
    previous &&
    previous.content !== content &&
    previous.taskRows === taskRows;
  const tasks =
    taskRows &&
    taskHash === hash &&
    !staleProjection &&
    !content.includes(planPrefix) &&
    !content.includes(progressPrefix)
      ? taskRows
      : (document.personal ? personalTaskLine(content) : undefined) ?? scanTrackedTasks(content);
  const rows = tasks.map((task) => ({ document, task }));
  projection.set(document, { hash, content, taskHash, taskRows, rows });
  return rows;
}

export function projectTasks(documents: CalendarDocument[]) {
  return documents.flatMap(tasksForDocument);
}
export type TaskFilter = "open" | "unscheduled" | "due" | "waiting" | "done";
export function filterTasks(
  rows: ProjectTask[],
  filter: TaskFilter,
  today: string,
) {
  const horizon = addDays(today, 8);
  return rows
    .filter(({ task }) => {
      if (filter === "done") return task.done;
      if (task.done) return false;
      if (filter === "unscheduled") return !task.slot;
      if (filter === "due") return !!task.due && task.due < horizon;
      if (filter === "waiting") return task.waiting;
      return true;
    })
    .sort(
      (a, b) =>
        (
          a.task.followOn ??
          a.task.due ??
          a.task.slot?.start ??
          "~"
        ).localeCompare(
          b.task.followOn ?? b.task.due ?? b.task.slot?.start ?? "~",
        ) ||
        a.document.title.localeCompare(b.document.title) ||
        a.task.line - b.task.line,
    );
}
export type TaskView =
  "today" | "upcoming" | "all" | "personal" | "pending" | "active" | "done" | "waiting" | "unscheduled" | "chat";

export function taskDates(task: TrackedTask, zone: string) {
  const start = task.slot && dateInZone(new Date(task.slot.start), zone);
  // End is exclusive, including a slot ending exactly at midnight.
  const end =
    task.slot &&
    dateInZone(new Date(new Date(task.slot.end).getTime() - 1), zone);
  return {
    due: task.due,
    follow: task.waiting ? task.followOn : undefined,
    start,
    end,
  };
}

export function taskViewState(
  { task, document }: ProjectTask,
  today: string,
  zone: string,
) {
  const { due, follow, start, end } = taskDates(task, zone);
  const dueOverdue = !task.done && Boolean(due && due < today);
  const followOverdue = !task.done && Boolean(follow && follow < today);
  const overdue = dueOverdue || followOverdue;
  const activeToday =
    Boolean(task.plan && task.plan.start <= today && task.plan.end >= today) ||
    due === today ||
    follow === today ||
    Boolean(start && end && start <= today && end >= today);
  const future = [due, follow, start, task.plan?.start]
    .filter((date): date is string => !!date && date > today)
    .sort()[0];
  const fromChat = document.chatTaskIds?.includes(task.id) ?? false;
  return {
    overdue,
    dueOverdue,
    followOverdue,
    today: overdue || activeToday,
    upcoming: !task.done && !!future,
    all: true,
    personal: !!document.personal,
    pending: !task.done && !task.inProgress,
    active: !task.done && !!task.inProgress,
    done: task.done,
    waiting: !task.done && !!task.waiting,
    unscheduled: !task.done && !task.slot,
    chat: fromChat,
    next: future,
    sort:
      [due, follow, start, task.plan?.start].filter(Boolean).sort()[0] ?? "~",
  };
}
export function taskCalendarRows(
  rows: ProjectTask[],
  zone: string,
  labels: { due: string; follow: string; slot: string; plan?: string },
) {
  return rows.flatMap((row) => {
    const { task, document } = row;
    if (task.duplicate) return [];
    const result: {
      key: string;
      event: CalendarEvent;
      source: string;
      origin: ProjectTask;
    }[] = [];
    function add(
      kind: keyof typeof labels,
      start: string,
      end: string,
      timeZone: string,
      allDay: boolean,
    ) {
      const key = "task:" + document.documentId + ":" + task.id + ":" + kind;
      result.push({
        key,
        origin: row,
        source: document.title,
        event: {
          id: key,
          title: (labels[kind] ?? "Plan") + " · " + task.title,
          start,
          end,
          timeZone,
          allDay,
          status: task.done ? "done" : "planned",
          notes: "",
        },
      });
    }
    if (task.plan)
      add("plan", task.plan.start, addDays(task.plan.end, 1), zone, true);
    if (task.due) add("due", task.due, addDays(task.due, 1), zone, true);
    if (!task.done && task.waiting && task.followOn)
      add("follow", task.followOn, addDays(task.followOn, 1), zone, true);
    if (task.slot)
      add("slot", task.slot.start, task.slot.end, task.slot.zone, false);
    return result;
  });
}
