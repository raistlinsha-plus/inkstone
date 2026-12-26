import { plainLabel as plainTitle } from "../content/noteSnapshot";
import { useEffect, useMemo, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUp,
  ArrowDown,
  X,
  FilePlus2,
  FilePenLine,
  ListChecks,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import type { LibraryDocument } from "../library";
import type { FileData } from "../types";
import { translate as t } from "../i18n";
import { headingOutline } from "../content/blocks";
import { isTaskNote } from "../library/mediaTypes";
import type { Board } from "./board";
import { appendOutline, outlineRows, outlineMarkdown } from "./outline";
import "./outline.css";

export type BoardActions = {
  path: string;
  create: (name: string, content: string) => Promise<void>;
  append: (
    doc: LibraryDocument,
    hash: string,
    content: string,
  ) => Promise<void>;
  task: (id: string, title: string) => Promise<void>;
  complete: (notice: string) => void;
};
export function BoardOutline({
  board,
  docs,
  actions,
  close,
}: {
  board: Board;
  docs: LibraryDocument[];
  actions: BoardActions;
  close: () => void;
}) {
  const [rows, setRows] = useState(() =>
    outlineRows(board.cards).map((row) => ({
      ...row,
      checked: true,
      taskId: crypto.randomUUID(),
    })),
  );
  const [mode, setMode] = useState<"new" | "append" | "tasks">("new");
  const [name, setName] = useState(board.title + t(" · 整理", " · Notes"));
  const [id, setId] = useState("");
  const [section, setSection] = useState(0);
  const [target, setTarget] = useState<FileData>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting=useRef(false);
  const [done, setDone] = useState(new Set<string>());
  const notes = docs.filter((d) => isTaskNote(d.path));
  const doc = notes.find((d) => d.id === id);
  const sections = useMemo(
    () => (target ? headingOutline(target.content) : []),
    [target],
  );
  const isTasks = mode === "tasks";
  const checked = rows.filter(
    (row) => row.checked && (!isTasks || !done.has(row.id)),
  );
  useEffect(() => {
    setError("");
    setTarget(undefined);
    setSection(0);
    if (!doc || mode !== "append") return;
    let live = true;
    void invoke<FileData>("read_file", { path: doc.path })
      .then((file) => {
        if (!live) return;
        if (file.missing || file.draft)
          throw Error(
            t(
              "请先恢复或保存目标笔记。",
              "Recover or save the target note first.",
            ),
          );
        setTarget(file);
      })
      .catch((err) => {
        if (live) setError(String(err));
      });
    return () => {
      live = false;
    };
  }, [doc?.path, id, mode]);
  function shift(index: number, dir: number) {
    const list = [...rows];
    const [item] = list.splice(index, 1);
    list.splice(index + dir, 0, item);
    setRows(list);
  }
  async function submit() {
    if (busy || submitting.current || !checked.length) return;
    submitting.current=true;
    setBusy(true);
    setError("");
    try {
      if (mode === "new") {
        const title = name.trim().replace(/\.md$/i, "");
        if (!title || /[\\/\n\r]/.test(title) || !isTaskNote(title + ".md"))
          throw Error(t("请检查笔记标题。", "Check the note title."));
        const body = outlineMarkdown(
          checked,
          actions.path,
          "documents/new/note.md",
          1,
        );
        await actions.create(
          title + ".md",
          "# " + plainTitle(title) + "\n\n" + body + "\n",
        );
      } else if (mode === "append") {
        if (!doc || !target)
          throw Error(t("请先选择笔记。", "Choose a target note."));
        const depth = sections.find((s) => s.line === section)?.depth ?? 1;
        const body = outlineMarkdown(checked, actions.path, doc.path, depth);
        await actions.append(
          doc,
          target.hash,
          appendOutline(target.content, section, body),
        );
        actions.complete(t("已写入 ", "Added to ") + doc.title);
      } else {
        for (const item of checked) {
          await actions.task(
            item.taskId,
            item.label.replace(/\s+/g, " ").trim(),
          );
          setDone((old) => new Set(old).add(item.id));
        }
        actions.complete(t("已添加个人任务", "Personal tasks added"));
      }
      close();
    } catch (error) {
      setError(String(error));
      setBusy(false);
    } finally {submitting.current=false}
  }
  const title = t("整理白板", "Organize board");
  const all = rows.every((row) => row.checked);
  return (
    <ModalDialog
      className="wb-dialog wb-outline"
      label={title}
      busy={busy}
      onClose={close}
    >
      <header>
        <h2>{title}</h2>
        <button
          className="icon-button"
          aria-label={t("关闭", "Close")}
          disabled={busy}
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      <div className="wo-modes">
        {(
          [
            ["new", FilePlus2, t("新建笔记", "New note")],
            ["append", FilePenLine, t("追加到笔记", "Append")],
            ["tasks", ListChecks, t("个人任务", "Tasks")],
          ] as const
        ).map(([key, Icon, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={mode === key}
            disabled={busy}
            onClick={() => setMode(key)}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>
      {mode === "new" ? (
        <label>
          {t("笔记标题", "Note title")}
          <input
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      ) : mode === "append" ? (
        <div className="wo-target">
          <select
            value={id}
            disabled={busy}
            onChange={(e) => {
              setTarget(undefined);
              setId(e.target.value);
            }}
            aria-label={t("目标笔记", "Target note")}
          >
            <option value="">{t("选择笔记", "Choose note")}</option>
            {notes.map((note) => (
              <option value={note.id} key={note.id}>
                {note.title}
              </option>
            ))}
          </select>
          <select
            value={section}
            disabled={busy || !target}
            onChange={(e) => setSection(Number(e.target.value))}
            aria-label={t("选择章节", "Choose section")}
          >
            <option value={0}>{t("文末", "End of note")}</option>
            {sections.map((s) => (
              <option key={s.line} value={s.line}>
                {"　".repeat(s.depth - 1) + s.label} · L{s.line}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="wo-caption">
        <label>
          <input
            type="checkbox"
            checked={all}
            disabled={busy}
            onChange={() =>
              setRows(rows.map((row) => ({ ...row, checked: !all })))
            }
          />
          {t("全选", "All")} · {checked.length}/{rows.length}
        </label>
        <span>
          {isTasks
            ? t("每张卡片生成一条独立任务", "One personal task per card")
            : t("调整顺序，保留原卡链接", "Arrange cards with source links")}
        </span>
      </div>
      <ol>
        {rows.map((row, i) => {
          const saved = isTasks && done.has(row.id);
          return (
            <li key={row.id} data-group={row.group}>
              <label>
                <input
                  type="checkbox"
                  disabled={busy || saved}
                  checked={saved || row.checked}
                  onChange={() =>
                    setRows(
                      rows.map((r) =>
                        r === row ? { ...r, checked: !r.checked } : r,
                      ),
                    )
                  }
                />
                <span>{row.label}</span>
              </label>
              {saved ? (
                <small>{t("已添加", "Added")}</small>
              ) : (
                <>
                  <button
                    className="icon-button"
                    aria-label={t("上移", "Move up") + " " + (i + 1)}
                    disabled={busy || i === 0}
                    onClick={() => shift(i, -1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label={t("下移", "Move down") + " " + (i + 1)}
                    disabled={busy || i === rows.length - 1}
                    onClick={() => shift(i, 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {isTasks && done.size>0 && <p role="status">{t("已创建","Created")} {done.size} · {t("重试只创建剩余勾选项","Retry adds only remaining checked cards")} {checked.length}</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button className="button" disabled={busy} onClick={close}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="button primary"
          disabled={busy || !checked.length || (mode === "append" && !target)}
          onClick={() => void submit()}
        >
          {mode === "new"
            ? t("创建并打开", "Create and open")
            : mode === "append"
              ? t("确认追加", "Append to note")
              : t("添加任务", "Add tasks")}
        </button>
      </footer>
    </ModalDialog>
  );
}
