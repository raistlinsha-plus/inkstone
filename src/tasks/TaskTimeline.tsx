import type { TaskTree } from "./useTaskTree";
import { BranchToggle } from "./TaskTreeUI";
import { pathLabel } from "./tree";
import PlanningHint from "../calendar/PlanningHint";
import { rowId, useRowDrag, mergeOrder } from "./timelineOrder";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileText,
  LocateFixed,
} from "lucide-react";
import { Temporal } from "temporal-polyfill";
import { addDays, validDate, dateTimeInput } from "../content/calendar";
import { validTaskPlan, type TaskPlan } from "../content/tasksPlan";
import { translate as t, useLocale } from "../i18n";
import { statusItems } from "./progress";
import { taskStatus } from "../content/tasks";
import { taskDates, type ProjectTask, type PlanningSource } from "./project";
import "./task-timeline.css";

type Props = {
  initialDay?: string;
  tree?: TaskTree;
  order?: string[];
  onOrder?: (ids: string[]) => void;
  rows: { row: ProjectTask }[];
  locked: boolean;
  today: string;
  zone: string;
  onEdit: (row: ProjectTask) => void;
  onOpen: (source: PlanningSource) => void;
  onCalendar: (day: string) => void;
  onPlan: (row: ProjectTask, plan: TaskPlan) => void;
};
type Scale = "day" | "week" | "month";
type Adjustment = "start" | "end" | "move" | "new";
type Gesture = {
  origin: ProjectTask;
  action: Adjustment;
  x: number;
  day: string;
  dayWidth: number;
  pointer: number;
  plan?: TaskPlan;
};
const short = (d: string) => Number(d.slice(5, 7)) + "/" + Number(d.slice(-2));
const days = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 86400000;
const keyOf = ({ document, task }: ProjectTask) =>
  document.documentId + ":" + task.id + ":" + task.line;

export function timeAxis(anchor: string, scale: Scale) {
  const date = Temporal.PlainDate.from(anchor);
  const first =
    scale === "month"
      ? date.with({ day: 1 })
      : date.subtract({ days: date.dayOfWeek - 1 });
  const count = scale === "day" ? 7 : scale === "week" ? 4 : 3;
  const step = (i: number) =>
    scale === "month"
      ? first.add({ months: i })
      : first.add({ days: i * (scale === "day" ? 1 : 7) });
  const start = first.toString(),
    end = step(count).toString();
  const ticks = Array.from({ length: count }, (_, i) => ({
    at: step(i),
    length: step(i).until(step(i + 1)).days,
  }));
  return {
    start,
    end,
    ticks,
    length: days(start, end),
    prev: step(-count).toString(),
    next: end,
  };
}
export function adjustPlan(
  plan: TaskPlan | undefined,
  day: string,
  delta: number,
  action: Adjustment,
): TaskPlan {
  if (!plan || action === "new")
    return {
      start: addDays(day, Math.min(0, delta)),
      end: addDays(day, Math.max(0, delta)),
    };
  const start = addDays(plan.start, delta),
    end = addDays(plan.end, delta);
  if (action === "start")
    return { start: start > plan.end ? plan.end : start, end: plan.end };
  if (action === "end")
    return { start: plan.start, end: end < plan.start ? plan.start : end };
  return { start, end };
}

