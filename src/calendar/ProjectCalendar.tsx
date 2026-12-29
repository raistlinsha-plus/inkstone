import { PERSONAL_CALENDAR, type PlanLayout } from "./PlanningScope";
import {useUndoLabel,type UndoSource} from "../calendar/undoLabel";
import {saveEvents} from "./eventSeries";
import type {Scope} from "./repeatRules";
import {useSeriesMove,RescheduleCancelled} from "../tasks/SeriesMove";
import DateField from "./DateField";
import type { PlanningSource } from "../tasks/project";
import {
  setTaskPlan,
  changeTrackedTask,
  type TaskHelpDraft,
} from "../content/tasks";
import { msg } from "../i18n";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { RefreshCw, Undo2 } from "lucide-react";
import {
  documentCalendars,
  validDate as validCalendarDate,
  addDays,
  instantInZone,
  zonedInput,
  currentTimeZone,
  dateInZone,
  deleteCalendarEvent,
  eventDay,
  eventOverlaps,
  filterCalendarEvents,
  projectEvents,
  replaceCalendarBlock,
  type CalendarDocument,
  type CalendarEvent,
  type DateRange,
} from "../content/calendar";
import CalendarBoard, { CalendarAgenda } from "./CalendarBoard";
import ProjectCalendarHeader from "./ProjectCalendarHeader";
import {
  calendarViewRange, calendarAnchor,
  readCalendarView,
  saveCalendarView,
  type WorkspaceCalendarView,
} from "./projectCalendarView";
import type {
  PlanningSession,
  EventEditing,
  TaskEditing,
} from "./planningSession";
import EventEditor from "./EventEditor";
import ExportReview from "./ExportReview";
import { useCalendarFocus } from "./useCalendarFocus";
import UnscheduledTasks, { unscheduledKey } from "./UnscheduledTasks";
import TaskForm from "../tasks/TaskForm";
import { projectTasks, taskCalendarRows, taskFormKey } from "../tasks/project";
import { useLocale, translate as t } from "../i18n";
import "./calendar.css";
import "./project-calendar.css";
export interface CalendarPatch {
  occurrences?: {id:string;content:string;expectedHash?:string}[];
  documentId: string;
  expectedHash: string;
  content: string;
}
interface Props {
  onTimeline?: (day: string) => void;
  onTaskView?: (layout:PlanLayout)=>void;
  allSources?: CalendarDocument[];
  spacePicker?: ReactNode;
  session?: PlanningSession;
  documents: CalendarDocument[];
  onPatch: (patch: CalendarPatch) => Promise<void>;
  onOpen: (target: PlanningSource) => void;
  onError: (message: string) => void;
  onUndo?: () => void;
  undoSource?:UndoSource;
  canUndo?: boolean;
  busy?: boolean;
  onRefresh?: () => void;
  onNewDocument?: () => void;
  onAskForHelp?: (task: TaskHelpDraft) => void;
  spaceId?: string;
  initialDay?: string;
  onCreateCalendar?: (event: CalendarEvent,copies?:CalendarEvent[]) => Promise<void>;
  initialRange?: DateRange;
  initialQuery?: string;
}
export default function ProjectCalendar({
  onTimeline,
  spacePicker,
  onTaskView, allSources,
  session,
  documents,
  onPatch:commitPatch,
  onOpen,
  onError,
  onUndo,
  undoSource,
  canUndo = false,
  busy = false,
  onRefresh,
  onNewDocument,
  onCreateCalendar,
  initialDay,
  spaceId,
  initialRange,
  initialQuery,
  onAskForHelp,
}: Props) {
  const { language } = useLocale();
  const {onPatch,dialog:seriesDialog}=useSeriesMove(documents,commitPatch);
  const saved = session?.calendar;
  const [taskEditor, setTaskEditor] = useState<TaskEditing | null>(
    saved?.taskEditor?.form.changed ? saved.taskEditor : null,
  );
  const tasks = useMemo(() => projectTasks(documents), [documents]);
  const unscheduled = useMemo(
    () => tasks.filter(({ task }) => !task.done && !task.slot),
    [tasks],
  );
  const [scheduleAt, setScheduleAt] = useState<Date | true>();
  const projection = useMemo(() => projectEvents(documents), [documents]);
  const zone = currentTimeZone();
  const datedTasks = useMemo(
    () =>
      taskCalendarRows(tasks, zone, {
        plan: t("计划", "Plan"),
        due: t("截止", "Due"),
        slot: t("执行", "Scheduled"),
        follow: t("跟进", "Follow up"),
      }),
    [tasks, zone, language],
  );
  const [anchor, setAnchor] = useState(
    () =>
      initialRange?.start ??
      initialDay ??
      saved?.anchor ??
      calendarAnchor(spaceId) ??
      dateInZone(new Date(), zone),
  );
  useEffect(()=>{ if (!initialRange && allSources) calendarAnchor(spaceId,anchor); },[spaceId,anchor,initialRange,allSources]);
  const [view, setView] = useState<WorkspaceCalendarView>(() =>
    initialRange
      ? "agenda"
      : initialDay
        ? "week"
        : (saved?.view ?? readCalendarView(spaceId)),
  );
  const [range, setRange] = useState<DateRange>(
    () =>
      initialRange ??
      (!initialDay && saved ? saved.range : calendarViewRange(view, anchor)),
  );
  const [query, setQuery] = useState(initialQuery ?? saved?.query ?? "");
  const [showTasks, setShowTasks] = useState(saved?.showTasks ?? true);
  const [showEvents, setShowEvents] = useState(saved?.showEvents ?? true);
  const [status, setStatus] = useState(saved?.status ?? "all");
  const [editing, setEditing] = useState<EventEditing | null>(
    saved?.editing && (!saved.editing.event || saved.editing.form.changed)
      ? saved.editing
      : null,
  );
  const [target, setTarget] = useState(saved?.target ?? "");
  useEffect(() => {
    if (session)
      session.calendar = {
        anchor,
        view,
        range,
        query,
        showTasks,
        showEvents,
        status,
        editing,
        target,
        taskEditor,
      };
  }, [
    session,
    anchor,
    view,
    range,
    query,
    showTasks,
    showEvents,
    status,
    editing,
    target,
    taskEditor,
  ]);
  const [saving, setSaving] = useState(false);
  const undoLabel=useUndoLabel(undoSource);
  const [error, setError] = useState("");
  const [proposal,setProposal] = useState("");
  const [review,setReview] = useState(false);
  const focus = useCalendarFocus();
  const closeTaskEditor = () => {
    if (session?.calendar) session.calendar.taskEditor = null;
    setTaskEditor(null);
    setError("");
  };
  const finishEditing = () => {
    if (session?.calendar) session.calendar.editing = null;
    setEditing(null);
    focus.restore();
  };
  useEffect(() => {
    if (initialRange) {
      setRange(initialRange);
      setAnchor(initialRange.start);
      setView("agenda");
      setQuery(initialQuery ?? initialRange.terms);
    } else if (initialDay) {
      setAnchor(initialDay);
      setRange(calendarViewRange("week", initialDay));
      setView("week");
      setShowTasks(true);
      setStatus("all");
      setQuery("");
    }
  }, [initialDay, initialRange, initialQuery]);
  const writable = allSources ?? documents;
  const available = useMemo(
    () =>
      writable.flatMap((document) =>
        documentCalendars(document)
          .filter((block) => block.data)
          .map((block) => ({
            document,
            block,
            key: `${document.documentId}:${block.data!.id}`,
          })),
      ),
    [writable],
  );
  const selectedTarget = available.find(x=>x.document.documentId===PERSONAL_CALENDAR)
    ?? available.find((t) => t.key === target) ?? available[0];
  const visibleEvents = useMemo(
    () =>
      filterCalendarEvents(
        [
          ...(showEvents
            ? projection.events.map((r) => ({
                key: r.key,
                event: r.event,
                source: r.document.title,
                personal: r.document.documentId===PERSONAL_CALENDAR,
                id: r.event.id,
              }))
            : []),
          ...(showTasks
            ? datedTasks.map((r) => ({
                ...r,
                id: r.origin.task.id,
                personal: r.origin.document.personal,
                planSourceHash:
                  r.key.endsWith(":plan") && !r.origin.task.planConflict
                    ? r.origin.document.hash
                    : undefined,
                slotSourceHash: r.key.endsWith(":slot")
                  ? r.origin.document.hash
                  : undefined,
              }))
            : []),
        ],
        range,
        status,
        query,
        zone,
      ),
    [projection, datedTasks, range, status, query, zone, showEvents, showTasks],
  );
  const chooseAnchor = (date: string) => {
    setAnchor(date);
    setRange(calendarViewRange(view, date));
  };
  const chooseView = (next: WorkspaceCalendarView, day = anchor) => {
    setAnchor(day);
    setView(next);
    saveCalendarView(spaceId, next);
    setRange(calendarViewRange(next, day));
  };
  const chooseRangeStart = (date: string) => {
    if (!validCalendarDate(date)) return;
    setAnchor(date);
    setRange({
      ...range,
      start: date,
      end: range.end > date ? range.end : addDays(date, 1),
      label: "自定义日期范围",
    });
  };
  const chooseRangeEnd = (date: string) => {
    if (!validCalendarDate(date) || date < range.start) return;
    setRange({
      ...range,
      end: addDays(date, 1),
      label: "自定义日期范围",
    });
  };
  const fail = (e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    setError(message);
    onError(message);
  };
  async function movePlan(
    key: string,
    expectedHash: string,
    start: string,
    end: string,
  ) {
    if (busy || saving || editing || taskEditor) return;
    const origin = datedTasks.find(
      (row) => row.key === key && key.endsWith(":plan"),
    )?.origin;
    if (
      !origin ||
      origin.document.hash !== expectedHash ||
      !origin.task.plan ||
      origin.task.done ||
      origin.task.planConflict
    ) {
      setProposal(start+" – "+addDays(end,-1));
      fail(
        t(
          "任务已变化，请刷新后重试。",
          "The task has changed. Refresh and try again.",
        ),
      );
      return;
    }
    setSaving(true);
    try {
      const { document, task } = origin;
      // Calendar end dates are exclusive, personal plans include the last day.
      const content = setTaskPlan(document.content, task.id, {
        start,
        end: addDays(end, -1),
      });
      if (content !== document.content)
        await onPatch({
          documentId: document.documentId,
          expectedHash,
          content,
        });
      setProposal("");setError("");
    } catch (error) {
      if(!(error instanceof RescheduleCancelled)){setProposal(start+" – "+end);fail(error)}
    } finally {
      setSaving(false);
    }
  }
  async function moveTaskSlot(
    key: string,
    expectedHash: string,
    start: string,
    end: string,
  ) {
    if (busy || saving || editing || taskEditor) return;
    setSaving(true);
    try {
      const origin = datedTasks.find(
        (row) => row.key === key && key.endsWith(":slot"),
      )?.origin;
      if (
        !origin ||
        origin.document.hash !== expectedHash ||
        !origin.task.slot ||
        origin.task.done
      ) {
        throw Error(
          t(
            "任务原文已变化，请刷新后重新排期。",
            "The task changed. Refresh before rescheduling.",
          ),
        );
      }
      const { document, task } = origin;
      const zone = origin.task.slot.zone;
      const slot = {
        zone,
        start: instantInZone(start, zone),
        end: instantInZone(end, zone),
      };
      const content = changeTrackedTask(document.content, task, {
        ...task,
        slot,
      });
      await onPatch({ documentId: document.documentId, expectedHash, content });
      setProposal("");setError("");
    } catch (error) {
      if(!(error instanceof RescheduleCancelled)){setProposal(start+" – "+end);fail(error)}
    } finally {
      setSaving(false);
    }
  }
  function canSwitchEditor() {
    if (busy || saving) return false;
    if (editing?.form.changed || taskEditor?.form.changed) {
      setError(
        t(
          "修改尚未保存。请先保存或取消编辑，再切换事项。",
          "Save or cancel your changes before switching items.",
        ),
      );
      return false;
    }
    setError("");
    return true;
  }
  function schedule(key: string, date?: Date | string) {
    if (!canSwitchEditor()) return;
    const matches = unscheduled.filter((row) => unscheduledKey(row) === key);
    if (matches.length !== 1 || matches[0].task.duplicate) {
      fail(
        t(
          "任务已变化，请刷新后重新安排。",
          "The task changed. Refresh before scheduling.",
        ),
      );
      return;
    }
    // A month cell gives a local day, never a midnight instant or a due date.
    if (typeof date === "string") {
      try {
        date = new Date(zonedInput(date + "T09:00", zone));
      } catch (error) {
        fail(error);
        return;
      }
    }
    focus.remember();
    setEditing(null);
    setScheduleAt(date ?? true);
    setTaskEditor({ origin: matches[0], form: {} });
  }
  const edit = (key: string) => {
    if (!canSwitchEditor()) return;
    setScheduleAt(undefined);
    focus.remember();
    const dated = datedTasks.find((r) => r.key === key);
    if (dated) {
      setEditing(null);
      setTaskEditor({ origin: dated.origin, form: {} });
      return;
    }
    setTaskEditor(null);
    const row = projection.events.find((r) => r.key === key);
    if (row)
      setEditing({
        form: {},
        source: { document: row.document, block: row.block },
        event: row.event,
      });
  };
  const add = (date = anchor, time?: string, allDay = false) => {
    if (!canSwitchEditor()) return;
    focus.remember();
    setTaskEditor(null);
    if (!selectedTarget && !onCreateCalendar) {
      onNewDocument?.();
      return;
    }
    setEditing({ source: selectedTarget, date, time, allDay, form: {} });
  };
  const save = async (event?: CalendarEvent,copies?:CalendarEvent[],scope?:Scope) => {
    if (!editing || busy || saving) return;
    setSaving(true);
    setError("");
    try {
      const source = editing.source;
      if (source) {
        const { document, block } = source;
        const current = writable.find(
          (d) => d.documentId === document.documentId,
        );
        if (!current || current.hash !== document.hash)
          throw Error(
            t(
              "原文已变化，请刷新并重新打开事项。",
              "The source changed. Refresh and reopen this event.",
            ),
          );
        const blockSource = event
          ? saveEvents(block.text,event,copies,scope)
          : deleteCalendarEvent(block.text, editing.event!.id);
        await onPatch({
          documentId: document.documentId,
          expectedHash: document.hash,
          content: replaceCalendarBlock(document.content, block, blockSource),
        });
      } else if (event && onCreateCalendar) {
        if(copies?.length) await onCreateCalendar(event,copies);else await onCreateCalendar(event);
      } else {
        throw Error(
          t(
            "没有可写的日历文档。",
            "No writable calendar document is available.",
          ),
        );
      }
      if (event && !eventOverlaps(event, range.start, range.end, zone))
        chooseAnchor(eventDay(event, zone));
      finishEditing();
    } catch (e) {
      fail(e);
      throw e;
    } finally {
      setSaving(false);
    }
  };
  const scopeLabel = [range.start+" – "+addDays(range.end,-1),showEvents && t("日程","Events"),showTasks && t("任务","Tasks"),status!=="all" && (status==="done"?msg("已完成"):status==="planned"?msg("待办"):msg("已取消")),query].filter(Boolean).join(" · ");
  const editingSource = editing?.source;
  const currentEditing = editingSource
    ? writable.find((d) => d.documentId === editingSource.document.documentId)
    : undefined;
  return (
    <section
      ref={focus.scope}
      className="project-calendar inkstone-calendar"
      aria-label={msg("项目日历")}
    >
      {seriesDialog}
      <ProjectCalendarHeader
        spacePicker={spacePicker}
        onTaskView={onTaskView ? layout=>{if(canSwitchEditor())onTaskView(layout)}:undefined}
        view={view}
        anchor={anchor}
        timeZone={zone}
        range={range}
        busy={busy || saving}
        onView={chooseView}
        onTimeline={
          onTimeline
            ? () => {
                if (canSwitchEditor()) onTimeline(anchor);
              }
            : undefined
        }
        onDate={chooseAnchor}
        onNew={
          available.length || onCreateCalendar || onNewDocument
            ? () => add()
            : undefined
        }
        actions={
          <>
            <div className="calendar-heading-actions">
              {onUndo && (
                <button onClick={onUndo} title={undoLabel} aria-description={undoLabel} disabled={!canUndo || busy || saving}>
                  <Undo2 size={15} />
                  {msg("撤销上次日历修改")}
                </button>
              )}
              {onRefresh && (
                <button onClick={onRefresh} disabled={busy || saving}>
                  <RefreshCw size={15} /> {msg("刷新项目日历")}
                </button>
              )}
              <button onClick={()=>setReview(true)}>{msg("导出 ICS")}</button>
            </div>
            {view !== "agenda" && (
              <label>
                {msg("转到日期")}
                <DateField
                  filter
                  aria-label={msg("日历转到日期")}
                  value={anchor}
                  timeZone={zone}
                  required
                  onChange={chooseAnchor}
                />
              </label>
            )}
          </>
        }
        filtered={!showTasks || !showEvents || status !== "all" || !!query}
      >
        <div className="calendar-layer-filters">
          <label>
            <input
              type="checkbox"
              checked={showEvents}
              onChange={(e) => setShowEvents(e.target.checked)}
            />
            {t("显示日程", "Show events")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={showTasks}
              onChange={(e) => setShowTasks(e.target.checked)}
            />
            {t("显示任务", "Show tasks")}
          </label>
        </div>
        <div className="project-calendar-filters">
          {view === "agenda" && (
            <>
              <label>
                {msg("从")}
                <DateField
                  filter
                  aria-label={msg("日历范围开始")}
                  value={range.start}
                  timeZone={zone}
                  required
                  onChange={chooseRangeStart}
                  rangeStart={range.start}
                  rangeEnd={addDays(range.end, -1)}
                />
              </label>
              <label>
                {msg("至")}
                <DateField
                  filter
                  aria-label={msg("日历范围结束")}
                  value={addDays(range.end, -1)}
                  timeZone={zone}
                  required
                  onChange={chooseRangeEnd}
                  rangeStart={range.start}
                  rangeEnd={addDays(range.end, -1)}
                  min={range.start}
                />
              </label>
            </>
          )}
          <label>
            {msg("状态")}
            <select
              aria-label={msg("日历状态筛选")}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="all">{msg("全部状态")}</option>
              <option value="planned">{msg("待办")}</option>
              <option value="done">{msg("已完成")}</option>
              <option value="cancelled">{msg("已取消")}</option>
            </select>
          </label>
          <label className="calendar-query">
            {msg("查找事项")}
            <input
              aria-label={msg("查找日程")}
              placeholder={msg("标题或备注…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
      </ProjectCalendarHeader>
      {review && <ExportReview rows={visibleEvents} scope={scopeLabel} zone={zone} name="Inkstone-Calendar.ics" onClose={()=>setReview(false)}/>}
      <div className="calendar-range-description">
        <strong role="status">{!showTasks && !showEvents?t("已隐藏全部内容","All content hidden"):msg("共")+" "+visibleEvents.length+" "+msg("个事项")}</strong>
        <span>{scopeLabel} · {zone}{view==="agenda" && msg("· 完整日期结果")}</span>
        {(!showTasks || !showEvents || status!=="all" || !!query) && <button type="button" onClick={()=>{setShowEvents(true);setShowTasks(true);setQuery("");setStatus("all");}}>{t("重置筛选","Reset filters")}</button>}
      </div>
      {saving && <p role="status">{msg("正在保存…")}</p>}
      {proposal && <p role="status">
        {t("未写入，提议时间","Not saved. Proposed time")} · {proposal}
        {onRefresh && <button onClick={onRefresh} type="button">{t("重读原文","Refresh source")}</button>}
        <button onClick={()=>setProposal("")} type="button">{t("收起","Dismiss")}</button>
      </p>}
      {showTasks && unscheduled.length > 0 && (
        <UnscheduledTasks
          items={unscheduled}
          view={view}
          locked={busy || saving}
          onSelect={schedule}
        />
      )}
      <div className="calendar-main-split">
        {taskEditor && (
          <aside className="calendar-inspector">
            <TaskForm
              onRefresh={onRefresh}
              key={taskFormKey(taskEditor.origin, scheduleAt)}
              form={taskEditor.form}
              scheduleAt={scheduleAt}
              onScheduled={(day) => {
                if (view === "month" && (day < range.start || day >= range.end))
                  chooseAnchor(day);
              }}
              document={taskEditor.origin.document}
              current={documents.find(
                (d) => d.documentId === taskEditor.origin.document.documentId,
              )}
              origin={taskEditor.origin}
              openSourceLabel={msg("回到原文 ↗")}
              onOpenSource={() =>
                onOpen({
                  path: taskEditor.origin.document.path, ...(taskEditor.origin.document.projectId ? {documentId:taskEditor.origin.document.documentId}:{}),
                  line: taskEditor.origin.task.line,
                  taskId: taskEditor.origin.task.id,
                })
              }
              onPatch={onPatch}
              busy={busy}
              onAskForHelp={
                onAskForHelp
                  ? (task) => {
                      // The chat composer owns focus when switching away from the details form.
                      closeTaskEditor();
                      onAskForHelp(task);
                    }
                  : undefined
              }
              onClose={() => {
                closeTaskEditor();
                focus.restore();
              }}
            />
          </aside>
        )}
        {editing && (
          <aside className="project-calendar-editor calendar-inspector">
            <div className="calendar-editor-source">
              {msg("保存到：")}
              {editingSource?.document.title ?? t("日程安排.md", "Schedule.md")}{editingSource && editingSource.document.documentId!==PERSONAL_CALENDAR && " · "+msg("第")+editingSource.block.line+msg("行")}
              {editingSource && editingSource.document.documentId!==PERSONAL_CALENDAR && (
                <button
                  onClick={() =>
                    onOpen({
                      path: editingSource.document.path,
                      line: editingSource.block.line,
                      documentId: editingSource.document.documentId,
                      event:
                        editing.event && editingSource.block.data
                          ? {
                              blockId: editingSource.block.data.id,
                              eventId: editing.event.id,
                            }
                          : undefined,
                    })
                  }
                >
                  {msg("回到原文 ↗")}
                </button>
              )}
            </div>
            {!editing.event &&
              (available.length > 1 ||
                (available.length > 0 && editingSource && !currentEditing)) && (
                <label className="calendar-target-select">
                  {msg("新增事项保存到")}
                  <select
                    aria-label={msg("新事项所属日历块")}
                    value={
                      editingSource
                        ? editingSource.document.documentId +
                          ":" +
                          editingSource.block.data!.id
                        : ""
                    }
                    disabled={busy || saving}
                    onChange={(e) => {
                      const destination = available.find(
                        (entry) => entry.key === e.target.value,
                      );
                      if (!destination) return;
                      setTarget(destination.key);
                      setEditing({ ...editing, source: destination });
                    }}
                  >
                    {editingSource && !currentEditing && (
                      <option
                        disabled
                        value={
                          editingSource.document.documentId +
                          ":" +
                          editingSource.block.data!.id
                        }
                      >
                        {editingSource.document.title}
                      </option>
                    )}
                    {available.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.document.title}{t.document.documentId!==PERSONAL_CALENDAR && " · "+msg("第")+t.block.line+msg("行")}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            <EventEditor
              key={JSON.stringify([
                editing.event && editingSource?.document.documentId,
                editing.event && editingSource?.block.data?.id,
                editing.event?.id,
                editing.date,
                editing.time,
                editing.allDay,
              ])}
              form={editing.form}
              event={editing.event}
              siblings={editingSource?.block.data?.events}
              date={editing.date}
              initialTime={editing.time}
              initialAllDay={editing.allDay}
              timeZone={zone}
              busy={busy || saving}
              stale={
                !busy &&
                !!editingSource &&
                (!currentEditing ||
                  currentEditing.hash !== editingSource.document.hash)
              }
              onSave={save}
              onDelete={editing.event ? () => save() : undefined}
              onCancel={() => {
                finishEditing();
                setError("");
              }}
            />
          </aside>
        )}
        <div className="calendar-main-board">
          {view !== "agenda" ? (
            <CalendarBoard
              mode={view}
              onWeek={(day) => chooseView("week", day)}
              onSchedule={showTasks && !busy && !saving ? schedule : undefined}
              onMovePlan={
                !busy && !saving && !editing && !taskEditor
                  ? movePlan
                  : undefined
              }
              onMoveSlot={
                view === "week" && !busy && !saving && !editing && !taskEditor
                  ? moveTaskSlot
                  : undefined
              }
              rows={visibleEvents}
              anchor={anchor}
              timeZone={zone}
              onDate={add}
              onEdit={edit}
            />
          ) : (
            <CalendarAgenda
              rows={visibleEvents}
              timeZone={zone}
              onEdit={edit}
              onOpen={(key) => {
                const dated = datedTasks.find((r) => r.key === key);
                if (dated) {
                  onOpen({
                    path: dated.origin.document.path, ...(dated.origin.document.projectId ? {documentId:dated.origin.document.documentId}:{}),
                    line: dated.origin.task.line,
                    taskId: dated.origin.task.id,
                  });
                  return;
                }
                const row = projection.events.find((r) => r.key === key);
                if (row)
                  onOpen({
                    path: row.document.path,
                    line: row.block.line,
                    documentId: row.document.documentId,
                    event: {
                      blockId: row.block.data!.id,
                      eventId: row.event.id,
                    },
                  });
              }}
            />
          )}
        </div>
      </div>
      {projection.warnings.length > 0 && (
        <details className="calendar-warnings">
          <summary>
            {projection.warnings.length} {msg("个日历块需要检查（原文保留）")}
          </summary>
          <ul>
            {projection.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      {error && (
        <p className="calendar-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
