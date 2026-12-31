import { useEffect, useState } from "react";
import {
  BookOpen,
  BookMarked,
  CheckCheck,
  EyeOff,
  Plus,
  Search,
  ArrowRight,
  NotebookPen,
  Undo2,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { useLocale } from "../i18n";
import { invoke } from "../platform/ipc";
import { booksChanged } from "./useBookFiles";
import type { Summary } from "./book";
import type { OpenBook } from "./Books";
import "./shelf.css";

export default function Shelf({
  open,
  collapsed,
}: {
  open: (r: OpenBook) => void;
  collapsed: boolean;
}) {
  const { t } = useLocale();
  const [filter, setFilter] = useState("");
  const [status, choose] = useState("all");
  const [loaded, setLoaded] = useState<Summary[]>();
  const [warning, warn] = useState("");
  const [busy, lock] = useState(false);
  useEffect(() => {
    let version = 0;
    function read() {
      const request = ++version;
      void invoke("epub_files")
        .then((files) => {
          if (request === version) {
            setLoaded(files);
            warn("");
          }
        })
        .catch((e) => {
          if (request === version) warn(String(e));
        });
    }
    read();
    window.addEventListener(booksChanged, read);
    return () => {
      ++version;
      window.removeEventListener(booksChanged, read);
    };
  }, []);
  const filters = [
    ["all", t("全部书籍", "All books"), BookOpen],
    ["reading", t("在读", "Reading"), BookMarked],
    ["done", t("已读", "Finished"), CheckCheck],
    ["hidden", t("已移出", "Off shelf"), EyeOff],
  ] as const;
  const hidden = status === "hidden";
  const rows =
    loaded?.filter(
      (r) =>
        !!r.offShelf === hidden &&
        (status === "all" ||
          hidden ||
          (r.progress === 100) === (status === "done")) &&
        (r.title + " " + r.author)
          .toLowerCase()
          .includes(filter.trim().toLowerCase()),
    ) ?? [];
  const recent =
    status === "all" && !filter.trim()
      ? rows.find((r) => r.progress < 100)
      : undefined;
  const add = () => open({ pick: true });
  async function change(r: Summary, forget = false) {
    if (busy) return;
    lock(true);
    try {
      if (forget) {
        if (
          !hidden ||
          !(await confirm(
            r.imported
              ? t(
                  "将删除资料库中的 EPUB 副本。外部原件及笔记保留，重新打开同一版本可以找回笔记。",
                  "Delete the library copy? External files and notes are kept. Reopen this edition to recover notes.",
                )
              : t(
                  "将从文件清单移除本机记录。保留原书和笔记。",
                  "Remove the file record? The book and notes are kept.",
                ),
            {
              title: r.title,
              kind: "warning",
              okLabel: r.imported
                ? t("删除副本", "Delete copy")
                : t("移除记录", "Remove record"),
              cancelLabel: t("取消", "Cancel"),
            },
          ))
        )
          return;
        await invoke("epub_forget", { id: r.id, imported: r.imported });
      } else await invoke("epub_visibility", { id: r.id, visible: hidden });
      window.dispatchEvent(new Event(booksChanged));
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
    }
  }
  const progress = (row: Summary) => (
    <span className="book-percent">
      <progress value={row.progress} max={100} />
      {row.progress}%
    </span>
  );
  const filterButtons = filters.map(([key, name, Icon]) => (
    <button
      key={key}
      aria-pressed={key === status}
      onClick={() => {
        choose(key);
        setFilter("");
      }}
    >
      <Icon size={16} />
      {name}
    </button>
  ));
  return (
    <div className="shelf-page">
      {!collapsed && (
        <aside
          className="shelf-tabs"
          id="workspace-context-sidebar"
          aria-label={t("书架导航", "Bookshelf navigation")}
        >
          <h2>{t("书架", "Bookshelf")}</h2>
          {filterButtons}
        </aside>
      )}
      <section className="shelf-content" aria-label={t("书架", "Bookshelf")}>
        <header>
          <strong>{filters.find(([k]) => k === status)?.[1]}</strong>
          {collapsed && (
            <select
              aria-label={t("阅读状态", "Reading status")}
              value={status}
              onChange={(e) => choose(e.target.value)}
            >
              {filters.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </header>
        <div className="shelf-scroll">
          <div className="shelf-inner">
            <div className="shelf-action">
              <label>
                <Search size={16} />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t("搜索书名或作者", "Title or author")}
                  aria-label={t("搜索书架", "Search shelf")}
                />
              </label>
              <button className="shelf-add" disabled={busy} onClick={add}>
                <Plus size={16} />
                {t("添加电子书", "Open EPUB")}
              </button>
            </div>
            {warning && (
              <p role="alert">
                {warning}{" "}
                <button
                  onClick={() => window.dispatchEvent(new Event(booksChanged))}
                >
                  {t("重试", "Retry")}
                </button>
              </p>
            )}
            {recent && (
              <button
                className="shelf-continue"
                onClick={() => open({ id: recent.id })}
              >
                <span className="shelf-cover">
                  <BookOpen size={33} />
                </span>
                <span>
                  <small>{t("继续阅读", "Continue reading")}</small>
                  <strong>{recent.title}</strong>
                  <small>
                    {[recent.chapterTitle, recent.progress + "%"]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <ArrowRight size={18} />
              </button>
            )}
            {hidden && (
              <p>
                {t(
                  "移出书架后，文件和笔记仍在。可以恢复到书架，或单独移除文件记录。",
                  "Files and notes remain available. Restore them to the shelf or remove their records separately.",
                )}
              </p>
            )}
            {loaded && !rows.length && !warning && (
              <div className="shelf-empty">
                <BookOpen size={34} />
                <h3>
                  {filter
                    ? t("没有匹配的书籍", "No matching books")
                    : status === "all"
                      ? t("打开第一本 EPUB", "Open your first EPUB")
                      : t("这里还没有书籍", "No books here yet")}
                </h3>
                {filter ? (
                  <button onClick={() => setFilter("")}>
                    {t("清除搜索", "Clear search")}
                  </button>
                ) : status === "all" ? (
                  <p>
                    {t(
                      "打开本机原书，按需导入副本。进度和摘录也会出现在文档中。",
                      "Open local books or import copies. Resume from Documents or Bookshelf.",
                    )}
                  </p>
                ) : null}
              </div>
            )}
            {!!rows.length && (
              <small className="shelf-count">
                {rows.length} {t("本书", "books")}
              </small>
            )}
            {rows.map((r) => (
              <div key={r.id} className="shelf-line">
                <button
                  className="shelf-book"
                  onClick={() => open({ id: r.id })}
                >
                  <BookOpen size={18} />
                  <span>
                    <strong>{r.title}</strong>
                    <small>
                      {[r.author, r.chapterTitle].filter(Boolean).join(" · ")}
                    </small>
                  </span>
                  <small>
                    {r.imported
                      ? t("已导入副本", "Library copy")
                      : t("本机原书", "Original")}
                  </small>
                  {progress(r)}
                </button>
                <button
                  title={t("读书笔记", "Notes")}
                  aria-label={t("读书笔记", "Notes") + " · " + r.title}
                  onClick={() => open({ notesFor: r })}
                >
                  <NotebookPen size={16} />
                </button>
                <button
                  disabled={busy}
                  title={
                    hidden
                      ? t("放回书架", "Restore")
                      : t(
                          "移出书架，保留文件和笔记",
                          "Hide on shelf, keep file and notes",
                        )
                  }
                  aria-label={
                    (hidden
                      ? t("放回书架", "Restore")
                      : t("移出书架", "Hide on shelf")) +
                    " · " +
                    r.title
                  }
                  onClick={() => void change(r)}
                >
                  {hidden ? <Undo2 size={16} /> : <EyeOff size={16} />}
                </button>
                {hidden && (
                  <button disabled={busy} onClick={() => void change(r, true)}>
                    {r.imported
                      ? t("删除副本", "Delete copy")
                      : t("移除记录", "Remove")}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
