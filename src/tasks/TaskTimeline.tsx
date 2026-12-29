import type {PlanningSession} from "../calendar/planningSession";
import type { TaskTree } from "./useTaskTree";
import { BranchToggle } from "./TaskTreeUI";
import { pathLabel } from "./tree";
import PlanningHint from "../calendar/PlanningHint";
import { rowId, useRowDrag, mergeOrder } from "./timelineOrder";
import { useTimelinePointer } from "./useTimelinePointer";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent as KeyEvent,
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
  session?:PlanningSession;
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
  action: Adjustment | "pan";
  track: HTMLDivElement;
  start: string;
  x: number;
  y: number;
  day: string;
  dayWidth: number;
  moved?: boolean;
  plan?: TaskPlan;
};
const short = (d: string) => Number(d.slice(5, 7)) + "/" + Number(d.slice(-2));
const days = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 86400000;
const keyOf = ({ document, task }: ProjectTask) =>
  document.documentId + ":" + task.id + ":" + task.line;

export function timeAxis(anchor: string, scale: Scale, freeDay = false) {
  const date = Temporal.PlainDate.from(anchor);
  const first =
    scale === "month"
      ? date.with({ day: 1 })
      : scale === "day" && freeDay ? date : date.subtract({ days: date.dayOfWeek - 1 });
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
  session,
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
  const [anchor, setAnchor] = useState(initialDay ?? session?.gantt?.anchor ?? today);
  const [scale, setScale] = useState<Scale>(session?.gantt?.scale ?? "day");
  const [limit, setLimit] = useState(session?.gantt?.limit ?? 80);
  const scroll = useRef<HTMLDivElement>(null);
  const remembered=useRef(session?.gantt?.row);
  const [keys,setKeys]=useState<"grip" | "bar" | null>(null);
  const [freeDay, setFreeDay] = useState(!initialDay && !!session?.gantt?.freeDay);
  const [pan, setPan] = useState<string>();
  useEffect(()=>{
    if(session)session.gantt={anchor,scale,limit,freeDay,row:session.gantt?.row};
  },[anchor,scale,session,limit,freeDay]);
  useEffect(()=>{
    if(!remembered.current || !scroll.current || locked || !rows.length)return;
    const active=Array.from(scroll.current.querySelectorAll<HTMLElement>("[data-row-id]")).find(n=>n.dataset.rowId===remembered.current);
    if(!active)return;
    remembered.current=undefined;
    active.scrollIntoView?.({block:"nearest"});
    if(document.activeElement===document.body)active.querySelector<HTMLElement>(".tl-title")?.focus({preventScroll:true});
  },[rows,locked]);
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<{
    key: string;
    origin: ProjectTask;
    plan: TaskPlan;
    keyboard?: boolean;
    action: Adjustment;
  } | null>(null);
  const axis = timeAxis(pan ?? anchor, scale, freeDay || !!pan);
  const keyHelp = t("← → 移动 · ⌥ 调开始 · ⇧ 调结束 · 回车确认 · Esc 取消",
    "← → move · Alt start · Shift end · Enter to apply · Esc to cancel");
  const panHelp = t("拖动空白平移时间轴", "Drag empty space to pan the timeline");
  function locatePlan(start: string) {
    setFreeDay(false);
    setAnchor(start);
  }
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
  const sortRows = useRowDrag(ids, locked || !!tree?.locked, (from, to, after) =>
    tree
      ? tree.move(from, to, after ? "after" : "before")
      : onOrder?.(mergeOrder(order, ids, from, to, after)),
    tree ? (from, to) => tree.data.index.get(from)?.parent?.id === tree.data.index.get(to)?.parent?.id : undefined,
  );
  const outside = planned.filter(
    ({ row: { task } }) =>
      task.plan!.end < axis.start || task.plan!.start >= axis.end,
  );
  const pointer = useTimelinePointer(drag, cancel);
  function cancel() {
    pointer.release();
    gesture.current?.track.style.removeProperty("--tl-offset");
    gesture.current = null;
    setPan(undefined);
    setPreview(null);
  }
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
    if (e.button !== 0 || (e.pointerType === "mouse" && e.ctrlKey) || locked || gesture.current || row.task.duplicate ||
        row.task.planConflict || (e.pointerType === "touch" && !e.isPrimary)) return;
    const target = e.target as HTMLElement;
    const adjust = target.closest<HTMLElement>("[data-adjust]")?.dataset.adjust as Adjustment | undefined;
    if (!adjust && target.closest("button")) return;
    const track = e.currentTarget;
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    const action = adjust ?? (row.task.plan ? "pan" : "new");
    if (preview?.keyboard) cancel();
    delete track.dataset.hint;
    const day = addDays(axis.start, cellAt(e.clientX, rect));
    gesture.current = {
      origin: row, action, track, x: e.clientX, y: e.clientY, day,
      start: axis.start, dayWidth: rect.width / axis.length,
    };
    pointer.start(e);
    target.closest("button")?.focus({preventScroll:true});
  }
  function commit(origin: ProjectTask, plan: TaskPlan) {
    cancel();
    if (!locked && validTaskPlan(plan) &&
        (plan.start !== origin.task.plan?.start || plan.end !== origin.task.plan?.end))
      onPlan(origin, plan);
  }
  function drag(e: MouseEvent, finish: boolean) {
    const active = gesture.current;
    if (!active) return;
    if (locked) return cancel();
    const { origin, day, x, action, dayWidth, track, start } = active;
    const distance = e.clientX - x;
    const vertical = Math.abs(e.clientY - active.y);
    // A narrow day can be shorter than a row. Let a diagonal drag cross
    // rows, but never interpret a predominantly vertical slip as a click.
    if (!active.moved && vertical >= 8 && vertical > 2 * Math.abs(distance)) return cancel();
    if (Math.abs(distance) >= 4) active.moved = true;
    if (action !== "new" && !active.moved) {
      if (finish) {
        cancel();
        if (action !== "pan") onEdit(origin);
      }
      return;
    }
    if (action === "pan") {
      const cell = dayWidth * (scale === "month" ? 30 : scale === "week" ? 7 : 1);
      // A long month column should not require dragging half a window.
      const count = Math.abs(distance) < Math.min(28, cell / 2) ? 0 :
        -Math.sign(distance) * Math.max(1, Math.round(Math.abs(distance) / cell));
      const next = scale === "month"
        ? Temporal.PlainDate.from(start).add({ months: count }).toString()
        : addDays(start, count * (scale === "week" ? 7 : 1));
      if (!validDate(next)) return cancel();
      if (!finish) setPan(next);
      else {
        cancel();
        if (count) {
          setAnchor(next);
          setFreeDay(scale === "day");
        }
      }
      return;
    }
    const delta = action === "new"
      ? cellAt(e.clientX, track.getBoundingClientRect()) - days(start, day)
      : Math.sign(distance) * Math.round(Math.abs(distance) / dayWidth);
    const plan = adjustPlan(origin.task.plan, day, delta, action);
    if (!validTaskPlan(plan)) return cancel();
    if (finish) return commit(origin, plan);
    // Keep the bar under the pointer between snapped dates. The ghost and
    // date label show the exact interval that will be written on release.
    const limited = (action === "start" && distance > 0 || action === "end" && distance < 0)
      && plan.start === plan.end;
    const offset = limited || action === "new" ? 0 : distance - delta * dayWidth;
    track.style.setProperty("--tl-offset", offset + "px");
    if (plan.start !== active.plan?.start || plan.end !== active.plan?.end) {
      active.plan = plan;
      setPreview({ key: keyOf(origin), origin, plan, action });
    }
  }
  function adjustByKey(e: KeyEvent<HTMLButtonElement>, row: ProjectTask) {
    if (gesture.current || locked || e.metaKey || e.ctrlKey || !row.task.plan) return;
    const key = keyOf(row);
    const current = preview?.keyboard && preview.key === key ? preview : undefined;
    if (current && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) commit(current.origin, current.plan);
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const action = e.altKey ? "start" : e.shiftKey ? "end" : "move";
    const plan = adjustPlan(current?.plan ?? row.task.plan, row.task.plan.start,
      e.key === "ArrowRight" ? 1 : -1, action);
    if (validTaskPlan(plan))
      setPreview({key, origin: current?.origin ?? row, plan, keyboard:true, action});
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
    const visibleLeft = percent(Math.max(0,Math.min(axis.length,left)));
    const visibleWidth = percent(Math.max(0,Math.min(axis.length,right) - Math.max(0,left)));
    const keyboard = dragging && preview.keyboard;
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
        onFocusCapture={e=>{
          const el = e.target as HTMLElement;
          setKeys(!el.matches(":focus-visible") ? null : el.closest(".tl-grip") ? "grip" : el.closest(".tl-bar") ? "bar" : null);
          if(session?.gantt)session.gantt.row=rowId(row);
        }}
        onBlurCapture={()=>setKeys(null)}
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
                  path: doc.path, ...(doc.projectId ? {documentId:doc.documentId}:{}),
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
          data-pan={!!task.plan && !inactive ? true : undefined}
          data-changing={dragging ? preview.action : undefined}
          onPointerMove={(e) => {
            if (!gesture.current && !plan && !inactive) hint(e);
          }}
          onPointerLeave={(e) => {
            delete e.currentTarget.dataset.hint;
          }}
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
          ) : !inFrame && !keyboard ? (
            <button
              type="button"
              className="tl-locate"
              title={desc}
              style={left >= axis.length ? { right: 6 } : { left: 6 }}
              onClick={() => locatePlan(plan.start)}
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
              data-keyboard={keyboard || undefined}
              draggable={false}
              aria-keyshortcuts="ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight Shift+ArrowLeft Shift+ArrowRight Enter Escape"
              aria-description={keyHelp}
              onKeyDown={(e) => adjustByKey(e,row)}
              onBlur={() => { if (keyboard && !gesture.current) cancel(); }}
              disabled={inactive}
              title={
                desc +
                " · " +
                t("拖动调整计划，点击编辑", "Drag to move or click to edit")
              }
              aria-label={task.title + " · " + desc}
              style={{
                left: inFrame ? visibleLeft : right <= 0 ? 0 : "calc(100% - 8px)",
                width: !inFrame ? "8px" : dragging && (preview.action === "start" || preview.action === "end")
                  ? "calc("+visibleWidth+(preview.action === "start" ? " - " : " + ")+"var(--tl-offset, 0px))"
                  : visibleWidth,
                borderTopLeftRadius: left < 0 ? 0 : undefined,
                borderBottomLeftRadius: left < 0 ? 0 : undefined,
                borderTopRightRadius: right > axis.length ? 0 : undefined,
                borderBottomRightRadius: right > axis.length ? 0 : undefined,
              }}
              onClick={(e) => {
                if (!e.detail) onEdit(row);
              }}
            >
              {left >= 0 && <i data-adjust="start" title={t("计划开始日","Plan start") + " · " + plan.start} />}
              <span>
                {duration}
                {t(" 天", " d")}
              </span>
              {right <= axis.length && <i data-adjust="end" title={t("计划结束日","Plan end") + " · " + plan.end} />}
            </button>
          )}
          {dragging && plan && <>
            {inFrame && !keyboard && <span className="tl-snap" aria-hidden="true"
              style={{ left:visibleLeft, width:visibleWidth }}/>}
            <span className="tl-date-preview" role="status"
              style={{left:"clamp(76px, "+percent((left+right)/2)+", calc(100% - 76px))"}}>
              {short(plan.start)} – {short(plan.end)} · {duration}{t(" 天"," d")}
            </span>
          </>}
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
      data-panning={pan ? true : undefined}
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
          <button type="button" onClick={() => locatePlan(today)}>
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
            onClick={() => locatePlan(outside[0].row.task.plan!.start)}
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
              onClick={() => { if(k !== scale) { setFreeDay(false); setScale(k); } }}
              aria-pressed={scale === k}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <span className="tl-sr" role="status">
        {tree ? tree.message : sortRows.message}
      </span>
      <div className="tl-scroll" ref={scroll}>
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
            {preview.origin.task.plan &&
              (preview.origin.task.plan.start !== preview.plan.start || preview.origin.task.plan.end !== preview.plan.end) &&
              preview.origin.task.plan.start+" – "+preview.origin.task.plan.end+" → "}
            {preview.plan.start} – {preview.plan.end} ·{" "}
            {days(preview.plan.start, preview.plan.end) + 1}
            {preview.keyboard ? t(" 天"," d")+" · "+keyHelp : t(" 天 · 截止、执行和跟进不变 · Esc 取消", " days · Due, slot and follow-up unchanged · Esc to cancel")}
          </strong>
        ) : (
          <>
            <span>
              {keys === "bar" ? keyHelp : t(
                keys==="grip"?"↑ ↓ 调整顺序 · Tab 到标题，回车编辑日期":"拖动行首排序，拖动计划条或两端改期",
                keys==="grip"?"↑ ↓ reorder · Tab to title, Enter to edit dates":"Drag a grip to reorder, or a bar to reschedule",
              )}
              {!keys && planned.length > 0 && " · "+panHelp}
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
