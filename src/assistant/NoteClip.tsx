import { chatOrigin } from "../tasks/TaskChat";
import { taskLine } from "../content/tasks";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, BookMarked, Check, X } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t, systemMessage } from "../i18n";
import { isTaskNote } from "../library/mediaTypes";
import { NoteImageContext } from "./InsertSavedImage";
import "./note-clip.css";

export type ClipOrigin = {
  conversation: string;
  turn: string;
  candidate: string;
  general: boolean;
};
export type Clip = ClipOrigin & {
  project?: string;
  text: string;
  selected: boolean;
};
type Receipt = {
  before: string;
  after: string;
  hash: string;
  warning?: string | null;
};
const key = (id: string) => "inkstone:clip:1:" + id;
export function clipText(value: string, id: string) {
  // Save a quoted passage without headings, task directives or the original conversation IDs.
  const body = value
    .trim()
    .replace(/\r\n?/g, "\n")
    .replace(/<!--/g, "&lt;!--")
    .split("\n")
    .map((line) => "> " + line)
    .join("\n");
  return body + "\n\n<!-- inkstone-clip:v1 " + id + " -->";
}
export default function NoteClip({
  clip,
  close,
  created,
  open,
}: {
  clip: Clip;
  close: () => void;
  created: (project: string) => Promise<void>;
  open: (id: string) => void;
}) {
  const host = useContext(NoteImageContext)!;
  const spaces = host.library.projects.filter(
    (p) => !p.archived && (!clip.project || p.id === clip.project),
  );
  const [project, setProject] = useState(clip.project ?? spaces[0]?.id ?? "");
  const [create, setCreate] = useState(false),
    [title, setTitle] = useState(""),
    [search, setSearch] = useState("");
  const [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState("");
  const [targetHash, setTargetHash] = useState(""),
    [last, setLast] = useState("");
  const [asTask, setAsTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState(() =>
    clip.text.trim().split(/\r?\n/)[0].slice(0, 180),
  );
  const [taskDone, setTaskDone] = useState(false);
  const writing = useRef(false);
  async function toTask() {
    if (writing.current || taskDone) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const { conversation, turn, candidate, general } = clip;
      const content = taskLine({ id, title: taskTitle.trim() }) + "\n\n" + chatOrigin;
      await invoke("personal_task_save", { id, expectedHash: "", content });
      setTaskDone(true);
      try {
        localStorage.setItem(
          "inkstone:task-chat:" + id,
          JSON.stringify({
            conversation,
            turn,
            candidate,
            general,
            project: clip.project,
          }),
        );
      } catch {
        setError(
          t(
            "已保存任务，对话入口暂不可用。",
            "Saved without a conversation shortcut.",
          ),
        );
      }
    } catch (e) {
      setError(systemMessage(String(e)));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  const [id] = useState(() => crypto.randomUUID());
  const [value, setValue] = useState(clip.text);
  const preview = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!targetHash || !preview.current) return;
    const tail = preview.current.querySelector("p");
    if (tail) tail.scrollTop = tail.scrollHeight;
    const dialog = preview.current.closest<HTMLElement>(".note-clip");
    if (dialog) dialog.scrollTop = dialog.scrollHeight;
  }, [targetHash]);
  const choices = host.library.documents.filter(
    (n) =>
      n.projectId === project &&
      n.status === "ready" &&
      isTaskNote(n.path) &&
      n.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const target = choices.find((n) => n.id === note);
  const canAppend = host.library.documents.some(
    (n) =>
      n.projectId === project && n.status === "ready" && isTaskNote(n.path),
  );
  const fresh = create || !canAppend;
  const reset = () => {
    setNote("");
    setError("");
    setTargetHash("");
    setLast("");
  };
  const markdown = clipText(value, id);
  async function save() {
    if (busy || saved || !project || !value.trim()) return;
    setBusy(true);
    setError("");
    try {
      let doc: string;
      let warning = "";
      if (fresh) {
        const name = title.trim().replace(/\.md$/i, "");
        if (!name || /[\\/\r\n]/.test(name) || !isTaskNote(name + ".md"))
          throw Error(t("请填写普通笔记的名称。", "Enter a note name."));
        const row = await invoke<{ id: string }>("library_create_document", {
          projectId: project,
          title: name + ".md",
          content: "# " + name + "\n\n" + markdown + "\n",
        });
        doc = row.id;
        try {
          await created(project);
        } catch {
          warning = t(
            "摘录已保存，文档列表刷新失败。",
            "Saved. The document list could not be refreshed.",
          );
        }
      } else {
        if (!target) return;
        host.check(target);
        const data = { projectId: project, documentId: target.id };
        if (!targetHash) {
          const result = await invoke<{
            hash: string;
            content: string;
            missing: boolean;
            draft: unknown;
          }>("task_document", data);
          if (result.missing || result.draft)
            throw Error(t("请先保存目标笔记。", "Save this note first."));
          setTargetHash(result.hash);
          setLast(result.content.trimEnd().slice(-120));
          return;
        }
        const receipt = await invoke<Receipt>("clip_append", {
          ...data,
          expected: targetHash,
          markdown,
        });
        doc = target.id;
        host.saved(
          target,
          { noteHash: targetHash },
          { ...receipt, warning: receipt.warning ?? null },
        );
        warning = receipt.warning || "";
      }
      setSaved(doc);
      const { conversation, turn, candidate, general } = clip;
      try {
        localStorage.setItem(
          key(id),
          JSON.stringify({ conversation, turn, candidate, general, doc }),
        );
      } catch {
        warning = t(
          "摘录已写入，未能保存本机会话入口。",
          "Saved without a conversation shortcut.",
        );
      }
      setError(warning);
    } catch (e) {
      setTargetHash("");
      setError(systemMessage(String(e)));
    } finally {
      setBusy(false);
    }
  }
  const label = clip.selected
    ? t("保存选段", "Save selection")
    : t("摘录到笔记", "Clip to note");
  return (
    <ModalDialog
      label={label}
      className="note-clip"
      busy={busy}
      onClose={close}
      dismissOnBackdrop={false}
    >
      <header className="modal-heading">
        <h2>{label}</h2>
        <button
          className="icon-button"
          onClick={close}
          disabled={busy}
          aria-label={t("关闭", "Close")}
        >
          <X size={17} />
        </button>
      </header>
      {!saved && !taskDone && (
        <div className="quick-search-filters">
          <div>
            <button
              disabled={busy}
              aria-pressed={!asTask}
              onClick={() => setAsTask(false)}
            >
              {t("笔记", "Note")}
            </button>
            <button
              disabled={busy}
              aria-pressed={asTask}
              onClick={() => setAsTask(true)}
            >
              {t("记为个人任务", "Personal task")}
            </button>
          </div>
        </div>
      )}
      {asTask ? (
        taskDone ? (
          <p role="status">
            {t("已保存到个人任务", "Saved to personal tasks")}
          </p>
        ) : (
          <label>
            {t("任务标题", "Task title")}
            <input
              autoFocus
              value={taskTitle}
              disabled={busy}
              onChange={(e) => setTaskTitle(e.target.value)}
              maxLength={1500}
            />
            <small>
              {t(
                "只保存标题与本机对话入口，任务可独立改期。",
                "Only the title and a local link are saved.",
              )}
            </small>
          </label>
        )
      ) : saved ? (
        <p role="status" className="clip-saved">
          <Check size={16} />
          {t(
            "已保存到笔记，可从笔记底部返回这轮对话。",
            "Saved. Return to this turn from the note footer.",
          )}
        </p>
      ) : (
        <>
          <label>
            {t("摘录内容", "Excerpt")}
            <textarea
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={busy}
              rows={5}
            />
          </label>
          <fieldset disabled={busy}>
            <label>
              {t("空间", "Space")}
              <select
                value={project}
                onChange={(e) => {
                  setProject(e.target.value);
                  setSearch("");
                  reset();
                }}
              >
                {spaces.map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("保存方式", "Destination")}
              <select
                value={fresh ? "new" : "append"}
                onChange={(e) => {
                  setCreate(e.target.value === "new");
                  reset();
                }}
              >
                <option disabled={!canAppend} value="append">
                  {t("追加到已有笔记", "Append to note")}
                </option>
                <option value="new">{t("新建笔记", "New note")}</option>
              </select>
            </label>
          </fieldset>
          {!canAppend && (
            <small>
              {t(
                "这个空间暂时没有可追加的笔记，可直接新建。",
                "This space has no editable notes yet. Create one below.",
              )}
            </small>
          )}
          {fresh ? (
            <label>
              {t("笔记名称", "Note name")}
              <input
                disabled={busy}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          ) : (
            <>
              <label>
                {t("选择笔记", "Choose note")}
                <input
                  type="search"
                  placeholder={t("按标题查找", "Filter by title")}
                  disabled={busy}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    reset();
                  }}
                />
              </label>
              <select
                aria-label={t("目标笔记", "Target note")}
                disabled={busy}
                value={note}
                onChange={(e) => {
                  reset();
                  setNote(e.target.value);
                }}
              >
                <option value="">{t("请选择", "Select…")}</option>
                {choices.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>
              {targetHash && (
                <div ref={preview} className="clip-tail">
                  {last && <p>…{last}</p>}
                  <strong>
                    {t("将在此处追加摘录", "Excerpt will be appended here")}
                  </strong>
                </div>
              )}
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="button" disabled={busy} onClick={close}>
          {saved || taskDone ? t("完成", "Done") : t("取消", "Cancel")}
        </button>
        {asTask ? (
          !taskDone && (
            <button
              type="button"
              className="button primary"
              disabled={busy || !taskTitle.trim()}
              onClick={() => void toTask()}
            >
              {t("保存任务", "Save task")}
            </button>
          )
        ) : (
          <button
            className="button primary"
            disabled={
              busy ||
              !project ||
              !value.trim() ||
              (!saved && (fresh ? !title.trim() : !target))
            }
            onClick={() => (saved ? open(saved) : void save())}
          >
            <BookMarked size={15} />
            {saved
              ? t("打开笔记", "Open note")
              : fresh
                ? t("新建并保存", "Create note")
                : targetHash
                  ? t("确认追加", "Append")
                  : t("预览位置", "Preview location")}
          </button>
        )}
      </div>
    </ModalDialog>
  );
}

export function ClipLinks({
  content,
  doc,
  go,
}: {
  content: string;
  doc: string;
  go: (origin: ClipOrigin) => void;
}) {
  const links = useMemo(() => {
    const found: ClipOrigin[] = [];
    for (const m of content.matchAll(
      /^<!-- inkstone-clip:v1 ([a-f0-9-]{36}) -->\s*$/gm,
    )) {
      try {
        const item = JSON.parse(localStorage.getItem(key(m[1])) || "null");
        if (
          doc &&
          item?.doc === doc &&
          typeof item.general === "boolean" &&
          [item.conversation, item.turn, item.candidate].every(
            (x) => typeof x === "string" && !!x,
          )
        )
          found.push(item);
      } catch {
        /* A portable copy keeps its quote without the local link. */
      }
    }
    return found;
  }, [content, doc]);
  if (links.length > 1)
    return (
      <select
        className="clip-jump"
        aria-label={t("选择摘录对话", "Choose clipped chat")}
        value=""
        onChange={(event) => {
          const index = Number(event.target.value);
          if (event.target.value && links[index]) go(links[index]);
        }}
      >
        <option value="" disabled>
          {t("回到摘录对话", "Resume clipped chat")} · {links.length}
        </option>
        {links.map((entry, i) => (
          <option key={i} value={String(i)}>
            {t("摘录", "Excerpt")} {i + 1} ·{" "}
            {entry.general ? t("普通问答", "Chat") : t("文档问答", "Notes")}
          </option>
        ))}
      </select>
    );
  return links.length ? (
    <button
      className="writing-return"
      onClick={() => go(links[links.length - 1])}
    >
      <ArrowLeft size={14} />
      {t("回到摘录对话", "Resume clipped chat")}
    </button>
  ) : null;
}
