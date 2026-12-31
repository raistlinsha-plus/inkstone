import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  FileText,
  FolderOpen,
  Image,
  Search,
  Star,
  X,
} from "lucide-react";
import type { LibraryView, LibraryDocument } from "../library";
import type { Summary } from "../epub/book";
import { openBookFile, useBookFiles } from "../epub/useBookFiles";
import { invoke } from "../platform/ipc";
import { useLocale } from "../i18n";
import { activityVisible, openedAt } from "../shell/deskActivity";
import { positionsEnabled } from "../document/editorSession";
import { boardName, imageName, label, mindName } from "./mediaTypes";

export type Collection = "recent" | "pinned" | "files" | "trash";
type FileKind =
  "EPUB" | "PDF" | "DOCX" | "MD" | "board" | "map" | "image" | "other";
type Row = {
  key: string;
  name: string;
  location: string;
  kind: FileKind;
  time: number;
  pinned: boolean;
} & ({ document: LibraryDocument } | { book: Summary });
const noBooks: Summary[] = [];
type Metadata = Record<string, { folder: string; pinned: boolean }>;

function fileKind(d: LibraryDocument): FileKind {
  if (imageName(d.path)) return "image";
  if (mindName(d.path)) return "map";
  if (boardName(d.path)) return "board";
  if (/\.pdf$/i.test(d.source)) return "PDF";
  if (/\.docx$/i.test(d.source)) return "DOCX";
  return /\.(md|markdown)$/i.test(d.path) ? "MD" : "other";
}

// Scope the last selection to this mounted app, never persistent storage.
type Cursor = {
  query: string;
  kind: string;
  space: string;
  sort: string;
  limit: number;
  top: number;
  key: string;
};
const history = new WeakMap<object, Map<Collection, Cursor>>();

