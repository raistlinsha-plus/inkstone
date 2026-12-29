import { isImeEvent } from "../platform/ime";
import {
  ChartGantt,
  List,
  Columns3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  MoreHorizontal,
  Plus,
} from "lucide-react";
import { Temporal } from "temporal-polyfill";
import type { ReactNode } from "react";
import { addDays, dateInZone, type DateRange } from "../content/calendar";
import { useLocale } from "../i18n";
import { dismissDetailsOnOutside } from "../platform/menu";
import type { WorkspaceCalendarView } from "./projectCalendarView";

interface Props {
  onTimeline?: () => void;
  onTaskView?: (layout: "list" | "board" | "gantt") => void;
  spacePicker?: ReactNode;
  view: WorkspaceCalendarView;
  anchor: string;
  timeZone: string;
  range: DateRange;
  busy: boolean;
  onDate: (day: string) => void;
  onView: (view: WorkspaceCalendarView) => void;
  onNew?: () => void;
  filtered: boolean;
  actions: ReactNode;
  children: ReactNode;
}

export default function ProjectCalendarHeader({
  onTimeline,
  onTaskView,
  spacePicker,
  view,
  anchor,
  timeZone,
  range,
  busy,
  onDate,
  onView,
  onNew,
  filtered,
  actions,
  children,
}: Props) {
  const { region, t } = useLocale();
  const heading = new Intl.DateTimeFormat(region, {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const dayFormat = new Intl.DateTimeFormat(region, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const at = (s: string) => new Date(s + "T12:00:00Z");
  const move = (amount: number) => {
    const day = Temporal.PlainDate.from(anchor);
    onDate(
      view === "week"
        ? addDays(anchor, 7 * amount)
        : day.with({ day: 1 }).add({ months: amount }).toString(),
    );
  };
  return (
    <header className="calendar-workbench-heading workbench-page-bar">
      {onTaskView && (
        <div
          className="mode-switch plan-layout-buttons"
          role="group"
          aria-label={t("计划视图", "Planning views")}
        >
          <button
            type="button"
            disabled={busy}
            title={t("列表", "List")}
            aria-label={t("列表", "List")}
            onClick={() => onTaskView("list")}
          >
            <List size={15} />
            <span>{t("列表", "List")}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            title={t("看板", "Board")}
            aria-label={t("看板", "Board")}
            onClick={() => onTaskView("board")}
          >
            <Columns3 size={15} />
            <span>{t("看板", "Board")}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            title={t("甘特", "Gantt")}
            aria-label={t("甘特", "Gantt")}
            onClick={onTimeline ?? (() => onTaskView("gantt"))}
          >
            <ChartGantt size={15} />
            <span>{t("甘特", "Gantt")}</span>
          </button>
          <button
            type="button"
            aria-pressed="true"
            className="active"
            title={t("日历", "Calendar")}
            aria-label={t("日历", "Calendar")}
          >
            <CalendarDays size={15} />
            <span>{t("日历", "Calendar")}</span>
          </button>
        </div>
      )}
      {spacePicker}
      <div className="workbench-page-caption">
        <h1 className="workbench-page-title">{heading.format(at(anchor))}</h1>
        <span className="calendar-workbench-period">
          {dayFormat.formatRange(at(range.start), at(addDays(range.end, -1)))}
        </span>
      </div>
      <div className="calendar-period-buttons">
        <button
          aria-label={
            view === "week"
              ? t("上一周", "Previous week")
              : t("上个月", "Previous month")
          }
          onClick={() => move(-1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          aria-label={
            view === "week"
              ? t("下一周", "Next week")
              : t("下个月", "Next month")
          }
          onClick={() => move(1)}
        >
          <ChevronRight size={16} />
        </button>
        <button onClick={() => onDate(dateInZone(new Date(), timeZone))}>
          {t("今天", "Today")}
        </button>
      </div>
      <div className="calendar-main-actions">
        <div
          className="calendar-view-tabs"
          role="group"
          aria-label={t("日历视图", "Calendar view")}
        >
          {(["week", "month", "agenda"] as const).map((key) => (
            <button
              key={key}
              onClick={() => onView(key)}
              className={view === key ? "active" : ""}
              aria-pressed={view === key}
            >
              {key === "week"
                ? t("周历", "Week")
                : key === "month"
                  ? t("月历", "Month")
                  : t("日程清单", "Agenda")}
            </button>
          ))}
          {!onTaskView && onTimeline && (
            <button
              type="button"
              disabled={busy}
              title={t("在甘特图查看当前日期", "Open this date in Gantt")}
              onClick={onTimeline}
            >
              <ChartGantt size={14} />
              {t("甘特", "Gantt")}
            </button>
          )}
        </div>
        <CalendarPopover
          label={filtered ? t("已筛选", "Filtered") : t("筛选", "Filter")}
          icon={<ListFilter size={15} />}
        >
          {children}
        </CalendarPopover>
        <CalendarPopover
          label={t("日历操作", "Calendar actions")}
          icon={<MoreHorizontal size={16} />}
          iconOnly
        >
          {actions}
        </CalendarPopover>
        {onNew && (
          <button className="calendar-primary" onClick={onNew} disabled={busy}>
            <Plus size={16} />
            {t("新建日程", "New event")}
          </button>
        )}
      </div>
    </header>
  );
}

function CalendarPopover({
  label,
  icon,
  iconOnly,
  children,
}: {
  label: string;
  icon: ReactNode;
  iconOnly?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      className="calendar-options"
      ref={dismissDetailsOnOutside}
      onClick={(event) => {
        if (!(event.target as Element).closest("button:not(:disabled)")) return;
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          isImeEvent(event.nativeEvent) ||
          !event.currentTarget.open
        )
          return;
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={label} title={iconOnly ? label : undefined}>
        {icon}
        {!iconOnly && label}
      </summary>
      <div className="calendar-options-panel">{children}</div>
    </details>
  );
}