export default function TaskTimeline({
  initialDay,
  tree,
  order = [],
  onOrder,
  rows,
  locked,
  today,
  zone,
  onEdit,
  onOpen,
  onCalendar,
  onPlan,
}: Props) {
  const { language } = useLocale();
  const statuses = statusItems();
  const [anchor, setAnchor] = useState(initialDay ?? today);
  const [scale, setScale] = useState<Scale>("day");
  const [limit, setLimit] = useState(80);
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<{
    key: string;
    plan: TaskPlan;
  } | null>(null);
  const axis = timeAxis(anchor, scale);
  const x = (day: string) => days(axis.start, day);
  const percent = (n: number) => (100 * n) / axis.length + "%";
  const todayX = x(today);
  const first = axis.ticks[0].at;
  const last = Temporal.PlainDate.from(axis.end).subtract({ days: 1 });
  const fmt = (date: Temporal.PlainDate, year: boolean, day: boolean) =>
    date.toLocaleString(language, {
      year: year ? "numeric" : undefined,
      month: "short",
      day: day ? "numeric" : undefined,
    });
  const heading =
    first.year === last.year && first.month === last.month
      ? fmt(first, true, false)
      : fmt(first, true, false) +
        " – " +
        fmt(last, first.year !== last.year, false);
  const planned = rows.filter((r) => r.row.task.plan);
  const pending = rows.filter((r) => !r.row.task.plan);
  const rank = new Map(order.map((id, i) => [id, i]));
  const grouping =
    !!tree &&
    (tree.data.sequence.some((b) => b.parent) || tree.tree.nodes.length > 0);
  const ordered = grouping ? rows.slice() : [...planned, ...pending];
  if (!grouping && order.length)
    ordered.sort(
      (a, b) =>
        (rank.get(rowId(a.row)) ?? Infinity) -
        (rank.get(rowId(b.row)) ?? Infinity),
    );
  const ids = ordered.map(({ row }) => rowId(row));
  const sortRows = useRowDrag(ids, locked, (from, to, after) =>
    tree
      ? tree.move(from, to, after ? "after" : "before")
      : onOrder?.(mergeOrder(order, ids, from, to, after)),
  );
  const outside = planned.filter(
    ({ row: { task } }) =>
      task.plan!.end < axis.start || task.plan!.start >= axis.end,
  );
  function cancel() {
    gesture.current = null;
    setPreview(null);
  }
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
    };
  }, []);
  useEffect(() => {
    cancel();
  }, [anchor, scale, locked]);
  function cellAt(x: number, track: DOMRect) {
    return Math.max(
      0,
      Math.min(
        axis.length - 1,
        Math.floor(((x - track.left) * axis.length) / track.width),
      ),
    );
  }
  // The pointer hint is local to the track. Never re-render a long task list
  // on each pixel of movement over an unplanned row.
  function hint(e: PointerEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (
      e.pointerType === "touch" ||
      (e.target as Element).closest(".tl-marker")
    ) {
      delete el.dataset.hint;
      return;
    }
    const cell = cellAt(e.clientX, el.getBoundingClientRect());
    if (el.dataset.hint === String(cell)) return;
    el.dataset.hint = String(cell);
    el.style.setProperty("--tl-x", percent(cell));
    el.style.setProperty("--tl-w", percent(1));
    el.dataset.day = short(addDays(axis.start, cell));
  }
  function begin(e: PointerEvent<HTMLDivElement>, row: ProjectTask) {
    if (
      e.button !== 0 ||
      locked ||
      gesture.current ||
      row.task.duplicate ||
      row.task.planConflict
    )
      return;
    const action = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-adjust]",
    )?.dataset.adjust as Adjustment | undefined;
    if (!action && (row.task.plan || (e.target as Element).closest("button")))
      return;
    const track = e.currentTarget.getBoundingClientRect(),
      dayWidth = track.width / axis.length;
    if (!dayWidth) return;
    const startCell = cellAt(e.clientX, track);
    const day = addDays(axis.start, startCell);
    delete e.currentTarget.dataset.hint;
    gesture.current = {
      origin: row,
      x: e.clientX,
      day,
      action: action ?? "new",
      dayWidth,
      pointer: e.pointerId,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function drag(e: PointerEvent<HTMLDivElement>, finish = false) {
    const active = gesture.current;
    if (!active || active.pointer !== e.pointerId) return;
    const { origin, day, x, action, dayWidth } = active;
    // A new range is anchored to calendar cells, even if the press was
    // right next to a boundary. Existing bars move by the pointer delta.
    const delta =
      action === "new"
        ? cellAt(e.clientX, e.currentTarget.getBoundingClientRect()) -
          days(axis.start, day)
        : Math.round((e.clientX - x) / dayWidth);
    if (action !== "new" && !active.plan && Math.abs(e.clientX - x) < 4) {
      if (finish) {
        cancel();
        if (!locked) onEdit(origin);
      }
      return;
    }
    const plan = adjustPlan(origin.task.plan, day, delta, action);
    if (!validTaskPlan(plan)) {
      cancel();
      return;
    }
    if (!finish) {
      if (plan.start !== active.plan?.start || plan.end !== active.plan?.end) {
        active.plan = plan;
        setPreview({ key: keyOf(origin), plan });
      }
      return;
    }
    cancel();
    if (
      !locked &&
      (plan.start !== origin.task.plan?.start ||
        plan.end !== origin.task.plan?.end)
    )
      onPlan(origin, plan);
  }

  function entry({ row }: { row: ProjectTask }) {
    const { task, document: doc } = row;
    const key = keyOf(row);
    const dragging = preview?.key === key;
    const plan = dragging ? preview.plan : task.plan;
    const { due, follow, start: slot } = taskDates(task, zone);
    const left = plan ? x(plan.start) : 0,
      right = plan ? x(plan.end) + 1 : 0;
    const inFrame = left < axis.length && right > 0;
    const duration = right - left;
    const inactive = locked || task.duplicate || !!task.planConflict;
    const desc = plan
      ? plan.start + " – " + plan.end
      : t("待计划", "Unplanned");
    const status = taskStatus(task);
    const b = tree?.get(row);
    const summary = b?.range;
    const path = b && b.parent ? pathLabel(b) : "";

    const [Status, statusLabel] = statuses[status];
    // In a three-month overview adjacent dates may be only a few pixels
    // apart. Give each marker a distinct target while keeping its true date.
    const markers = (
      [
        ["due", due, t("截止", "Due")],
        ["follow", follow, t("跟进", "Follow up")],
        ["slot", slot, t("执行", "Time slot")],
      ] as const
    )
      .flatMap(([kind, date, label]) =>
        date && date >= axis.start && date < axis.end
          ? [
              {
                kind,
                date,
                label,
                when:
                  kind === "slot" && task.slot
                    ? dateTimeInput(task.slot.start, zone).replace("T", " ")
                    : date,
              },
            ]
          : [],
      )
      .sort((a, b) => a.date.localeCompare(b.date));
    function markerPosition(index: number): string {
      const current = markers[index].date;
      const siblings = markers.filter((m) => m.date === current);
      const shift =
        (siblings.indexOf(markers[index]) - (siblings.length - 1) / 2) * 24;
      const left = percent(x(current) + 0.5);
      const prior =
        index === 0 ? "12px" : "calc(" + markerPosition(index - 1) + " + 24px)";
      return (
        "clamp(" +
        prior +
        ", calc(" +
        left +
        " + " +
        shift +
        "px), calc(100% - " +
        (12 + 24 * (markers.length - index - 1)) +
        "px))"
      );
    }
    return (
      <div
        className="tl-row"
        data-row-id={rowId(row)}
        data-drop={sortRows.mark(rowId(row))}
        data-sorting={sortRows.moving(rowId(row)) || undefined}
        key={key}
        data-state={status}
      >
        <div
          className="tl-task"
          style={{
            paddingInlineStart:
              6 +
              Math.max(
                0,
                Math.min(3, (b?.depth ?? 0) - (tree?.focus?.depth ?? 0)),
              ) *
                9,
          }}
        >
          {onOrder && sortRows.grip(rowId(row), task.title)}
          {tree && b && grouping && <BranchToggle tree={tree} b={b} />}
          <button
            type="button"
            className="tl-title"
            disabled={locked}
            onClick={() => onEdit(row)}
            aria-description={statusLabel + " · " + desc}
            title={
              (path ? path + " › " : "") +
              task.title +
              " · " +
              statusLabel +
              " · " +
              desc +
              "\n" +
              doc.title
            }
          >
            <Status size={14} />
            <span>
              {path && b && (!tree?.shown.has(b.parent!.id) || b.depth > 3) && (
                <small className="tr-tl-path">{path}</small>
              )}
              {task.title}
            </span>
          </button>
          {tree && b && !task.duplicate && (
            <button
              className="tr-more"
              type="button"
              title={t("管理分支", "Manage branch")}
              aria-label={t("管理分支", "Manage branch") + " · " + task.title}
              onClick={() => tree.action(b, "branch")}
            >
              ···
            </button>
          )}
          {doc.personal ? null : (
            <button
              type="button"
              className="tl-source"
              aria-label={t("打开原文", "Open source") + " · " + task.title}
              title={doc.title}
              disabled={locked}
              onClick={() =>
                onOpen({
                  documentId: doc.documentId,
                  path: doc.path,
                  line: task.line,
                  taskId: task.id,
                })
              }
            >
              <FileText size={13} />
            </button>
          )}
        </div>
        <div
          className="tl-track"
          data-scale={scale}
          onPointerDown={(e) => begin(e, row)}
          onPointerMove={(e) =>
            !gesture.current && !plan && !inactive ? hint(e) : drag(e)
          }
          onPointerLeave={(e) => {
            delete e.currentTarget.dataset.hint;
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onPointerUp={(e) => drag(e, true)}
        >
          {axis.ticks.map((tick) => (
            <span
              key={tick.at.toString()}
              className="tl-cell"
              data-rest={scale === "day" && tick.at.dayOfWeek >= 6}
              style={{ width: percent(tick.length) }}
            />
          ))}
          {todayX >= 0 && todayX < axis.length && (
            <span
              className="tl-today"
              style={{ left: percent(todayX + 0.5) }}
            />
          )}
          {task.duplicate || task.planConflict ? (
            <button
              className="tl-issue"
              type="button"
              disabled={locked}
              onClick={() => onEdit(row)}
            >
              {task.duplicate
                ? t("ID 重复", "Duplicate ID")
                : t("计划需核对", "Check plan")}
            </button>
          ) : !plan ? (
            <button
              type="button"
              className="tl-empty"
              disabled={inactive}
              data-adjust="new"
              onClick={(e) => {
                if (!e.detail) onEdit(row);
              }}
              aria-label={t("添加计划", "Add plan") + " · " + task.title}
            >
              {t("点选一天，拖选多天", "Click a day or drag a range")}
            </button>
          ) : !inFrame ? (
            <button
              type="button"
              className="tl-locate"
              title={desc}
              style={left >= axis.length ? { right: 6 } : { left: 6 }}
              onClick={() => setAnchor(plan.start)}
            >
              {right <= 0 && <ChevronLeft size={12} />}
              {short(plan.start)} – {short(plan.end)}
              {left >= axis.length && <ChevronRight size={12} />}
            </button>
          ) : (
            <button
              type="button"
              data-adjust="move"
              className="tl-bar"
              data-drag={dragging}
              disabled={inactive}
              title={
                desc +
                " · " +
                t("拖动调整计划，点击编辑", "Drag to move or click to edit")
              }
              aria-label={task.title + " · " + desc}
              style={{
                left: percent(Math.max(0, left)),
                width: percent(
                  Math.min(axis.length, right) - Math.max(0, left),
                ),
                borderTopLeftRadius: left < 0 ? 0 : undefined,
                borderBottomLeftRadius: left < 0 ? 0 : undefined,
                borderTopRightRadius: right > axis.length ? 0 : undefined,
                borderBottomRightRadius: right > axis.length ? 0 : undefined,
              }}
              onClick={(e) => {
                if (!e.detail) onEdit(row);
              }}
            >
              {left >= 0 && <i data-adjust="start" />}
              <span>
                {duration}
                {t(" 天", " d")}
              </span>
              {right <= axis.length && <i data-adjust="end" />}
            </button>
          )}
          {summary && summary.end >= axis.start && summary.start < axis.end && (
            <span
              className="tr-range"
              title={
                (b?.partial
                  ? t("当前筛选", "Current selection")
                  : t("子任务计划", "Subtask plans")) +
                " · " +
                summary.start +
                " – " +
                summary.end
              }
              style={{
                left: percent(Math.max(0, x(summary.start))),
                width: percent(
                  Math.min(axis.length, x(summary.end) + 1) -
                    Math.max(0, x(summary.start)),
                ),
              }}
            />
          )}
          {markers.map(({ kind, date, label, when }, i) => (
            <button
              key={kind}
              type="button"
              className={"tl-marker " + kind}
              disabled={locked}
              data-late={
                (!task.done && kind !== "slot" && date < today) || undefined
              }
              title={label + " · " + when + " · " + task.title}
              aria-label={label + " · " + when + " · " + task.title}
              aria-description={t("在日历中定位", "Show in calendar")}
              style={{ left: markerPosition(i) }}
              onClick={() => onCalendar(date)}
            />
          ))}
        </div>
      </div>
    );
  }
  return (
    <section
      className="task-timeline"
      aria-label={t("个人甘特图", "Personal Gantt chart")}
    >
      <PlanningHint selector=".tl-track [title], .tl-title[title]" />
      <div className="tl-tools">
        <strong>{heading}</strong>
        {tree?.found.some((b) => b.partial && !!b.range) && (
          <small>{t("子项跨度 · 当前筛选", "Subtask plans · Filtered")}</small>
        )}
        <div className="tl-controls">
          <button
            type="button"
            disabled={locked || !validDate(axis.prev)}
            aria-label={t("上一段", "Previous period")}
            onClick={() => setAnchor(axis.prev)}
          >
            <ChevronLeft size={15} />
          </button>
          <button type="button" onClick={() => setAnchor(today)}>
            {t("今天", "Today")}
          </button>
          <button
            type="button"
            disabled={locked || !validDate(axis.next)}
            aria-label={t("下一段", "Next period")}
            onClick={() => setAnchor(axis.next)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
        {outside.length > 0 && (
          <button
            type="button"
            className="tl-focus"
            title={
              t("跳到区间外的计划", "Show next offscreen plan") +
              " · " +
              outside[0].row.task.plan!.start
            }
            onClick={() => setAnchor(outside[0].row.task.plan!.start)}
          >
            <LocateFixed size={15} />
            {t(
              outside.length + " 项计划在区间外",
              outside.length + " outside this period",
            )}
          </button>
        )}
        <div
          className="tl-scale"
          role="group"
          aria-label={t("时间刻度", "Timescale")}
        >
          {(
            [
              ["day", t("日", "Day")],
              ["week", t("周", "Week")],
              ["month", t("月", "Month")],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setScale(k)}
              aria-pressed={scale === k}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <span className="tl-sr" role="status">
        {sortRows.message}
      </span>
      <div className="tl-scroll">
        <div className="tl-row tl-head">
          <div className="tl-task">
            {t("任务", "Tasks")}
            <small>{rows.length}</small>
          </div>
          <div className="tl-track">
            {axis.ticks.map(({ at, length }) => {
              const date = at.toString();
              const label =
                scale === "day"
                  ? at.toLocaleString(language, { weekday: "short" })
                  : scale === "week"
                    ? short(date) + " – " + short(addDays(date, 6))
                    : fmt(at, false, false);
              return (
                <button
                  type="button"
                  key={date}
                  className="tl-cell"
                  style={{ width: percent(length) }}
                  data-current={date <= today && addDays(date, length) > today}
                  title={t("在日历中打开", "Open in calendar") + " · " + date}
                  disabled={locked}
                  onClick={() => onCalendar(date)}
                >
                  {label}
                  {scale === "day" && <b>{at.day}</b>}
                </button>
              );
            })}
          </div>
        </div>
        {ordered.slice(0, limit).map((item, index) => (
          <Fragment key={rowId(item.row)}>
            {!grouping && !order.length && index === planned.length && (
              <div className="tl-unplanned">
                {t("待计划", "Unplanned")} <small>{pending.length}</small>
              </div>
            )}
            {entry(item)}
          </Fragment>
        ))}
        {rows.length > limit && (
          <button
            type="button"
            className="tl-more"
            onClick={() => setLimit((v) => v + 80)}
          >
            {t("显示更多", "Show more")} · {limit}/{rows.length}
          </button>
        )}
        {!rows.length && (
          <p className="task-quiet">
            {t("这里还没有任务。", "No tasks in this view.")}
          </p>
        )}
      </div>
      <footer>
        {preview ? (
          <strong>
            {preview.plan.start} – {preview.plan.end} ·{" "}
            {days(preview.plan.start, preview.plan.end) + 1}
            {t(" 天　Esc 取消", " days · Esc to cancel")}
          </strong>
        ) : (
          <>
            <span>
              {t(
                "拖动行首排序，拖动计划条或两端改期",
                "Drag a grip to reorder, or a bar to reschedule",
              )}
            </span>
            <span className="tl-legend">
              <i className="due" />
              {t("截止", "Due")}
              <i className="follow" />
              {t("跟进", "Follow up")}
              <i className="slot" />
              {t("执行", "Time slot")}
            </span>
          </>
        )}
        <button
          type="button"
          className="tl-calendar"
          disabled={locked}
          onClick={() => onCalendar(anchor)}
        >
          <CalendarDays size={14} />
          {t("日历", "Calendar")}
        </button>
      </footer>
    </section>
  );
}