export function FileCollection({
  view,
  collection,
  busy,
  selectedProject,
  open,
  back,
  navigation,
}: {
  navigation?: object;
  view: LibraryView;
  collection: Exclude<Collection, "trash">;
  busy: boolean;
  selectedProject: string;
  open: (doc: LibraryDocument) => void;
  back: () => void;
}) {
  const { t, language } = useLocale();
  const [meta, setMeta] = useState<Metadata>();
  const [failed, setFailed] = useState(false);
  const [version, retry] = useState(0);
  const page = useRef<HTMLElement>(null);
  const [saved] = useState(() =>
    navigation ? history.get(navigation)?.get(collection) : undefined,
  );
  const [query, search] = useState(saved?.query ?? "");
  const [kind, filter] = useState(saved?.kind ?? "all");
  const [space, scope] = useState(saved?.space ?? "");
  const [preferredOrder, order] = useState(
    saved?.sort ?? (collection === "recent" ? "opened" : "name"),
  );
  const [limit, more] = useState(saved?.limit ?? 60);
  const allowActivity = activityVisible() && positionsEnabled();
  const hidden = collection === "recent" && !allowActivity;
  const sort = allowActivity ? preferredOrder : "name";
  const loaded = useBookFiles(!hidden && collection !== "pinned");
  const books = loaded.length ? loaded : noBooks;
  const term = useDeferredValue(query.trim().toLocaleLowerCase());
  const spaces = useMemo(
    () =>
      new Map(
        view.projects.filter((p) => !p.archived).map((p) => [p.id, p.title]),
      ),
    [view.projects],
  );
  const title =
    collection === "recent"
      ? t("最近打开", "Recently opened")
      : collection === "pinned"
        ? t("收藏", "Favorites")
        : t("全部文件", "All files");
  useEffect(() => {
    if (hidden) {
      if (navigation) history.get(navigation)?.delete(collection);
      return;
    }
    let ticket = 0;
    const read = () => {
      const current = ++ticket;
      setFailed(false);
      void invoke("library_collection_metadata")
        .then((meta) => {
          if (ticket === current) setMeta(meta ?? {});
        })
        .catch(() => {
          if (ticket === current) setFailed(true);
        });
    };
    read();
    window.addEventListener("inkstone-folders", read);
    return () => {
      ticket++;
      window.removeEventListener("inkstone-folders", read);
    };
  }, [hidden, version, view.documents, navigation, collection]);
  const types = {
    all: t("全部类型", "All types"),
    MD: "Markdown",
    EPUB: "EPUB",
    PDF: t("PDF 提取稿", "PDF text"),
    DOCX: t("DOCX 提取稿", "DOCX text"),
    image: t("图片", "Images"),
    board: t("白板", "Whiteboards"),
    map: t("脑图", "Mind maps"),
    other: t("其他", "Other"),
  };
  const rows = useMemo(() => {
    if (hidden) return [];
    const list: Row[] = [];
    for (const d of view.documents) {
      if (d.status !== "ready" || !spaces.has(d.projectId)) continue;
      const detail = meta?.[d.id];
      if (
        (collection === "pinned" && !detail?.pinned) ||
        (collection === "recent" && !d.opened)
      )
        continue;
      list.push({
        key: "d:" + d.id,
        document: d,
        name: label(d.title),
        location: [spaces.get(d.projectId), detail?.folder]
          .filter(Boolean)
          .join(" / "),
        kind: fileKind(d),
        time: openedAt(d),
        pinned: !!detail?.pinned,
      });
    }
    for (const b of books) {
      // Legacy records have no cross-file visit timestamp. Keep them in All files.
      if (collection === "recent" && !b.opened) continue;
      const name = b.title.replace(/\.epub$/i, "") + ".epub";
      list.push({
        key: "e:" + b.id,
        book: b,
        name,
        kind: "EPUB",
        location: b.imported
          ? t("导入副本", "Imported copy")
          : t("本机原书", "Original EPUB"),
        time: (b.opened ?? 0) * 1000,
        pinned: false,
      });
    }
    const byName = new Intl.Collator(undefined, {
      numeric: true,
      sensitivity: "base",
    });
    return list.sort((a, b) =>
      sort === "opened" ? b.time - a.time : byName.compare(a.name, b.name),
    );
  }, [
    hidden,
    view.documents,
    spaces,
    meta,
    books,
    sort,
    collection,
    t,
    language,
  ]);
  const availableKinds = useMemo(
    () => new Set(rows.map((row) => row.kind)),
    [rows],
  );
  const filtered = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!space ||
            ("document" in r
              ? r.document.projectId === space
              : space === "@books")) &&
          (kind === "all" || r.kind === kind) &&
          (!term ||
            [r.name, r.location, "book" in r ? r.book.author : ""]
              .join(" ")
              .toLocaleLowerCase()
              .includes(term)),
      ),
    [rows, kind, space, term],
  );
  const restored = useRef(false);
  useLayoutEffect(() => {
    const container = page.current;
    if (!saved || restored.current || !container || hidden || !meta) return;
    const current = Array.from(
      container.querySelectorAll<HTMLButtonElement>("[data-collection-key]"),
    ).find((b) => b.dataset.collectionKey === saved.key);
    if (!current) return;
    restored.current = true;
    if (
      saved.query !== query ||
      saved.space !== space ||
      saved.kind !== kind ||
      saved.sort !== sort
    )
      return;
    container.scrollTop = saved.top;
    if (document.activeElement === document.body)
      current.focus({ preventScroll: true });
  }, [saved, meta, hidden, filtered, query, space, kind, sort]);
  const visit = (row: Row) => {
    if (navigation) {
      const items = history.get(navigation) ?? new Map<Collection, Cursor>();
      items.set(collection, {
        query,
        kind,
        space,
        sort,
        limit,
        top: page.current?.scrollTop ?? 0,
        key: row.key,
      });
      history.set(navigation, items);
    }
    if ("book" in row) openBookFile(row.book);
    else open(row.document);
  };
  const showTime = collection === "recent" || sort === "opened";
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        year: "numeric",
        month: "short",
        day: "numeric",
      }),
    [language],
  );
  const reset = () => {
    search("");
    filter("all");
    scope("");
    more(60);
  };
  const backLabel = t("返回空间", "Back to space");
  return (
    <section ref={page} aria-label={title} className="dc-page">
      <header>
        <button
          type="button"
          onClick={back}
          disabled={busy}
          className="dc-back"
          title={backLabel}
          aria-label={backLabel}
        >
          <FolderOpen size={16} />
          {spaces.get(selectedProject)}
        </button>
        <h1>{title}</h1>
      </header>
      {hidden ? (
        <p role="status">
          {t(
            "最近记录已隐藏。请在隐私设置和「搜索与继续」中检查阅读记录偏好。",
            "Recent files are hidden. Check reading history in Privacy and Search & resume.",
          )}
        </p>
      ) : (
        <>
          <div className="dc-tools">
            <label>
              <Search size={16} />
              <input
                type="search"
                value={query}
                aria-label={t("搜索文件", "Search files")}
                placeholder={t(
                  "搜索文件名、作者或位置",
                  "Name, author or location",
                )}
                onChange={(e) => {
                  search(e.target.value);
                  more(60);
                }}
              />
              {query && (
                <button
                  type="button"
                  aria-label={t("清空", "Clear")}
                  onClick={(e) => {
                    search("");
                    e.currentTarget.parentElement
                      ?.querySelector("input")
                      ?.focus();
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </label>
            <select
              aria-label={t("文件位置", "Location")}
              value={space}
              onChange={(e) => {
                scope(e.target.value);
                more(60);
              }}
            >
              <option value="">{t("所有位置", "All locations")}</option>
              {Array.from(spaces, ([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
              {(!!books.length || space === "@books") && (
                <option value="@books">
                  {t("书架与本机电子书", "EPUB library")}
                </option>
              )}
            </select>
            <select
              aria-label={t("文件类型", "Type")}
              value={kind}
              onChange={(e) => {
                filter(e.target.value);
                more(60);
              }}
            >
              {Object.entries(types)
                .filter(
                  ([k]) =>
                    k === "all" ||
                    k === kind ||
                    availableKinds.has(k as FileKind),
                )
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            {allowActivity && (
              <select
                aria-label={t("排序", "Sort")}
                value={sort}
                onChange={(e) => order(e.target.value)}
              >
                <option value="name">{t("名称顺序", "Name")}</option>
                <option value="opened">{t("最近打开", "Last opened")}</option>
              </select>
            )}
          </div>
          {failed && (
            <p role="alert">
              {t(
                "未能核对收藏和文件夹，列表可能不完整。",
                "Couldn't check favorites and folders. Some results may be missing.",
              )}
              <button type="button" onClick={() => retry((v) => v + 1)}>
                {t("重试", "Retry")}
              </button>
            </p>
          )}
          <div className="dc-row dc-label">
            <span>
              {t("名称", "Name")} · {filtered.length}
            </span>
            <span>{t("类型", "Type")}</span>
            <span>{t("位置", "Location")}</span>
            <span>
              {showTime
                ? t("最近打开", "Last opened")
                : filtered.some((r) => "book" in r)
                  ? t("阅读进度", "Progress")
                  : ""}
            </span>
          </div>
          {filtered.slice(0, limit).map((row) => (
            <button
              type="button"
              key={row.key}
              className="dc-row dc-item"
              title={row.name + " · " + row.location}
              disabled={busy}
              data-collection-key={row.key}
              onClick={() => visit(row)}
            >
              <span className="dc-name">
                {row.kind === "EPUB" ? (
                  <BookOpen size={17} />
                ) : row.kind === "image" ? (
                  <Image size={17} />
                ) : (
                  <FileText size={17} />
                )}
                <span>
                  {row.name}
                  {"book" in row && !!row.book.author && (
                    <small>{row.book.author}</small>
                  )}
                </span>
                {row.pinned && (
                  <Star size={14} aria-label={t("已收藏", "Favorite")} />
                )}
              </span>
              <span>{types[row.kind]}</span>
              <span title={row.location}>{row.location}</span>
              <span>
                {showTime
                  ? row.time
                    ? date.format(row.time)
                    : "—"
                  : "book" in row
                    ? row.book.progress + "%"
                    : ""}
              </span>
            </button>
          ))}
          {!filtered.length && (
            <div className="dc-empty">
              {term || kind !== "all" || space ? (
                <>
                  {t("没有匹配的文件", "No matching files")}
                  <button type="button" onClick={reset}>
                    {t("清除筛选", "Clear filters")}
                  </button>
                </>
              ) : !meta && !failed ? (
                t("正在读取文件…", "Loading files…")
              ) : collection === "pinned" ? (
                t(
                  "在文档菜单中选择「置顶」，就能在这里找到它。",
                  "Pin a document from its menu to find it here.",
                )
              ) : (
                t("这里还没有文件", "No files here yet")
              )}
            </div>
          )}
          {limit < filtered.length && (
            <button
              className="dc-more"
              type="button"
              onClick={() => more((n) => n + 60)}
            >
              {t("加载更多", "Load more")} · {limit} / {filtered.length}
            </button>
          )}
        </>
      )}
    </section>
  );
}
