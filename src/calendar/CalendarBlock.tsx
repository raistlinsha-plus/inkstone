import {saveEvents} from "./eventSeries";
import type {Scope} from "./repeatRules";
import { msg,translate as t } from "../i18n";
import { useEffect, useMemo, useState } from "react";
import {
  addDays,
  currentTimeZone,
  dateInZone,
  deleteCalendarEvent,
  eventDay,
  filterCalendarEvents,
  inspectCalendar,
  monthRange,
  setCalendarView,
  type CalendarEvent,
} from "../content/calendar";
import CalendarBoard, { CalendarAgenda } from "./CalendarBoard";
import CalendarTools from "./CalendarTools";
import EventEditor from "./EventEditor";
import ExportReview from "./ExportReview";
import { useCalendarFocus } from "./useCalendarFocus";
import "./calendar.css";
interface Props {
  source: string;
  location?:string;
  onApply?: (base: string, next: string) => void;
  readOnly?: boolean;
  onError?: (message: string) => void;
  onEditingChange?: (active: boolean) => void;
}
export default function CalendarBlock({
  source,
  location,
  onApply,
  onError,
  onEditingChange,
  readOnly = false,
}: Props) {
  const state = useMemo(() => inspectCalendar(source), [source]);
  const zone = state.data?.timeZone ?? currentTimeZone();
  const [anchor, setAnchor] = useState(() => dateInZone(new Date(), zone));
  const [editing, setEditing] = useState<{
    base: string;
    event?: CalendarEvent;
    date?: string;
  } | null>(null);
  const [readingView, setReadingView] = useState<"agenda" | "month" | null>(
    null,
  );
  const [inspecting, setInspecting] = useState<CalendarEvent | null>(null);
  const [error, setError] = useState("");
  const [review,setReview] = useState(false);
  const focus = useCalendarFocus();
  const finishEditing = () => {
    setEditing(null);
    focus.restore();
  };
  const editingActive = editing !== null;
  useEffect(() => {
    onEditingChange?.(editingActive);
  }, [editingActive, onEditingChange]);
  const apply = (base: string, next: string) => {
    try {
      if (readOnly || !onApply) return false;
      onApply(base, next);
      setError("");
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      onError?.(message);
      return false;
    }
  };
  if (!state.data)
    return (
      <div className="inkstone-calendar calendar-invalid" role="alert">
        <strong>{msg("日历内容暂时无法显示")}</strong>
        <p>{state.error}</p>
        <p>
          {readOnly
            ? msg("原文仍可复制或保存为文档后修正。")
            : msg("原文仍可保存，点击内容块的“编辑代码”修正后会重新显示。")}
        </p>
      </div>
    );
  const data = state.data,
    range = monthRange(anchor);
  const rows = filterCalendarEvents(
    data.events.map((event) => ({ key: event.id, event })),
    range,
    "all",
    "",
    zone,
  );
  const canStart = () => {
    if(!editing) return true;
    setError(t("请先保存或关闭当前事项。","Save or close the current event first."));
    return false;
  };
  const edit = (id: string) => {
    if(!canStart())return;
    focus.remember();
    const event = data.events.find((e) => e.id === id);
    if (event) {
      if (readOnly) setInspecting(event);
      else setEditing({ base: source, event });
    }
  };
  const save = (event: CalendarEvent,copies?:CalendarEvent[],scope?:Scope) => {
    if (!editing) return;
    const next = saveEvents(editing.base,event,copies,scope);
    if (apply(editing.base, next)) {
      setAnchor(eventDay(event, zone));
      finishEditing();
    }
  };
  return (
    <section
      ref={focus.scope}
      className="inkstone-calendar"
      aria-label={msg("正文日程日历")}
    >
      <CalendarTools
        view={readingView ?? data.view}
        onView={setReadingView}
        anchor={anchor}
        onAnchor={setAnchor}
        timeZone={zone}
        onNew={
          readOnly
            ? undefined
            : () => {
                if(!canStart())return;
                focus.remember();
                setEditing({ base: source, date: anchor });
              }
        }
        onExport={readOnly?undefined:()=>setReview(true)}
      />
      {review && <ExportReview rows={data.events.map(event=>({event,id:event.id,key:event.id,source:location??t("本文日历块","Calendar block")}))} scope={t("当前日历块 · 全部月份","This block · All months")} zone={zone} onClose={()=>setReview(false)}/>}
      {!readOnly && readingView && readingView!==data.view && <div className="calendar-range-description"><span>{location} · {t("仅临时查看","Temporary view")}</span>
        <button type="button" disabled={!!editing} onClick={()=>{if(apply(source,setCalendarView(source,readingView)))setReadingView(null)}}>{t("设为本文默认视图","Set as default for this note")}</button>
      </div>}
      <div className="calendar-range-description">
        <span>
          {rows.length} {msg("个事项 ·")} {zone}
        </span>
        <span>
          {msg("当前月：")}{range.start} {msg("至")} {addDays(range.end, -1)}
        </span>
      </div>
      {!readOnly && editing && (
        <EventEditor
          key={editing.event?.id ?? editing.date ?? "new"}
          event={editing.event}
          siblings={data.events}
          date={editing.date}
          timeZone={zone}
          stale={editing.base !== source}
          onSave={save}
          onCancel={() => {
            finishEditing();
            setError("");
          }}
          onDelete={
            editing.event
              ? () => {
                  if (
                    apply(
                      editing.base,
                      deleteCalendarEvent(editing.base, editing.event!.id),
                    )
                  )
                    finishEditing();
                }
              : undefined
          }
        />
      )}
      {readOnly && inspecting && (
        <section className="calendar-inspection" aria-label={msg("事项详情")}>
          <strong>{inspecting.title}</strong>
          <p>
            {inspecting.start} — {inspecting.end} · {inspecting.timeZone}
          </p>
          {inspecting.notes && <p>{inspecting.notes}</p>}
          <button onClick={() => setInspecting(null)}>{msg("关闭详情")}</button>
        </section>
      )}
      {(readingView ?? data.view) === "month" ? (
        <CalendarBoard
          rows={rows}
          anchor={anchor}
          timeZone={zone}
          readOnly={readOnly}
          onDate={(date) => {
            if (readOnly) {
              setAnchor(date);
              return;
            }
            if(!canStart())return;
            focus.remember();
            setEditing({ base: source, date });
          }}
          onEdit={edit}
        />
      ) : (
        <CalendarAgenda
          rows={rows}
          timeZone={zone}
          onEdit={edit}
          readOnly={readOnly}
        />
      )}
      {error && (
        <p className="calendar-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
