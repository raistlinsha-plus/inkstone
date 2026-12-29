import { RescheduleCancelled } from "./SeriesMove";
import { ruleName, repeatHint, rules } from "../calendar/repeatRules";
import { repeatTask, reminder, seriesInfo, withReminder } from "./recurrence";
import DateField from "../calendar/DateField";
import {
  rememberPlanningForm,
  type TaskEditing,
} from "../calendar/planningSession";
import { TaskChatContext, taskSource, chatOrigin } from "./TaskChat";
import {
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  CalendarClock,
  ChartGantt,
  ChevronRight,
  ExternalLink,
  FileText,
  Sparkles,
} from "lucide-react";
import "./task-detail.css";
import {
  currentTimeZone,
  dateInZone,
  dateTimeInput,
  zonedInput,
  type CalendarDocument,
} from "../content/calendar";
import {
  scanTrackedTasks,
  appendTrackedTasks,
  changeTrackedTask,
  taskStatus,
  taskMarker,
  setTaskPlan,
  type TaskDraft,
  type TaskHelpDraft,
} from "../content/tasks";
import { validTaskPlan } from "../content/tasksPlan";
import type { CalendarPatch } from "../calendar/ProjectCalendar";
import { translate as t, useLocale } from "../i18n";
import type { ProjectTask } from "./project";
import { isImeEvent } from "../platform/ime";
import TaskOrigin from "./TaskOrigin";
import { statusItems, statusKeys } from "./progress";

