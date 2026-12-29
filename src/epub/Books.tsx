import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { BookOpen, ChevronLeft, FileUp, NotebookPen, X } from "lucide-react";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import { invoke } from "../platform/ipc";
import ModalDialog from "../ModalDialog";
import type { LibraryProject } from "../library";
import type { Settings } from "../types";
import { translate as t } from "../i18n";
import {
  chapters,
  exportNotes,
  manifest,
  restore,
  type Book,
  type Block,
  type Notes,
  type Summary,
} from "./book";
import Reader from "./Reader";
import "./books.css";

export type OpenBook = {
  id?: string;
  path?: string;
  mark?: string;
  pick?: boolean;
};
export type Loaded = {
  book: Book;
  notes: Notes;
  revision: number;
  imported: boolean;
  blocks: Block[];
  load: ReturnType<typeof chapters>;
  mark?: string;
};
export type Props = {
  start: OpenBook;
  projects: LibraryProject[];
  projectId?: string;
  settings: Settings | null;
  refresh: () => Promise<unknown>;
  close: () => void;
  quit: MutableRefObject<null | (() => Promise<boolean>)>;
};
const error = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function Books({
  start,
  projects,
  projectId,
  settings,
  refresh,
  close,
  quit,
}: Props) {
  const [rows, setRows] = useState<Summary[]>([]),
    [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [reading, setReading] = useState<Loaded>(),
    [saved, setSaved] = useState<{ row: Summary; notes: Notes }>();
  const [status, setStatus] = useState("all");
  const begun = useRef(false),
    guard = useRef<null | (() => Promise<boolean>)>(null),
    lock = useRef(false);
  function warn(e: unknown) {
    setMessage(error(e));
  }
  async function loadShelf() {
    setRows(await invoke("epub_shelf"));
  }
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      warn(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function view(request: OpenBook) {
    await run(async () => {
      const selected = request.pick
        ? await open({
            multiple: false,
            directory: false,
            title: t("打开电子书", "Open book"),
            filters: [{ name: "EPUB", extensions: ["epub"] }],
          })
        : request.path;
      if (!selected && !request.id) return;
      const o = await invoke("epub_open", {
        id: request.id,
        path: selected || undefined,
      });
      const book = await manifest(o),
        notes = restore(o.notes);
      const marker = notes.marks.find((m) => m.id === request.mark);
      const c = marker
        ? book.entries.findIndex((x) => x.name === marker.name)
        : notes.chapter;
      const index = c >= 0 && c < book.entries.length ? c : 0;
      const load = chapters(book),
        blocks = await load(index);
      setReading({
        book,
        revision: o.revision,
        imported: o.imported,
        notes: { ...notes, chapter: index, para: marker?.para ?? notes.para },
        blocks,
        load,
        mark: request.mark,
      });
      setSaved(undefined);
    });
  }
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    void loadShelf().catch(warn);
    if (start.id || start.path || start.pick) void view(start);
  }, []);
  useEffect(() => {
    quit.current = async () =>
      !lock.current && (!guard.current || (await guard.current()));
    return () => {
      quit.current = null;
    };
  }, [quit]);
  async function exit(back: boolean) {
    if (lock.current || (guard.current && !(await guard.current()))) return;
    if (!back) {
      close();
      return;
    }
    setReading(undefined);
    setSaved(undefined);
    setMessage("");
    void loadShelf().catch(warn);
  }
  function forget(row: Summary) {
    void run(async () => {
      if (
        !(await confirm(
          row.imported
            ? t(
                "将删除书架中的 EPUB 副本。外部原书不会删除。摘录和笔记仍保留，可重新打开相同版本找回。",
                "Remove the imported copy? The original stays on disk. Reopening the same edition restores notes.",
              )
            : t(
                "移出最近阅读？保留原书和笔记。重新打开相同版本可找回。",
                "Remove from recent books? The original and notes remain available when you reopen this edition.",
              ),
          {
            title: row.title,
            kind: "warning",
            okLabel: t("移出书架", "Remove"),
            cancelLabel: t("取消", "Cancel"),
          },
        ))
      )
        return;
      await invoke("epub_forget", { id: row.id });
      await loadShelf();
    });
  }
  const visible = rows.filter(
    (r) =>
      (r.title + " " + r.author)
        .toLowerCase()
        .includes(filter.trim().toLowerCase()) &&
      (status === "all" || (r.progress === 100) === (status === "read")),
  );
  return (
    <ModalDialog
      label={t("电子书", "Books")}
      className="epub-window"
      onClose={() => void exit(false)}
      onEscape={() => void exit(!!(reading || saved))}
      dismissOnBackdrop={false}
      busy={busy}
    >
      {reading ? (
        <Reader
          key={reading.book.id}
          start={reading}
          guard={guard}
          refresh={refresh}
          settings={settings}
          projects={projects}
          projectId={projectId}
          onClose={() => void exit(false)}
          back={() => void exit(true)}
        />
      ) : (
        <>
          <div className="ep-toolbar">
            <BookOpen size={19} />
            <strong>{t("电子书", "Books")}</strong>
            <span className="ep-spacer" />
            <button
              className="ep-primary"
              disabled={busy}
              onClick={() => void view({ pick: true })}
            >
              <FileUp size={16} />
              {t("打开 EPUB", "Open EPUB")}
            </button>
            <button
              onClick={() => void exit(false)}
              aria-label={t("关闭书架", "Close books")}
              disabled={busy}
            >
              <X />
            </button>
          </div>
          {message && (
            <div role="alert" className="ep-alert">
              {message}
            </div>
          )}
          <div className="ep-shelf">
            {busy && <p role="status">{t("正在读取…", "Opening…")}</p>}
            {saved ? (
              <>
                <button onClick={() => void exit(true)}>
                  <ChevronLeft />
                  {t("书架", "Library")}
                </button>
                <h2>{saved.row.title}</h2>
                <div className="ep-row">
                  <small>
                    {t(
                      "本机摘录 · 原书不在也可以查看",
                      "Local notes · available even without the book",
                    )}
                  </small>
                  <button
                    className="ep-outline"
                    onClick={() =>
                      void exportNotes(
                        saved.row.title,
                        saved.row.id,
                        saved.notes,
                      ).catch(warn)
                    }
                  >
                    {t("导出 Markdown", "Export Markdown")}
                  </button>
                </div>
                {saved.notes.writing && <pre>{saved.notes.writing}</pre>}
                {!saved.notes.marks.length && !saved.notes.writing && (
                  <p>{t("还没有摘录", "No highlights yet")}</p>
                )}
                {saved.notes.marks.map((m) => (
                  <div className="ep-item" key={m.id}>
                    <small>{m.chapterTitle}</small>
                    <blockquote>{m.text}</blockquote>
                    <p>{m.thought}</p>
                  </div>
                ))}
              </>
            ) : !rows.length ? (
              <div className="ep-empty">
                <BookOpen size={38} />
                <h2>{t("打开一本书", "Open a book")}</h2>
                <p>
                  {t(
                    "选择本机的 EPUB，边读边记。支持可重排的 EPUB 2 和 3。",
                    "Read and annotate local reflowable EPUB 2 and 3 books.",
                  )}
                </p>
                <small>
                  {t(
                    "打开时仅保留本机阅读记录。选择「导入副本」后原书副本随资料库备份。",
                    "Reading history stays on this Mac. Import a copy to include the EPUB in library backups.",
                  )}
                </small>
              </div>
            ) : (
              <>
                <div className="ep-row">
                  <h2>{t("我的书架", "My books")}</h2>
                  <input
                    aria-label={t("搜索书架", "Search library")}
                    value={filter}
                    type="search"
                    placeholder={t("书名或作者", "Title or author")}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                  <select
                    aria-label={t("阅读状态", "Reading status")}
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="all">{t("全部", "All")}</option>
                    <option value="reading">{t("在读", "Reading")}</option>
                    <option value="read">{t("已读", "Finished")}</option>
                  </select>
                </div>
                <small>
                  {t(
                    "打开记录仅保留原书位置。导入副本后，电子书可随资料库备份。",
                    "Recent books reference their original files. Import a copy to include the book in backups.",
                  )}
                </small>
                {visible.length === 0 && (
                  <p>{t("没有匹配的书籍", "No matching books")}</p>
                )}
                {visible.map((row) => (
                  <div key={row.id} className="ep-list-row">
                    <button
                      disabled={busy}
                      className="ep-list-main"
                      onClick={() => void view({ id: row.id })}
                    >
                      <span className="ep-spine">
                        <BookOpen />
                      </span>
                      <span className="ep-spacer">
                        <strong>{row.title}</strong>
                        <small>
                          {[
                            row.author,
                            row.imported
                              ? t("已导入", "Imported")
                              : t("本机文件", "Local file"),
                            row.chapterTitle,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                      <span>{row.progress}%</span>
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () =>
                          setSaved({
                            row,
                            notes: restore(
                              await invoke("epub_notes", { id: row.id }),
                            ),
                          }),
                        )
                      }
                    >
                      <NotebookPen />
                      {t("读书笔记", "Notes")}
                    </button>
                    <button disabled={busy} onClick={() => forget(row)}>
                      {t("移出", "Remove")}
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </>
      )}
    </ModalDialog>
  );
}
