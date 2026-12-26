import PlanningHint from "./PlanningHint";
import { calendarEventLabel } from "./localizedCalendar";
import { msg } from "../i18n";
import { useLocale } from "../i18n";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import type { CalendarRef } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import themePlugin from "@fullcalendar/react/themes/monarch";
import zhCn from "@fullcalendar/react/locales/zh-cn";
import zhTw from "@fullcalendar/react/locales/zh-tw";
import ja from "@fullcalendar/react/locales/ja";
import ko from "@fullcalendar/react/locales/ko";
import es from "@fullcalendar/react/locales/es";
import fr from "@fullcalendar/react/locales/fr";
import de from "@fullcalendar/react/locales/de";
import {
  addDays,
  dateInZone,
  eventDay,
  eventEndDay,
  type CalendarEvent,
} from "../content/calendar";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/green.css";
import "./calendar.css";
const loadBoard = () => import("@fullcalendar/react");
const FullCalendar = lazy(loadBoard);
const plugins = [themePlugin, dayGridPlugin, timeGridPlugin, interactionPlugin];
// Warm just the local renderer while idle. Do not read any library content.
if (typeof window !== "undefined" && "requestIdleCallback" in window) {
  window.requestIdleCallback(
    () => {
      void loadBoard().catch(() => {});
    },
    { timeout: 2500 },
  );
}
export interface CalendarRow {
  key: string;
  event: CalendarEvent;
  source?: string;
  slotSourceHash?: string;
  planSourceHash?: string;
  personal?: boolean;
}
const calendarLocales = {
  "zh-CN": zhCn,
  "zh-TW": zhTw,
  en: "en",
  ja,
  ko,
  es,
  fr,
  de,
} as const;
interface Props {
  rows: CalendarRow[];
  anchor: string;
  timeZone: string;
  mode?: "month" | "week" | "embedded";
  onWeek?: (day: string) => void;
  onDate: (date: string, time?: string, allDay?: boolean) => void;
  onEdit: (key: string) => void;
  onSchedule?: (key: string, date: Date | string) => void;
  onMovePlan?: (
    key: string,
    expectedHash: string,
    start: string,
    end: string,
  ) => void;
  onMoveSlot?: (
    key: string,
    expectedHash: string,
    start: string,
    end: string,
  ) => void;
  readOnly?: boolean;
}
export function calendarTaskClasses(row: CalendarRow, today: string) {
  if (!row.key.startsWith("task:")) return "calendar-regular-event";
  const kind = row.key.slice(row.key.lastIndexOf(":") + 1);
  const overdue =
    (kind === "due" || kind === "follow") &&
    row.event.status !== "done" &&
    row.event.start < today;
  return (
    "calendar-task-marker calendar-task-" +
    kind +
    (overdue ? " calendar-task-overdue" : "")
  );
}

// FullCalendar's overflow count excludes visible rows. A narrow cell can
// have no visible rows at all. Count span coverage, including continuations
// whose actual DOM node is anchored to a different day.
export function MonthOverflow({
  hidden,
  coverage,
}: {
  hidden: number;
  coverage: { start: string; end: string }[];
}) {
  const { t } = useLocale();
  const [day, setDay] = useState("");
  const locate = useCallback((node: HTMLSpanElement | null) => {
    if(node){
      const date=node.closest<HTMLElement>('[role="cell"][data-date]')?.dataset.date;
      const trigger=node.closest<HTMLElement>('[role="button"],a,button');
      if(trigger && date)trigger.setAttribute("aria-label",date+" · "+t("查看当天全部事项","Show all events")+" · +"+hidden);
    }
    if (node)
      setDay(
        node.closest<HTMLElement>('[role="cell"][data-date]')?.dataset.date ??
          "",
      );
  }, [hidden,t]);
  let total = 0;
  if (day)
    for (const range of coverage) {
      if (range.start <= day && day < range.end && ++total > hidden) break;
    }
  return (
    <span ref={locate}>
      {total === hidden
        ? t("共 " + hidden + " 项", hidden + " total")
        : t("还有 " + hidden + " 项", "+" + hidden + " more")}
    </span>
  );
}

