import { invoke as invokeTyped } from "../platform/ipc";
import DateField from "../calendar/DateField";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import ModalDialog from "../ModalDialog";
import { isTaskNote } from "../library/mediaTypes";
import type { LibraryView } from "../library";
import type { FileData, SaveResult } from "../types";
import { useLocale } from "../i18n";
import { documentChatTasks, chatOrigin } from "./TaskChat";
import { assessTask } from "../assistant/taskEvidence";
import {
  appendTrackedTasks,
  taskLine,
  scanTrackedTasks,
  type TrackedTask,
} from "../content/tasks";
import {
  actionId,
  choice,
  type ActionChoice,
  type TaskSource,
} from "./chatActions";
import "./chat-tasks.css";

export interface ChatTaskMessage {
  source: TaskSource;
  text: string;
  selection?: string;
  meeting?: { jobId: string; projectId: string; actions: string[] };
  question?: string;
  office?: { title: string; markdown: string };
}
type Destination = { id: string; data: FileData };
export interface TaskSave {
  projectId: string;
  documentId: string;
  taskIds: string[];
  before: FileData;
  after: string;
  result: SaveResult;
}
export default function ChatTaskDialog({
  message,
  library,
  currentProject,
  currentPath,
  onClose,
  beforeSave,
  onSaved,
  onNoteSaved,
  onPersonalSaved,
  onOpenResult,
  onUpdateNote,
}: {
  message: ChatTaskMessage;
  library: LibraryView;
  currentProject: string;
  currentPath?: string;
  onClose: () => void;
  beforeSave: (documentId: string) => void;
  onSaved: (save: TaskSave) => void;
  onNoteSaved?: () => void;
  onPersonalSaved?: (count: number) => void;
  onUpdateNote?: () => void;
  onOpenResult?: (projectId: string, path: string) => Promise<void>;
}) {
  const { t, language } = useLocale();
  const office = message.office;
  const [saveAnswer, setSaveAnswer] = useState(!!office);
  const [noteTitle, setNoteTitle] = useState(office?.title ?? "");
  const [savedNote, setSavedNote] = useState<{
    id: string;
    path: string;
  } | null>(null);
  const savedPath = savedNote?.path;
  const [receipt, setReceipt] = useState<{
    path: string;
    tasks: number;
  } | null>(null);
  const heading = office
    ? t("整理到工作台", "Organize answer")
    : t("从聊天创建任务", "Create tasks from chat");
  const [includeQuestion, setIncludeQuestion] = useState(false);
  const sourceText = useRef<HTMLTextAreaElement>(null);
  const [project, setProject] = useState(
    message.meeting?.projectId ??
      (message.source.general ? "" : currentProject),
  );
  const projects = library.projects.filter(
    (p) =>
      !p.archived && (!message.meeting || p.id === message.meeting.projectId),
  );
  const globalDestination =
    message.source.general && !office && !message.meeting;
  const personal = globalDestination && !project;
  const activeProject = projects.some((p) => p.id === project);
  const docs = library.documents.filter(
    (d) =>
      activeProject &&
      d.projectId === project &&
      d.status === "ready" &&
      isTaskNote(d.path),
  );
  const [documentId, setDocumentId] = useState(
    () => docs.find((d) => d.path === currentPath)?.id ?? "",
  );
  const [target, setTarget] = useState<Destination | null>(null);
  const [rows, setRows] = useState<ActionChoice[]>(() => {
    if (message.meeting)
      return message.meeting.actions.flatMap((quote) => {
        const index = message.text.lastIndexOf("\n- " + quote) + 3;
        if (index < 3) return [];
        const row = choice(message.text, index, index + quote.length);
        return row ? [row] : [];
      });
    const selected = message.selection;
    if (
      !selected ||
      message.text.indexOf(selected) !== message.text.lastIndexOf(selected)
    )
      return [];
    const index = message.text.indexOf(selected);
    const item =
      index === -1
        ? undefined
        : choice(message.text, index, index + selected.length);
    return item ? [{ ...item, selected: true }] : [];
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [existing, setExisting] = useState<Map<ActionChoice, TrackedTask>>(
    new Map(),
  );
  const [working, setWorking] = useState(false);
  const lock = useRef(false);
  const activeExtraction = useRef<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [generation, reload] = useState(0);
  const selectedNote = docs.some((doc) => doc.id === documentId);
  const createTaskList =
    activeProject &&
    ((!documentId && docs.length === 0) || documentId === "new:" + project);
  useEffect(() => {
    let current = true;
    setTarget(null);
    setExisting(new Map());
    setError("");
    if (selectedNote && !saveAnswer)
      void invoke<FileData>("task_document", { projectId: project, documentId })
        .then((data) => {
          if (current) setTarget({ id: documentId, data });
        })
        .catch((e) => {
          if (current) setError(String(e));
        });
    return () => {
      current = false;
    };
  }, [project, documentId, selectedNote, generation, saveAnswer]);
  function add(item: ActionChoice, selected: boolean) {
    setRows((old) =>
      old.some(
        (r) =>
          !!r.fromQuestion === !!item.fromQuestion &&
          r.startChar === item.startChar &&
          r.quote === item.quote,
      ) || old.length >= 8
        ? old
        : [...old, { ...item, selected }],
    );
  }
  function addSelection() {
    const el = sourceText.current;
    if (!el) return;
    const item = choice(message.text, el.selectionStart, el.selectionEnd);
    if (item) {
      add(item, true);
      setError("");
    } else
      setError(
        t(
          "请选取 1 至 8000 字原话。",
          "Select 1 to 8,000 characters from the message.",
        ),
      );
  }
  async function extract() {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    setError("");
    setNotice("");
    const requestId = crypto.randomUUID();
    activeExtraction.current = requestId;
    setExtracting(true);
    try {
      const suggestions = await invoke<
        { title: string; quote: string; role?: string }[]
      >("task_extract", { source: message.source, includeQuestion, requestId });
      if (activeExtraction.current !== requestId) return;
      for (const s of suggestions) {
        const fromQuestion =
          includeQuestion &&
          message.source.candidateId !== null &&
          s.role === "user";
        const origin = fromQuestion ? (message.question ?? "") : message.text;
        const start = origin.indexOf(s.quote);
        if (start < 0) continue;
        const item = choice(origin, start, start + s.quote.length, s.title);
        if (item) add({ ...item, fromQuestion, model: true }, false);
      }
      setNotice(
        suggestions.length
          ? t(
              "请逐项核对并勾选。",
              "Review and select the suggestions to keep.",
            )
          : t(
              "未提取到可对应原话的行动。可手选原文。",
              "No matching actions found. You can still select a passage.",
            ),
      );
    } catch (e) {
      if (activeExtraction.current === requestId) setError(String(e));
    } finally {
      activeExtraction.current = null;
      setExtracting(false);
      lock.current = false;
      setWorking(false);
    }
  }
  async function stopExtraction() {
    const requestId = activeExtraction.current;
    if (!requestId) return;
    activeExtraction.current = null;
    setNotice(
      t(
        "已停止提取，可手选原话。",
        "Extraction stopped. You can select a passage.",
      ),
    );
    try {
      await invoke("cancel_chat", { requestId });
    } catch (e) {
      setError(String(e));
    }
  }
  const checks = rows.map((r) =>
    r.model
      ? assessTask(
          r.title,
          r.quote,
          r.fromQuestion ? (message.question ?? "") : message.text,
        )
      : undefined,
  );
  const selected = rows.filter(
    (r, i) => r.selected && (!checks[i] || checks[i]?.status === "ready"),
  );
  const ready =
    personal ||
    (saveAnswer && activeProject && !!noteTitle.trim()) ||
    createTaskList ||
    (selectedNote &&
      target?.id === documentId &&
      target &&
      !target.data.missing &&
      !target.data.draft);
  // IDs are derived from the exact source, scalar offset and destination.
  // Two equal titles from different sources must remain independent.
  function reviewExisting(ids: string[], current: TrackedTask[]) {
    const byId = new Map(current.map((task) => [task.id.toLowerCase(), task]));
    const repeated = new Map<ActionChoice, TrackedTask>();
    ids.forEach((id, index) => {
      const prior = byId.get(id);
      if (prior) repeated.set(selected[index], prior);
    });
    setExisting(repeated);
    return repeated.size > 0;
  }
  async function save() {
    if (!ready || lock.current || (!selected.length && !saveAnswer)) return;
    lock.current = true;
    setWorking(true);
    setError("");
    try {
      if (personal) {
        const { conversationId, turnId, candidateId, general } = message.source;
        const quotes = await Promise.all(
          selected.map(async (r) => ({
            taskId: await actionId(message.source, "personal", r),
            quote: r.quote,
            fromQuestion: !!r.fromQuestion,
            startChar: r.startChar,
            ...(r.model && { modelTitle: r.title.trim() }),
          })),
        );
        const ids = quotes.map((q) => q.taskId);
        const previous = await invokeTyped("personal_task_list", {});
        if (
          reviewExisting(
            ids,
            previous
              .filter((row) => ids.includes(row.id))
              .flatMap((row) => scanTrackedTasks(row.content)),
          )
        )
          return;
        const contents = quotes.map(({ taskId: id }, i) => {
          const item = selected[i];
          return (
            taskLine({
              id,
              title: item.title,
              ...(item.due ? { due: item.due } : {}),
            }) +
            "\n\n" +
            chatOrigin
          );
        });
        beforeSave("");
        await invokeTyped("personal_tasks_from_chat", {
          source: message.source,
          quotes,
          contents,
        });
        if (candidateId)
          for (const { taskId } of quotes) {
            try {
              localStorage.setItem(
                "inkstone:task-chat:" + taskId,
                JSON.stringify({
                  conversation: conversationId,
                  turn: turnId,
                  candidate: candidateId,
                  general,
                }),
              );
            } catch {
              /* Verified quotes remain available in the native store. */
            }
          }
        window.dispatchEvent(new Event("inkstone:personal-tasks-changed"));
        onPersonalSaved?.(quotes.length);
        onClose();
        return;
      }
      let destination = target;
      if (saveAnswer && office) {
        if (
          !activeProject ||
          !/\.(md|markdown)$/i.test(noteTitle.trim()) ||
          /[\\/\r\n]/.test(noteTitle)
        )
          throw Error(
            t(
              "请输入有效的 Markdown 文件名。",
              "Enter a valid Markdown filename.",
            ),
          );
        beforeSave("");
        if (savedNote) {
          const data = await invoke<FileData>("task_document", {
            projectId: project,
            documentId: savedNote.id,
          });
          destination = { id: savedNote.id, data };
        } else {
          destination = await invoke<Destination>("office_save_answer_note", {
            projectId: project,
            title: noteTitle.trim(),
            content: office.markdown,
            source: message.source,
          });
          setSavedNote({ id: destination.id, path: destination.data.path });
          onNoteSaved?.();
        }
        if (!selected.length) {
          setReceipt({ path: destination.data.path, tasks: 0 });
          return;
        }
      } else if (createTaskList) {
        beforeSave("");
        destination = await invoke<Destination>("task_prepare_chat_note", {
          projectId: project,
          purpose: "taskList",
          language,
          source: message.source,
        });
      }
      if (!destination) return;
      const { id, data } = destination;
      if (data.missing || data.draft)
        throw Error(
          t(
            "请先打开目标文档核对待恢复的编辑。",
            "Open the note to resolve pending edits first.",
          ),
        );
      const tasks = await Promise.all(
        selected.map(async (r) => ({
          id: await actionId(message.source, id, r),
          title: r.title.trim(),
          ...(r.due ? { due: r.due } : {}),
        })),
      );
      if (
        reviewExisting(
          tasks.map((task) => task.id),
          scanTrackedTasks(data.content),
        )
      )
        return;
      const after = appendTrackedTasks(data.content, tasks);
      beforeSave(id);
      const result = await invoke<SaveResult>("task_save_from_chat", {
        projectId: project,
        documentId: id,
        expectedHash: data.hash,
        content: after,
        source: message.source,
        quotes: tasks.map((task, i) => ({
          taskId: task.id,
          startChar: selected[i].startChar,
          ...(selected[i].model && { modelTitle: task.title }),
          quote: selected[i].quote,
          fromQuestion: !!selected[i].fromQuestion,
        })),
      });
      const taskIds = tasks.map((task) => task.id);
      documentChatTasks(id, taskIds);
      onSaved({
        projectId: project,
        documentId: id,
        taskIds,
        before: data,
        after,
        result,
      });
      if (office) setReceipt({ path: data.path, tasks: tasks.length });
      else onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }
  function update(index: number, patch: Partial<ActionChoice>) {
    setRows((old) =>
      old.map((r, i) =>
        i === index
          ? {
              ...r,
              ...patch,
              ...(r.model && !("selected" in patch) ? { selected: false } : {}),
            }
          : r,
      ),
    );
  }
  if (receipt)
    return (
      <ModalDialog
        label={heading}
        className="chat-task-dialog office-review"
        onClose={onClose}
      >
        <h2>{heading}</h2>
        <p role="status">
          {t("已写入", "Saved to")}{" "}
          {projects.find((p) => p.id === project)?.title} /{" "}
          {receipt.path.split("/").at(-1)}
        </p>
        {receipt.tasks > 0 && (
          <p>
            {t("已确认任务", "Confirmed tasks")} · {receipt.tasks}
          </p>
        )}
        <div className="chat-task-actions">
          <button onClick={onClose}>{t("完成", "Done")}</button>
          {onOpenResult && (
            <button
              className="primary"
              onClick={() =>
                void onOpenResult(project, receipt.path).catch((e) =>
                  setError(String(e)),
                )
              }
            >
              {t("打开笔记", "Open note")}
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
      </ModalDialog>
    );
  return (
    <ModalDialog
      label={heading}
      onClose={onClose}
      busy={working}
      className={office ? "chat-task-dialog office-review" : "chat-task-dialog"}
    >
      <h2>{heading}</h2>
      {office && (
        <div className="office-note-choice">
          {onUpdateNote && !savedPath && (
            <button
              className="office-update-existing"
              type="button"
              disabled={working}
              onClick={onUpdateNote}
            >
              {t("更新已有笔记", "Update an existing note")}
            </button>
          )}
          <label>
            <input
              type="checkbox"
              checked={saveAnswer}
              disabled={working || !!savedPath}
              onChange={(e) => setSaveAnswer(e.target.checked)}
            />{" "}
            {t("保存回答与引用为笔记", "Save answer and citations as a note")}
          </label>
          {saveAnswer && (
            <>
              <label>
                {t("笔记文件名", "Note filename")}
                <input
                  value={noteTitle}
                  disabled={working || !!savedPath}
                  onChange={(e) => setNoteTitle(e.target.value)}
                />
              </label>
              <details>
                <summary>
                  {t("预览笔记与引用", "Preview note and citations")}
                </summary>
                <pre>{office.markdown}</pre>
              </details>
              <small>
                {t(
                  "勾选的行动项会追加到这篇笔记。同一回答在同一空间重复保存会沿用原笔记。",
                  "Selected tasks will be added to this note. Saving this answer again in the same space reuses the original note.",
                )}
              </small>
            </>
          )}
        </div>
      )}
      <label>
        {message.source.candidateId
          ? t("AI 建议 · 选择原话", "Assistant suggestion · select a passage")
          : t("你说 · 选择原话", "Your message · select a passage")}
        <textarea ref={sourceText} value={message.text} rows={4} readOnly />
      </label>
      {message.question && (
        <label>
          <span>
            <input
              type="checkbox"
              checked={includeQuestion}
              disabled={working}
              onChange={(e) => setIncludeQuestion(e.target.checked)}
            />{" "}
            {t("提取时包含本轮提问", "Include my question in extraction")}
          </span>
          {includeQuestion && <q>{message.question}</q>}
        </label>
      )}
      <div className="chat-task-actions">
        <button disabled={working || rows.length >= 8} onClick={addSelection}>
          {t("添加所选原话", "Add selection")}
        </button>
        <button
          disabled={
            working ||
            rows.length >= 8 ||
            Array.from(message.text).length +
              (includeQuestion
                ? Array.from(message.question ?? "").length
                : 0) >
              8000
          }
          onClick={() => void extract()}
        >
          {t("用问答模型提取", "Extract with chat model")}
        </button>
        {extracting && (
          <button onClick={() => void stopExtraction()}>
            {t("停止提取", "Stop extraction")}
          </button>
        )}
      </div>
      <small>
        {t(
          "提取仅发送上面选定的消息。勾选并保存后才会创建任务。",
          "Extraction sends only the selected messages above. Review and select tasks before saving.",
        )}
      </small>
      {rows.map((r, i) => (
        <fieldset
          key={Number(!!r.fromQuestion) + ":" + r.startChar + ":" + r.quote}
        >
          <small>
            {r.fromQuestion || !message.source.candidateId
              ? t("你说", "You wrote")
              : t("AI 建议", "Assistant suggestion")}
          </small>
          <label>
            <input
              type="checkbox"
              checked={selected.includes(r)}
              disabled={
                working || (!!checks[i] && checks[i]?.status !== "ready")
              }
              onChange={(e) => update(i, { selected: e.target.checked })}
            />
            {r.quote}
          </label>
          {checks[i] && (
            <div className="chat-task-evidence" data-status={checks[i]?.status}>
              {checks[i]?.context && <small>{checks[i]?.context}</small>}
              {checks[i]?.evidence && checks[i]?.evidence !== r.quote && (
                <small>{checks[i]?.evidence}</small>
              )}
              {checks[i]?.status !== "ready" && (
                <small role="status">
                  {checks[i]?.reason}{" "}
                  {t(
                    "可核对原句并修改标题，或单独手动创建。",
                    "Check the original, adjust the title or create a separate task.",
                  )}
                </small>
              )}
            </div>
          )}
          <label>
            {t("任务标题", "Task title")}
            <input
              value={r.title}
              maxLength={240}
              disabled={working}
              onChange={(e) => update(i, { title: e.target.value })}
            />
          </label>
          <label>
            {t("截止日", "Due date")}
            <DateField
              value={r.due}
              disabled={working}
              onChange={(due) => update(i, { due })}
            />
          </label>
          <button
            disabled={working}
            onClick={() => setRows((old) => old.filter((_, j) => j !== i))}
          >
            {t("移除", "Remove")}
          </button>
        </fieldset>
      ))}
      {globalDestination ? (
        <label>
          {t("保存到", "Save to")}
          <select
            disabled={working}
            value={documentId || (project ? "new:" + project : "")}
            onChange={(e) => {
              const id = e.target.value;
              const doc = library.documents.find((d) => d.id === id);
              setProject(
                doc?.projectId ?? (id.startsWith("new:") ? id.slice(4) : ""),
              );
              setDocumentId(doc?.id ?? (id.startsWith("new:") ? id : ""));
            }}
          >
            <option value="">{t("个人任务", "Personal tasks")}</option>
            {projects.map((p) => {
              const notes = library.documents.filter(
                (d) =>
                  d.projectId === p.id &&
                  d.status === "ready" &&
                  isTaskNote(d.path),
              );
              return (
                <optgroup key={p.id} label={p.title}>
                  {notes.map((d) => (
                    <option value={d.id} key={d.id}>
                      {p.title} / {d.title}
                    </option>
                  ))}
                  <option value={"new:" + p.id}>
                    {p.title} /{" "}
                    {notes.length
                      ? t("空间任务清单", "Space task list")
                      : t(
                          "任务清单（确认保存时创建）",
                          "Task list (created on save)",
                        )}
                  </option>
                </optgroup>
              );
            })}
          </select>
        </label>
      ) : (
        <>
          <label>
            {t("目标空间", "Destination space")}
            <select
              disabled={working || !!savedPath || !message.source.general}
              value={project}
              onChange={(e) => {
                setProject(e.target.value);
                setDocumentId("");
              }}
            >
              <option value="">{t("选择空间", "Choose a space")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          {!saveAnswer && (
            <label>
              {t("目标 Markdown 文档", "Destination Markdown note")}
              <select
                disabled={working || !activeProject || !docs.length}
                value={documentId}
                onChange={(e) => setDocumentId(e.target.value)}
              >
                {!!docs.length && (
                  <option value="">{t("选择文档", "Choose a note")}</option>
                )}
                <option value={docs.length ? "new:" + project : ""}>
                  {docs.length
                    ? t("空间任务清单", "Space task list")
                    : t(
                        "任务清单（确认保存时创建）",
                        "Task list (created on save)",
                      )}
                </option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {savedPath && (
        <p role="status">
          {t("回答笔记已保存", "Answer note saved")} ·{" "}
          {savedPath.split("/").at(-1)}{" "}
          {error && onOpenResult && (
            <button
              disabled={working}
              onClick={() =>
                void onOpenResult(project, savedPath).catch((e) =>
                  setError(String(e)),
                )
              }
            >
              {t("打开已保存笔记", "Open saved note")}
            </button>
          )}
        </p>
      )}
      {!saveAnswer && target && !ready && (
        <p role="alert">
          {t(
            "该文档有待恢复的编辑或已移除，请先打开核对。",
            "Open this note first to resolve pending edits or a missing file.",
          )}
        </p>
      )}
      {selected.some((row) => existing.has(row)) && (
        <div className="chat-task-duplicates" role="status">
          <strong>
            {t(
              "同一原句已有任务，未重复添加",
              "This passage already has a task. Nothing was added.",
            )}
          </strong>
          {selected.map((row, index) => {
            const prior = existing.get(row);
            if (!prior) return null;
            const changed =
              row.title.trim() !== prior.title || row.due !== (prior.due ?? "");
            return (
              <div key={index}>
                <div>
                  {t("已有", "Existing")} · {prior.title}
                  {prior.due && " · " + prior.due}
                  {prior.done && " · " + t("已完成", "Completed")}
                </div>
                {changed && (
                  <div>
                    {t("本次建议", "Proposed")} · {row.title}
                    {row.due && " · " + row.due}
                  </div>
                )}
              </div>
            );
          })}
          <small>
            {t(
              "如需修改，请打开原任务。其余选择已保留。",
              "Edit the original task to update it. Your other selections are preserved.",
            )}
          </small>
          <button
            type="button"
            disabled={working}
            onClick={() => {
              setRows((old) =>
                old.map((row) =>
                  existing.has(row) ? { ...row, selected: false } : row,
                ),
              );
              setExisting(new Map());
            }}
          >
            {t(
              "保留原任务，取消勾选重复项",
              "Keep originals and deselect duplicates",
            )}
          </button>
        </div>
      )}
      {error && (
        <div role="alert">
          {error}{" "}
          {!saveAnswer && documentId && (
            <button disabled={working} onClick={() => reload((v) => v + 1)}>
              {t("重读目标文档", "Reload destination")}
            </button>
          )}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="chat-task-actions">
        <button disabled={working} onClick={onClose}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="primary"
          disabled={
            !ready ||
            working ||
            (!saveAnswer && selected.length === 0) ||
            (saveAnswer && (!activeProject || !noteTitle.trim())) ||
            selected.some((r) => !r.title.trim() || existing.has(r))
          }
          onClick={(e) => {
            const invalid = e.currentTarget
              .closest(".chat-task-dialog")
              ?.querySelector<HTMLInputElement>(".date-field input:invalid");
            if (invalid) invalid.reportValidity();
            else void save();
          }}
        >
          {office
            ? t("应用所选", "Apply selected")
            : personal
              ? t("保存为个人任务", "Save personal tasks")
              : t("保存到文档", "Save to note")}{" "}
          · {selected.length + Number(saveAnswer)}
        </button>
      </div>
    </ModalDialog>
  );
}