export default function TaskForm({
  form,
  scheduleAt,
  showPlan,
  onScheduled,
  document: doc,
  current,
  origin,
  onPatch,
  onClose,
  dismiss,
  busy,
  onCalendar,
  onAskForHelp,
  onOpenSource,
  openSourceLabel,
  branch,
  onRemoveBranch,
  onRefresh,
}: {
  onRefresh?:()=>void;
  form?: TaskEditing["form"];
  scheduleAt?: Date | true;
  showPlan?: boolean;
  onScheduled?: (day: string) => void;
  document: CalendarDocument;
  current?: CalendarDocument;
  origin?: ProjectTask;
  onPatch: (p: CalendarPatch) => Promise<void>;
  onClose: () => void;
  dismiss?: Ref<() => void>;
  busy: boolean;
  onCalendar?: (day: string) => void;
  onAskForHelp?: (task: TaskHelpDraft) => void;
  onOpenSource?: () => void;
  openSourceLabel?: string;
  branch?: React.ReactNode;
  onRemoveBranch?: () => void;
}) {
  useLocale();
  const task = origin?.task;
  const saved = form?.values;
  const [id] = useState(() => task?.id ?? crypto.randomUUID());
  const chat = useContext(TaskChatContext);
  const [link] = useState(() =>
    doc.personal && task ? taskSource(id) : undefined,
  );
  const [title, setTitle] = useState(saved?.title ?? task?.title ?? "");
  const [planStart, setPlanStart] = useState(
    saved?.planStart ?? task?.plan?.start ?? "",
  );
  const [planEnd, setPlanEnd] = useState(
    saved?.planEnd ?? task?.plan?.end ?? "",
  );
  const [planOpen, setPlanOpen] = useState(
    Boolean(
      showPlan ||
      saved?.planStart ||
      saved?.planEnd ||
      task?.plan ||
      task?.planConflict,
    ),
  );
  const [due, setDue] = useState(saved?.due ?? task?.due ?? "");
  const [repeat, setRepeat] = useState(saved?.repeat ?? 0);
  const [count, setCount] = useState(saved?.count ?? 4);
  const [alert, setAlert] = useState(
    () => saved?.alert ?? doc.content.includes(reminder),
  );
  const series = doc.personal && seriesInfo(doc.content);
  const [waiting, setWaiting] = useState(
    saved?.waiting ?? task?.waiting ?? false,
  );
  const [followOn, setFollowOn] = useState(
    saved?.followOn ?? task?.followOn ?? "",
  );
  const [zone, setZone] = useState(
    saved?.zone ?? task?.slot?.zone ?? currentTimeZone(),
  );
  const [start, setStart] = useState(
    saved?.start ??
      (task?.slot ? dateTimeInput(task.slot.start, task.slot.zone) : ""),
  );
  const [end, setEnd] = useState(
    saved?.end ??
      (task?.slot ? dateTimeInput(task.slot.end, task.slot.zone) : ""),
  );
  const [showSlotOnOpen] = useState(() =>
    Boolean(scheduleAt || task?.slot || saved?.start || saved?.end),
  );
  useEffect(() => {
    if (scheduleAt instanceof Date && !saved && !task?.slot) {
      setStart(dateTimeInput(scheduleAt.toISOString(), zone));
      setEnd(
        dateTimeInput(
          new Date(scheduleAt.getTime() + 3600000).toISOString(),
          zone,
        ),
      );
    }
  }, [scheduleAt]);
  const [status, setStatus] = useState(() => taskStatus(saved ?? task ?? {}));
  const states = statusItems();
  const done = status === "done";
  const inProgress = status === "active";
  useEffect(() => {
    rememberPlanningForm(form, {
      title,
      repeat,
      count,
      alert,
      planStart,
      planEnd,
      due,
      done,
      inProgress,
      waiting,
      followOn,
      start,
      end,
      zone,
    });
  }, [
    form,
    title,
    repeat,
    count,
    alert,
    planStart,
    planEnd,
    due,
    done,
    inProgress,
    waiting,
    followOn,
    start,
    end,
    zone,
  ]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmRemove,setConfirmRemove]=useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Escape and backdrop close use the same dirty check in the modal and inspector.
  function dismissDraft() {
    if (saving) return;
    if (!form?.changed) onClose();
    else setConfirmDiscard((shown) => !shown);
  }
  useImperativeHandle(dismiss, () => dismissDraft);
  const submitting = useRef(false);
  const stale = !current || current.hash !== doc.hash;
  const updated = stale && current ? scanTrackedTasks(current.content).find(r=>r.id===id):null;
  const reminderAt = () => {
    if(done) return t("已完成，不再提醒","Completed, no reminder");
    if(!start) return (due || planStart) ? (due || planStart)+" 09:00" : t("请先选择日期","Select a date");
    try{return dateTimeInput(zonedInput(start,zone),currentTimeZone()).replace("T"," ")}
    catch{return t("请核对执行时段和时区","Check time and zone")}
  };
  async function write(
    action: "save" | "calendar" | "untrack" | "rekey" | "help",
  ) {
    if (busy || submitting.current || stale) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      let content: string;
      let occurrences: CalendarPatch["occurrences"];
      let calendarDay: string | undefined;
      let helpDraft: TaskHelpDraft | undefined;
      if (action === "rekey" && task?.duplicate) {
        content =
          doc.content.slice(0, task.markerFrom) +
          taskMarker({ ...task, id: crypto.randomUUID() }) +
          doc.content.slice(task.markerTo);
      } else if (action === "untrack" && task)
        content = doc.personal
          ? ""
          : changeTrackedTask(doc.content, task, null);
      else {
        const plan =
          planStart || planEnd ? { start: planStart, end: planEnd } : undefined;
        if (plan && !validTaskPlan(plan)) {
          setPlanOpen(true);
          throw Error(
            t(
              "请填写计划的起止日，结束日不能早于开始日。",
              "Enter both dates. The end cannot precede the start.",
            ),
          );
        }
        if (Boolean(start) !== Boolean(end))
          throw Error(
            t(
              "请同时填写开始和结束时间。",
              "Enter both the start and end of the time slot.",
            ),
          );
        const instant = (field: "start" | "end", value: string) =>
          task?.slot?.zone === zone &&
          dateTimeInput(task.slot[field], zone) === value
            ? task.slot[field]
            : zonedInput(value, zone);
        const draft: TaskDraft = {
          id,
          title: title.trim(),
          due: due || undefined,
          done,
          inProgress: inProgress || undefined,
          waiting: waiting || undefined,
          followOn: waiting && followOn ? followOn : undefined,
          slot:
            start && end
              ? {
                  start: instant("start", start),
                  end: instant("end", end),
                  zone,
                }
              : undefined,
        };
        if (action === "help") helpDraft = plan ? { ...draft, plan } : draft;
        if (
          action === "calendar" ||
          (action === "save" && scheduleAt && draft.slot)
        )
          calendarDay = draft.slot
            ? dateInZone(new Date(draft.slot.start))
            : (plan?.start ?? draft.due ?? draft.followOn);
        const sameLine =
          task &&
          task.title === draft.title &&
          taskStatus(task) === status &&
          task.due === draft.due &&
          Boolean(task.waiting) === Boolean(draft.waiting) &&
          task.followOn === draft.followOn &&
          task.slot?.start === draft.slot?.start &&
          task.slot?.end === draft.slot?.end &&
          task.slot?.zone === draft.slot?.zone;
        content = !task
          ? appendTrackedTasks(doc.content, [draft])
          : sameLine
            ? doc.content
            : changeTrackedTask(doc.content, task, draft);
        if (task?.plan?.start !== plan?.start || task?.plan?.end !== plan?.end)
          content = setTaskPlan(content, id, plan);
        if (doc.personal) {
          if (alert && !plan && !draft.slot && !draft.due)
            throw Error(
              t(
                "请设置截止日、计划或执行时段。",
                "Choose a date or time first.",
              ),
            );
          const fromChat = !!doc.chatTaskIds?.includes(id);
          if (fromChat && !content.includes(chatOrigin))
            content += "\n\n" + chatOrigin;
          content = withReminder(content, alert);
          if (repeat && !series) {
            const [first, ...copies] = repeatTask(
              { ...draft, plan },
              repeat,
              count,
              alert,
              fromChat,
            );
            content =
              content.trimEnd() + "\n\n" + seriesInfo(first.content)![0];
            occurrences = copies;
          }
        }
      }
      if (content !== doc.content)
        await onPatch({
          documentId: doc.documentId,
          expectedHash: doc.hash,
          ...(occurrences ? { occurrences } : {}),
          content,
        });
      if (helpDraft) {
        onAskForHelp?.(helpDraft);
        return;
      }
      onClose();
      if (calendarDay) {
        if (action === "calendar") onCalendar?.(calendarDay);
        else onScheduled?.(calendarDay);
      }
    } catch (e) {
      if (!(e instanceof RescheduleCancelled))
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
      submitting.current = false;
    }
  }
  const locked = busy || saving || stale;
  const scheduleFields = (
    <div className="task-detail-schedule">
      <details open={showSlotOnOpen || undefined}>
        <summary>
          <CalendarClock size={16} aria-hidden="true" />
          {t("安排执行时段", "Schedule a time slot")}
          <ChevronRight
            size={15}
            aria-hidden="true"
            className="task-detail-chevron"
          />
        </summary>
        <div className="task-detail-times">
          <label className="task-detail-field">
            {t("开始", "Start")}
            <DateField
              type="datetime-local"
              autoFocus={!!scheduleAt}
              value={start}
              timeZone={zone}
              onChange={setStart}
              hint={t("选择开始时间", "Select start time")}
            />
          </label>
          <label className="task-detail-field">
            {t("结束", "End")}
            <DateField
              type="datetime-local"
              value={end}
              defaultTime="10:00"
              timeZone={zone}
              onChange={setEnd}
              hint={t("选择结束时间", "Select end time")}
            />
          </label>
          <label className="task-detail-field task-detail-zone">
            {t("时区", "Time zone")}
            <input value={zone} onChange={(e) => setZone(e.target.value)} />
          </label>
        </div>
      </details>
      {onCalendar && (start || due || planStart || (waiting && followOn)) && (
        <button
          type="button"
          className="task-detail-calendar"
          disabled={!title.trim()}
          onClick={(e) => {
            if (e.currentTarget.form?.reportValidity()) void write("calendar");
          }}
        >
          {t("保存并在日历中查看", "Save and show in calendar")}
          <ExternalLink size={12} aria-hidden="true" />
        </button>
      )}
    </div>
  );
  const sourceLabel = openSourceLabel ?? t("打开原文", "Open source document");
  const source = (
    <>
      <FileText size={14} aria-hidden="true" />
      <span>
        {doc.title}
        {task ? " · L" + task.line : ""}
        {doc.chatTaskIds?.includes(id) && t(" · 来自问答", " · From chat")}
      </span>
    </>
  );
  return (
    <form
      className="task-detail-form"
      aria-label={t("任务详情", "Task details")}
      onSubmit={(e) => {
        e.preventDefault();
        void write("save");
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !isImeEvent(e.nativeEvent) && !saving) {
          e.preventDefault();
          if(confirmRemove)setConfirmRemove(false);else dismissDraft();
        }
      }}
    >
      <header className="task-detail-heading">
        <h2>
          {task ? t("任务详情", "Task details") : t("新增任务", "New task")}
        </h2>
        {link && chat ? (
          <button
            type="button"
            className="task-detail-source"
            disabled={busy || saving}
            onClick={() => {
              if (form?.changed) {
                setError(
                  t(
                    "请先保存或取消本次修改。",
                    "Save or cancel these changes first.",
                  ),
                );
                return;
              }
              onClose();
              requestAnimationFrame(() => chat(link));
            }}
          >
            {t(
              "个人任务 · 回到原对话",
              "Personal task · Open original conversation",
            )}
            <ExternalLink size={12} aria-hidden="true" />
          </button>
        ) : doc.personal ? (
          <span className="task-detail-source">
            {doc.chatTaskIds?.includes(id)
              ? t(
                  "个人任务 · 来自问答 · 本机无对话链接",
                  "Personal task · From chat · No local link",
                )
              : t(
                  "个人任务 · 仅保存在本机",
                  "Personal task · Stored on this device",
                )}
          </span>
        ) : onOpenSource ? (
          <button
            type="button"
            className="task-detail-source"
            aria-label={sourceLabel}
            title={sourceLabel + " · " + doc.title}
            disabled={busy || saving}
            onClick={onOpenSource}
          >
            {source}
            <ExternalLink size={12} aria-hidden="true" />
          </button>
        ) : (
          <span className="task-detail-source">{source}</span>
        )}
      </header>
      <div className="task-detail-body">
        {stale && !busy && (
          <p role="alert">
            {t(
              "原文已更改，请重开任务后核对。",
              "The source changed. Reopen this task to review it.",
            )}
            <br/>{t("打开时","At opening")} · {task?.title} {task?.due} {task?.slot?.start}
            <br/>{t("最新原文","Latest source")} · {updated?.title ?? t("任务已移除或不可用","Removed or unavailable")} {updated?.due} {updated?.slot?.start}
            <br/><button type="button" onClick={async()=>{try{
              await navigator.clipboard.writeText(JSON.stringify({title,done,inProgress,due,planStart,planEnd,waiting,followOn,start,end,zone,repeat,count,alert},null,2));
              setError(t("当前输入已复制","Draft copied"));
            }catch{setError(t("无法写入剪贴板，请手动复制。","Clipboard unavailable. Copy manually."))}}}>{t("复制当前输入","Copy draft")}</button>
            {onRefresh && <button type="button" onClick={onRefresh}>{t("重读原文","Refresh source")}</button>}
          </p>
        )}
        {task?.duplicate ? (
          <p role="alert">
            {t(
              "此文档中有重复的任务 ID。为这一处重新编号后即可分别编辑。",
              "This document contains duplicate task IDs. Give this occurrence a new ID to edit the tasks independently.",
            )}
          </p>
        ) : (
          <fieldset className="task-detail-fields" disabled={locked}>
            <label className="task-detail-field">
              {t("任务标题", "Task title")}
              <input
                value={title}
                required
                maxLength={1500}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus={!scheduleAt}
              />
            </label>
            {branch}
            {scheduleAt && scheduleFields}
            {scheduleAt && <small role="status">{t("确认前不会排入日历","Only scheduled after confirmation")} · {start.replace("T"," ")} – {end.replace("T"," ")} · {zone}{due && t(" · 截止日保留 "," · Due date kept ")+due}</small>}
            <div
              role="radiogroup"
              aria-label={t("任务状态", "Task status")}
              className="task-detail-progress"
            >
              {statusKeys.map((key) => {
                const [Icon, name] = states[key];
                return (
                  <label key={key} data-state={key}>
                    <input
                      type="radio"
                      name="task-status"
                      value={key}
                      checked={key === status}
                      onChange={() => setStatus(key)}
                    />
                    <Icon aria-hidden="true" size={15} />
                    {name}
                  </label>
                );
              })}
            </div>
            <div className="task-detail-status">
              <label>
                <input
                  type="checkbox"
                  checked={waiting}
                  onChange={(e) => setWaiting(e.target.checked)}
                />
                {t("等回复", "Waiting for a reply")}
              </label>
              {task && (
                <button
                  type="button"
                  className="task-detail-untrack"
                  onClick={onRemoveBranch ?? (() => setConfirmRemove(true))}
                >
                  {doc.personal
                    ? series
                      ? t("跳过本次", "Skip this time")
                      : t("删除任务", "Delete task")
                    : t("取消跟踪", "Stop tracking")}
                </button>
              )}
            </div>
            {confirmRemove && <div role="alert">
              {title} · {doc.personal ? series?t("仅跳过本次，其他日期保留。","Skip only this occurrence.") : t("仅删除此任务，不删除子任务。","Only this task will be deleted. Children are kept.") : t("原勾选项保留，任务与日历标记将移除。","Keep the source checkbox. Remove task and calendar markers.")}
              <button type="button" autoFocus onClick={()=>setConfirmRemove(false)}>{t("保留任务","Keep task")}</button>
              <button type="button" onClick={()=>void write("untrack")}>{t("确认移除","Confirm removal")}</button>
            </div>}
            <div className="task-detail-dates">
              <label className="task-detail-field">
                {t("截止日", "Due date")}
                <DateField
                  type="date"
                  value={due}
                  onChange={setDue}
                  hint={t("未设置", "Not set")}
                />
              </label>
              {waiting && (
                <label className="task-detail-field">
                  {t("跟进日", "Follow-up date")}
                  <DateField
                    type="date"
                    value={followOn}
                    onChange={setFollowOn}
                    hint={t("未设置", "Not set")}
                  />
                </label>
              )}
            </div>
            <small>{t("计划是工作日期，执行时段是何时做，截止是最晚完成日，跟进是何时追问。","Plan work dates, schedule a time, set a deadline and decide when to follow up.")}</small>
            {!doc.personal && <small>{t("仅个人任务可设置重复和应用内提醒。","Repeat and in-app reminders are available for personal tasks.")}</small>}
            {doc.personal && (
              <div className="personal-repeat">
                {series ? (
                  <small>
                    {ruleName(Number(series[2]))} · {series[3]} / {series[4]}　
                    {doc.content.includes("<!--inkstone-exception:v1-->")
                      ? t("已单独改期", "Rescheduled separately")
                      : t("改期时可选择范围", "Choose scope when rescheduling")}
                  </small>
                ) : (
                  <div>
                    <label>
                      {t("重复", "Repeat")}
                      <select
                        value={repeat}
                        onChange={(e) => setRepeat(Number(e.target.value))}
                      >
                        {[0, ...rules].map((r) => (
                          <option value={r} key={r}>
                            {ruleName(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!!repeat && (
                      <label>
                        {t("共", "Total")}
                        <input
                          type="number"
                          min={2}
                          max={52}
                          value={count || ""}
                          onChange={(e) => setCount(Number(e.target.value))}
                        />
                        {t("次", "times")}
                      </label>
                    )}
                  </div>
                )}
                {!!repeat && (
                  <small>
                    {repeatHint(
                      start.slice(0, 10) || planStart || due,
                      repeat,
                      count,
                    ) ||
                      t(
                        "先选日期，重复次数包含本次。",
                        "Select a date. Count includes this task.",
                      )}
                    {t(
                      " · 按执行时段、计划首日或截止日依次确定首日。",
                      " · Uses the slot, plan start, then due date.",
                    )}
                  </small>
                )}
                <label>
                  <input
                    type="checkbox"
                    checked={alert}
                    onChange={(e) => setAlert(e.target.checked)}
                  />
                  {t("应用内提醒", "In-app reminder")}
                </label>
                {alert && (
                  <small role="status">
                    {t("本地提醒时间","Local reminder")} · {reminderAt()} · {currentTimeZone()}<br/>
                    {t(
                      "在执行时段开始时提醒。未排时段则在截止日或计划首日的上午 9 点提醒，限当天打开应用时。",
                      "At start time or 9 am on the due or first planned day, while the app is open that day.",
                    )}
                  </small>
                )}
              </div>
            )}
            {task?.planConflict ? (
              <p role="alert">
                {t(
                  "计划记录重复或日期无效，请核对原文。",
                  "Plan records are duplicated or invalid. Check the source.",
                )}
              </p>
            ) : (
              <div className="task-detail-schedule">
                <details
                  open={planOpen}
                  onToggle={(event) => setPlanOpen(event.currentTarget.open)}
                >
                  <summary>
                    <ChartGantt size={16} aria-hidden="true" />
                    {t("计划区间", "Plan dates")}
                    <ChevronRight
                      size={15}
                      aria-hidden="true"
                      className="task-detail-chevron"
                    />
                  </summary>
                  <div className="task-detail-dates">
                    <label className="task-detail-field">
                      {t("计划开始日", "Plan start")}
                      <DateField
                        value={planStart}
                        rangeStart={planStart}
                        rangeEnd={planEnd}
                        onChange={(v) => {
                          setPlanStart(v);
                          if (!planEnd || planEnd === planStart) setPlanEnd(v);
                        }}
                        hint={t("选择日期", "Select date")}
                      />
                    </label>
                    <label className="task-detail-field">
                      {t("计划结束日", "Plan end")}
                      <DateField
                        value={planEnd}
                        rangeStart={planStart}
                        rangeEnd={planEnd}
                        onChange={setPlanEnd}
                        hint={t("含当天", "Inclusive")}
                      />
                    </label>
                  </div>
                  <div className="task-detail-plan-note">
                    <small>
                      {t(
                        "含起止日，截止日与执行时段单独设置。",
                        "Includes both days. Due date and time slot are separate.",
                      )}
                    </small>
                    {(planStart || planEnd) && (
                      <button
                        type="button"
                        onClick={() => {
                          setPlanStart("");
                          setPlanEnd("");
                        }}
                      >
                        {t("清除计划", "Clear dates")}
                      </button>
                    )}
                  </div>
                </details>
              </div>
            )}
            {!done && due && planEnd && planEnd > due && (
              <small className="task-date-advice" role="status">
                {t(
                  "计划晚于截止日，保存时会保留这两个日期。",
                  "This plan ends after the due date. Both dates will be kept.",
                )}
              </small>
            )}
            {!scheduleAt && scheduleFields}
          </fieldset>
        )}
        {task && !task.duplicate && onAskForHelp && <small>{t("保存并拆解将打开问答草稿，由你确认发送。","Save and break down opens a chat draft for you to send.")}</small>}
        {task && (!doc.personal || doc.content.includes(chatOrigin)) && doc.chatTaskIds?.includes(task.id) && (
          <TaskOrigin documentId={doc.personal ? "personal" : doc.documentId} taskId={task.id} />
        )}
        {error && (
          <p className="calendar-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {confirmDiscard ? (
        <div className="task-detail-actions task-discard">
          <strong role="alert">
            {t("放弃未保存的修改？", "Discard unsaved changes?")}
          </strong>
          <div className="task-detail-submit">
            <button
              type="button"
              autoFocus
              onClick={() => setConfirmDiscard(false)}
            >
              {t("继续编辑", "Keep editing")}
            </button>
            <button
              type="button"
              disabled={saving}
              data-danger
              onClick={onClose}
            >
              {t("放弃修改", "Discard")}
            </button>
          </div>
        </div>
      ) : (
        <div className="task-detail-actions">
          {task && !task.duplicate && onAskForHelp && (
            <button
              type="button"
              className="task-detail-help"
              disabled={locked || !title.trim()}
              onClick={(e) => {
                if (e.currentTarget.form?.reportValidity()) void write("help");
              }}
            >
              <Sparkles size={15} aria-hidden="true" />
              {t("保存并拆解", "Save and break down with AI")}
            </button>
          )}
          <div className="task-detail-submit">
            <button type="button" onClick={onClose} disabled={saving}>
              {t("取消", "Cancel")}
            </button>
            {task?.duplicate ? (
              <button
                type="button"
                disabled={busy || saving || stale}
                onClick={() => void write("rekey")}
              >
                {t("为这项重新编号", "Assign a new ID")}
              </button>
            ) : (
              <button
                className="task-detail-save"
                type="submit"
                disabled={busy || saving || stale || !title.trim()}
              >
                {t("保存任务", "Save task")}
              </button>
            )}
          </div>
        </div>
      )}
    </form>
  );
}