export default function CalendarBoard({
  rows,
  anchor,
  timeZone,
  onDate,
  onEdit,
  onMoveSlot,
  onMovePlan,
  onSchedule,
  onWeek,
  mode = "embedded",
  readOnly = false,
}: Props) {
  const { language, region, t } = useLocale();
  const today = dateInZone(new Date(), timeZone);
  const coverage = useMemo(
    () =>
      mode === "month"
        ? rows.map(({ event }) => ({
            start: eventDay(event, timeZone),
            end: eventEndDay(event, timeZone),
          }))
        : [],
    [mode, rows, timeZone],
  );
  const byKey = useMemo(
    () => new Map(rows.map((row) => [row.key, row])),
    [rows],
  );
  function labelEvent(element: HTMLElement, id: string) {
    const row = byKey.get(id);
    if (!row) return;
    const label =
      row.event.title +
      " · " +
      calendarEventLabel(row.event, timeZone, region, language);
    const draggable=!readOnly && row.event.status!=="done" && ((mode==="week" && !!onMoveSlot && !!row.slotSourceHash) || (mode!=="embedded" && !!onMovePlan && !!row.planSourceHash));
    element.title = label+(draggable?t(" · 可拖动或拉伸改期"," · Drag or resize to reschedule"):t(" · 点击查看"," · Click to open"));
    element.dataset.draggable=String(draggable);
    if(draggable)element.setAttribute("aria-description",t("可拖动或拉伸，也可回车打开任务改期。","Drag or resize, or press Enter to edit dates."));
    else element.removeAttribute("aria-description");
    element.dataset.planningKey = id;
    element.setAttribute(
      "aria-label",
      label +
        " · " +
        (readOnly ? t("查看详情", "View details") : t("编辑", "Edit")),
    );
  }
  const board = useRef<HTMLDivElement>(null);
  // FullCalendar can reuse a segment node after a drag without a second mount.
  useEffect(() => {
    board.current
      ?.querySelectorAll<HTMLElement>("[data-planning-key]")
      .forEach((el) => labelEvent(el, el.dataset.planningKey!));
  }, [byKey, timeZone, region, language, readOnly, mode, onMoveSlot, onMovePlan]);
  const calendar = useRef<CalendarRef>(null);
  const previous = useRef(anchor);
  useEffect(() => {
    if (previous.current !== anchor)
      calendar.current?.getApi().gotoDate(anchor);
    previous.current = anchor;
  }, [anchor]);
  const hasSlot = !!onMoveSlot,
    hasPlan = !!onMovePlan;
  const events = useMemo(
    () =>
      rows.map((row) => ({
        id: row.key,
        title:
          (row.key.startsWith("task:") && row.key.endsWith(":due")
            ? "◆ "
            : "") + row.event.title,
        start: row.event.start,
        end: row.event.end,
        allDay: row.event.allDay,
        editable:
          !readOnly &&
          row.event.status !== "done" &&
          ((mode === "week" && hasSlot && !!row.slotSourceHash) ||
            (mode !== "embedded" && hasPlan && !!row.planSourceHash)),
        className: [
          `calendar-status-${row.event.status}`,
          calendarTaskClasses(row, today),
        ].join(" "),
        extendedProps: {
          source: row.source,
          planSourceHash: row.planSourceHash,
          slotSourceHash: row.slotSourceHash,
        },
      })),
    [rows, mode, hasSlot, hasPlan, readOnly, today],
  );
  function moveSlot(info: {
    event: { id: string; startStr: string; endStr: string; allDay: boolean };
    oldEvent: { extendedProps: Record<string, unknown> };
    revert: () => void;
  }) {
    const { id, startStr, endStr, allDay } = info.event;
    const hash = info.oldEvent.extendedProps.slotSourceHash;
    const planHash = info.oldEvent.extendedProps.planSourceHash;
    // Repaint from the Markdown snapshot only after its guarded write succeeds.
    info.revert();
    if (allDay && startStr && typeof planHash === "string") {
      onMovePlan?.(id, planHash, startStr, endStr || addDays(startStr, 1));
    }
    if (!allDay && startStr && endStr && typeof hash === "string")
      onMoveSlot?.(id, hash, startStr, endStr);
  }
  return (
    <div
      ref={board}
      className={mode === "week" ? "inkstone-week" : "inkstone-month"}
      aria-label={
        mode === "week" ? t("事项周历", "Week calendar") : msg("事项月历")
      }
    >
      <PlanningHint selector="[data-planning-key]" />
      <Suspense
        fallback={
          <p className="calendar-empty">
            {t("正在打开日历…", "Opening calendar…")}
          </p>
        }
      >
        <FullCalendar
          key={mode}
          ref={calendar}
          plugins={plugins}
          initialView={mode === "week" ? "timeGridWeek" : "dayGridMonth"}
          initialDate={anchor}
          droppable={!!onSchedule && !readOnly && mode !== "embedded"}
          dropAccept="button[data-task-key]:not(:disabled)"
          selectAllow={(span) =>
            mode === "month" ? span.allDay : !span.allDay
          }
          drop={({ draggedEl, date, dateStr, allDay }) => {
            const key = draggedEl.dataset.taskKey;
            if (!key || readOnly) return;
            if (mode === "month" && allDay)
              onSchedule?.(key, dateStr.slice(0, 10));
            if (mode === "week" && !allDay) onSchedule?.(key, date);
          }}
          timeZone={timeZone}
          locale={calendarLocales[language]}
          firstDay={1}
          headerToolbar={false}
          // Only the workbench owns a bounded viewport and a shared queue frame.
          borderless={mode !== "embedded"}
          height={mode === "embedded" ? "auto" : "100%"}
          nowIndicator={mode === "week"}
          scrollTime="07:45:00"
          slotDuration="01:00:00"
          snapDuration="00:15:00"
          slotMinHeight={44}
          allDayText={t("全天", "All day")}
          closeHint={t("关闭", "Close")}
          timedText={t("分时日程", "Timed")}
          eventInteractive
          slotHeaderFormat={{
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }}
          dayHeaderFormat={
            mode === "week"
              ? { weekday: "short", day: "numeric" }
              : { weekday: "short" }
          }
          fixedWeekCount={false}
          dayMaxEvents={mode === "month" ? true : 3}
          {...(mode === "month" && {
            navLinks: !!onWeek,
            navLinkDayClick: (date: Date) =>
              onWeek?.(dateInZone(date, timeZone)),
            navLinkHint: t("查看 $0 所在周", "View week of $0"),
            dayCellTopContent: ({ dayNumberText }) => (
              <span title={t("查看所在周", "View week")}>{dayNumberText}</span>
            ),
            moreLinkHint: t(
              "查看当天全部事项",
              "Show all events for this date",
            ),
            moreLinkContent: ({ num }) => (
              <MonthOverflow hidden={num} coverage={coverage} />
            ),
          })}
          eventDisplay="block"
          editable={false}
          events={events}
          eventResizableFromStart
          dateClick={(info) =>
            onDate(
              info.dateStr.slice(0, 10),
              info.allDay ? undefined : info.dateStr.slice(11, 16),
              info.allDay,
            )
          }
          eventAllow={(span, event) =>
            !event ||
            !event.id.startsWith("task:") ||
            span.allDay === !!event.extendedProps.planSourceHash
          }
          eventDrop={moveSlot}
          eventResize={moveSlot}
          eventClick={(info) => onEdit(info.event.id)}
          eventContent={({event,timeText})=>{
            if(!event.id.startsWith("task:"))return true;
            const text=event.title;
            const divider=text.indexOf(" · ");
            return <span className="calendar-marker-caption">
              {divider>=0 && <span className="calendar-marker-kind">{text.slice(0,divider)} · </span>}
              {divider>=0?text.slice(divider+3):text}
              {timeText && " · "+timeText}
            </span>;
          }}
          eventTimeFormat={{
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }}
          eventDidMount={(info) => labelEvent(info.el, info.event.id)}
        />
      </Suspense>
    </div>
  );
}
export function CalendarAgenda({
  rows,
  timeZone,
  onEdit,
  onOpen,
  readOnly = false,
}: {
  rows: CalendarRow[];
  timeZone: string;
  onEdit: (key: string) => void;
  onOpen?: (key: string) => void;
  readOnly?: boolean;
}) {
  const { language, region, t } = useLocale();
  const today = dateInZone(new Date(), timeZone);
  if (!rows.length)
    return (
      <p className="calendar-empty">
        {readOnly
          ? msg("此日期范围暂无事项，可以选择其他日期。")
          : msg("此日期范围暂无事项。可以选择日期或新增事项。")}
      </p>
    );
  return (
    <ol className="calendar-agenda" aria-label={msg("完整日程清单")}>
      {rows.map((row) => (
        <li
          key={row.key}
          className={`calendar-agenda-row calendar-status-${row.event.status} ${calendarTaskClasses(row, today)}`}
        >
          <button
            className="calendar-event-open"
            onClick={() => onEdit(row.key)}
          >
            <span className="calendar-event-time">
              {calendarEventLabel(row.event, timeZone, region, language)}
            </span>
            <strong>{row.event.title}</strong>
            <span className="calendar-event-meta">
              {
                {
                  planned: msg("待办"),
                  done: msg("已完成"),
                  cancelled: msg("已取消"),
                }[row.event.status]
              }
              {row.event.timeZone !== timeZone
                ? t(
                    ` · 原时区 ${row.event.timeZone}`,
                    ` · Original time zone: ${row.event.timeZone}`,
                  )
                : ""}
            </span>
            {row.event.notes && (
              <span className="calendar-event-notes">{row.event.notes}</span>
            )}
          </button>
          {row.source && !row.personal && (
            <button
              className="calendar-source"
              onClick={() => onOpen?.(row.key)}
              title={msg("回到事项所在文档")}
            >
              {row.source} ↗
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}
