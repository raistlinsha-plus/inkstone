import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Highlighter,
  List,
  NotebookPen,
  Search,
  Sparkles,
  Type,
  X,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "../platform/ipc";
import { translate as t } from "../i18n";
import { recipient } from "../assistant/scopedWriting";
import type { Loaded, Props } from "./Books";
import {
  excerpt,
  exportNotes,
  internal,
  locate,
  mark,
  plain,
  summary,
  type Mark,
  type Notes,
  type Block,
} from "./book";
type ReaderProps = Pick<
  Props,
  "settings" | "refresh" | "projects" | "projectId" | "onWork"
> & {
  start: Loaded;
  back: () => void;
  onClose: () => void;
  guard: MutableRefObject<null | (() => Promise<boolean>)>;
};
type Hit = { chapter: number; para: number; title: string; sample: string };
type Mode = "notes" | "write" | "ask" | "card" | "style" | null;
const error = (e: unknown) => (e instanceof Error ? e.message : String(e));
function Image({ id, name, alt }: { id: string; name: string; alt: string }) {
  const [src, setSrc] = useState(""),
    ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stopped = false;
    const read = () =>
      invoke("epub_resource", { id, name, image: true })
        .then((url) => {
          if (!stopped) setSrc(url);
        })
        .catch(() => {
          if (!stopped) setSrc("missing");
        });
    const watcher =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (entries[0].isIntersecting) {
                watcher?.disconnect();
                void read();
              }
            },
            { rootMargin: "300px" },
          );
    if (watcher && ref.current) watcher.observe(ref.current);
    else void read();
    return () => {
      stopped = true;
      watcher?.disconnect();
    };
  }, [id, name]);
  return (
    <div ref={ref} className="ep-image">
      {src && src !== "missing" ? (
        <img src={src} alt={alt} loading="lazy" />
      ) : (
        <small>{alt || t("插图", "Image")}</small>
      )}
    </div>
  );
}
function highlight(body: string, marks: Mark[]) {
  const ranges = marks
    .map((m) => [m.start, m.start + m.text.length])
    .sort((a, b) => a[0] - b[0]);
  const parts = [];
  let offset = 0;
  for (const [start, end] of ranges) {
    if (end <= offset) continue;
    if (start > offset) parts.push(body.slice(offset, start));
    parts.push(
      <mark key={Math.max(start, offset)}>
        {body.slice(Math.max(start, offset), end)}
      </mark>,
    );
    offset = end;
  }
  parts.push(body.slice(offset));
  return parts;
}
export default function Reader({
  start,
  guard,
  refresh,
  settings,
  projectId,
  projects,
  back,
  onClose,
  onWork,
}: ReaderProps) {
  const { book, load } = start;
  function sendToWork(mark:Mark){
    onWork?.({
      label:Array.from(book.title+" · "+mark.chapterTitle).slice(0,220).join(""),
      bookId:book.id, chapter:mark.chapter+1,paragraph:mark.para+1,text:mark.text
    });
  }
  const [blocks, setBlocks] = useState(start.blocks),
    [state, setState] = useState<Notes>(start.notes),
    live = useRef(start.notes);
  const [copy, setCopy] = useState(start.imported),
    rev = useRef(start.revision),
    copyRef = useRef(start.imported);
  const [working, setWorking] = useState(false),
    [message, setMessage] = useState(""),
    [saveError, setSaveError] = useState("");
  const [nav, setNav] = useState(window.innerWidth >= 1180),
    [mode, setMode] = useState<Mode>(start.notes.draft ? "notes" : null);
  const [query, setQuery] = useState(""),
    [hits, setHits] = useState<Hit[]>([]),
    [searching, setSearching] = useState(false);
  const [target, setTarget] = useState(projectId || projects[0]?.id || ""),
    [title, setTitle] = useState("");
  const [pin, setPin] = useState<Mark | undefined>(
    start.notes.marks.find((m) => m.id === start.mark),
  );
  const [previous, setPrevious] = useState<{ chapter: number; para: number }>();
  const [question, setQuestion] = useState(
    t("请结合原文解释这段话。", "Explain this passage in context."),
  );
  const [context, setContext] = useState("selected"),
    [answer, setAnswer] = useState(""),
    [sent, setSent] = useState<{ text: string; kind: string }>(),
    [pending, setPending] = useState(false),
    req = useRef("");
  const service = recipient(settings);
  const page = useRef<HTMLDivElement>(null),
    side = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null),
    loc = useRef<number | undefined>(start.notes.para);
  const running = useRef(Promise.resolve(true)),
    timer = useRef<number | undefined>(undefined),
    dirty = useRef(true),
    saving = useRef(false);
  const loadEpoch = useRef(0),
    searchEpoch = useRef(0),
    blockCount = useRef(blocks.length);
  const { chapter: c, marks, draft, bookmarks } = state;
  const entry = book.entries[c],
    info = summary(book, state, blocks.length, copy);
  const [spot, setSpot] = useState(-1);
  function warn(e: unknown) {
    setMessage(error(e));
  }
  function persist(importCopy = false) {
    clearTimeout(timer.current);
    if (!dirty.current && !importCopy) return running.current;
    dirty.current = false;
    const notes = live.current,
      parts = blockCount.current;
    running.current = running.current.then(async () => {
      try {
        rev.current = await invoke("epub_store", {
          save: {
            summary: summary(book, notes, parts, copyRef.current),
            revision: rev.current,
            notes: JSON.stringify(notes),
            copy: importCopy,
          },
        });
        if (importCopy) {
          copyRef.current = true;
          setCopy(true);
        }
        setSaveError("");
        return true;
      } catch (e) {
        setSaveError(error(e));
        dirty.current = true;
        return false;
      }
    });
    return running.current;
  }
  function change(patch: Partial<Notes>, now = false) {
    const updated = { ...live.current, ...patch };
    live.current = updated;
    setState(updated);
    dirty.current = true;
    clearTimeout(timer.current);
    if (now) void persist();
    else timer.current = window.setTimeout(() => void persist(), 360);
  }
  function stop() {
    const id = req.current;
    req.current = "";
    setPending(false);
    if (id) void invoke("cancel_chat", { requestId: id }).catch(() => {});
  }
  useEffect(() => {
    if (start.mark) {
      const m = start.notes.marks.find((m) => m.id === start.mark);
      if (
        !m ||
        m.name !== book.entries[start.notes.chapter].name ||
        !locate(m, start.blocks)
      )
        warn(
          t(
            "原句无法核对。请在本书摘录中查看。",
            "The original could not be verified. Check Highlights.",
          ),
        );
    }
    void persist();
    return () => {
      clearTimeout(timer.current);
      searchEpoch.current++;
      loadEpoch.current++;
      stop();
    };
  }, []);
  useEffect(() => {
    guard.current = async () => {
      if (saving.current || working) return false;
      stop();
      if (await persist()) return true;
      return confirm(
        t(
          "本次修改尚未保存，退出会丢失未保存的读书记录。仍要离开吗？",
          "Some reading notes are unsaved. Discard and exit?",
        ),
        {
          kind: "warning",
          okLabel: t("放弃修改", "Discard"),
          cancelLabel: t("继续编辑", "Keep editing"),
        },
      );
    };
    return () => {
      guard.current = null;
    };
  });
  useLayoutEffect(() => {
    const dest = loc.current;
    if (dest == null) return;
    loc.current = undefined;
    const root = page.current;
    if (!root) return;
    if (dest === 0) root.scrollTop = 0;
    else
      root
        .querySelector<HTMLElement>('[data-para="' + dest + '"]')
        ?.scrollIntoView?.({ block: "start" });
  }, [c, blocks, spot]);
  function scroll() {
    const el = page.current;
    if (!el || loc.current != null) return;
    const list = el.querySelectorAll<HTMLElement>("[data-para]");
    let lo = 0,
      hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (
        list[mid].getBoundingClientRect().bottom <=
        el.getBoundingClientRect().top + 8
      )
        lo = mid + 1;
      else hi = mid;
    }
    if (lo !== live.current.para) change({ para: lo });
  }
  useEffect(() => {
    if (!mode) return;
    const fit = () => {
      if (window.innerWidth < 1180) setNav(false);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [mode]);
  function toggle(which: Mode) {
    if (req.current && which !== "ask") return;
    setMode(which);
    if (which && window.innerWidth < 1180) setNav(false);
    if (side.current) side.current.scrollTop = 0;
  }
  async function go(chapter: number, para = 0, m?: Mark, fragment?: string) {
    if (chapter < 0 || chapter >= book.entries.length) return;
    const step = ++loadEpoch.current;
    setWorking(true);
    try {
      const fresh = await load(chapter);
      if (loadEpoch.current !== step) return;
      if (fragment) {
        const index = fresh.findIndex((b) => b.anchor.includes(fragment));
        if (index < 0)
          throw Error(t("无法定位脚注。", "Unable to locate this footnote."));
        para = index;
      }
      if (m) {
        const found =
          book.entries[chapter].name === m.name ? locate(m, fresh) : undefined;
        if (!found)
          throw Error(
            t(
              "这条摘录无法唯一定位，已保留原文。",
              "Unable to locate a unique match. The original excerpt is preserved.",
            ),
          );
        para = found.para;
        setPin(found);
      } else setPin(undefined);
      loc.current = para;
      blockCount.current = fresh.length;
      setMessage("");
      setBlocks(fresh);
      change({ chapter, para }, true);
      setSpot((v) => v + 1);
      if (window.innerWidth < 1180) setNav(false);
    } catch (e) {
      warn(e);
    } finally {
      if (loadEpoch.current === step) setWorking(false);
    }
  }
  function follow(href: string) {
    const name = internal(entry.name, href);
    const dest = href.startsWith("#")
      ? c
      : book.entries.findIndex((e) => e.name === name);
    if (dest < 0) {
      warn(
        t(
          "此链接不在书内正文目录。",
          "This link is outside the reading order.",
        ),
      );
      return;
    }
    try {
      const fragment = decodeURIComponent(href.split("#")[1] || "");
      setPrevious({ chapter: c, para: state.para });
      void go(dest, 0, undefined, fragment);
    } catch {
      warn(t("链接无效", "Invalid link"));
    }
  }
  useEffect(() => {
    const key = query.trim().toLowerCase(),
      epoch = ++searchEpoch.current;
    setHits([]);
    setSearching(!!key);
    if (!key) return;
    const delay = window.setTimeout(async () => {
      try {
        const found: Hit[] = [];
        for (
          let index = 0;
          index < book.entries.length && found.length < 120;
          index++
        ) {
          if (searchEpoch.current !== epoch) return;
          const rows = await load(index);
          if (searchEpoch.current !== epoch) return;
          for (const [para, row] of rows.entries()) {
            const at = row.text.toLowerCase().indexOf(key);
            if (at >= 0)
              found.push({
                chapter: index,
                para,
                title: book.entries[index].title,
                sample: row.text.slice(
                  Math.max(0, at - 19),
                  at + key.length + 24,
                ),
              });
            if (found.length >= 120) break;
          }
          if (index % 6 === 0) setHits(found.slice());
        }
        if (searchEpoch.current === epoch) setHits(found);
      } catch (e) {
        if (searchEpoch.current === epoch) warn(e);
      } finally {
        if (searchEpoch.current === epoch) setSearching(false);
      }
    }, 250);
    return () => {
      clearTimeout(delay);
      searchEpoch.current++;
    };
  }, [query, book, load]);
  function choose(para: number, whole = false) {
    const body = blocks[para].text,
      selection = window.getSelection();
    if (!body) return;
    let a = 0,
      b = body.length;
    const p = page.current?.querySelector(
      '[data-para="' + para + '"] .ep-text',
    );
    if (
      !whole &&
      selection &&
      selection.rangeCount &&
      !selection.isCollapsed &&
      p
    ) {
      const r = selection.getRangeAt(0);
      if (!p.contains(r.startContainer) || !p.contains(r.endContainer)) {
        warn(
          t("请在一个段落内选取。", "Select text within a single paragraph."),
        );
        return;
      }
      const before = document.createRange();
      before.selectNodeContents(p);
      before.setEnd(r.startContainer, r.startOffset);
      a = before.toString().length;
      b = a + r.toString().length;
    }
    if (!body.slice(a, b).trim()) return;
    if (b - a > 16000) {
      warn(
        t("请选取不超过 16000 字的片段。", "Select up to 16,000 characters."),
      );
      return;
    }
    if (live.current.draft?.thought.trim() || pending) {
      warn(
        t(
          "请先保留当前想法或停止问答。",
          "Save your current thought or stop the request first.",
        ),
      );
      toggle(pending ? "ask" : "notes");
      return;
    }
    setPin(undefined);
    setAnswer("");
    setContext("selected");
    setMessage("");
    const hit = marks.find(
      (m) =>
        m.chapter === c &&
        m.para === para &&
        m.start === a &&
        m.text === body.slice(a, b),
    );
    change({ draft: hit || mark(book, c, para, body, a, b) });
    toggle("notes");
    // Keep the browser selection available for the system Copy shortcut.
  }
  function keep(item: Mark) {
    change(
      {
        marks: [item, ...live.current.marks.filter((x) => x.id !== item.id)],
        draft: undefined,
      },
      true,
    );
    setPin(undefined);
    toggle("notes");
  }
  async function create(card: boolean) {
    if (!title.trim() || !target || saving.current) return;
    if (card && !draft) return;
    saving.current = true;
    setWorking(true);
    try {
      const content =
        card && draft
          ? "# " + plain(title) + "\n\n" + excerpt(book, draft, true) + "\n"
          : state.writing || "";
      if (!content.trim()) return;
      if (card && draft) {
        const item = { ...draft, card: true };
        change({
          marks: [item, ...live.current.marks.filter((x) => x.id !== item.id)],
        });
      }
      if (!(await persist())) return;
      const doc = await invoke("library_create_document", {
        projectId: target,
        title: title.trim() + (card ? ".card.md" : ".md"),
        content,
      });
      change(card ? { draft: undefined } : { writing: "" }, true);
      toggle("notes");
      setMessage(t("已保存 · ", "Saved · ") + doc.title);
      await refresh();
    } catch (e) {
      warn(e);
    } finally {
      saving.current = false;
      setWorking(false);
    }
  }
  function make(which: "write" | "card") {
    setTitle(
      (which === "card" ? draft?.text : book.title)
        ?.slice(0, 30)
        .replace(/[^\p{L}\p{N} _-]+/gu, " ")
        .trim() || t("读书笔记", "Reading notes"),
    );
    toggle(which);
  }
  const selection = draft?.chapter === c ? draft : undefined;
  const snapshot = pending || answer ? sent : undefined;
  const scope =
    snapshot?.text ??
    (!selection || context === "selected"
      ? draft?.text || ""
      : (context === "chapter"
          ? blocks
          : blocks.slice(Math.max(0, selection.para - 1), selection.para + 2)
        )
          .map((b) => b.text)
          .join("\n\n"));
  async function ask() {
    if (
      req.current ||
      !service ||
      !scope ||
      !question.trim() ||
      scope.length > 16000
    )
      return;
    setMessage("");
    setAnswer("");
    setPending(true);
    setSent({
      text: scope,
      kind: snapshot?.kind ?? (selection ? context : "selected"),
    });
    const id = "scoped-" + crypto.randomUUID();
    req.current = id;
    try {
      const reply = await invoke("scoped_generate", {
        scope: { kind: "book", text: scope },
        instruction: question,
        target: service.target,
        requestId: id,
      });
      if (req.current === id) setAnswer(reply.text);
    } catch (e) {
      if (req.current === id) warn(e);
    } finally {
      if (req.current === id) {
        setPending(false);
        req.current = "";
      }
    }
  }
  const selected = marks.filter((m) => m.chapter === c);
  const visibleMarks = new Map<number, Mark[]>();
  for (const m of [...selected, selection, pin]) {
    if (
      !m ||
      m.chapter !== c ||
      blocks[m.para]?.text.slice(m.start, m.start + m.text.length) !== m.text
    )
      continue;
    const at = visibleMarks.get(m.para) || [];
    at.push(m);
    visibleMarks.set(m.para, at);
  }
  const destination = (card: boolean) => (
    <>
      {projects.length ? (
        <>
          <label>
            {t("名称", "Title")}
            <input
              value={title}
              maxLength={64}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            {t("保存到", "Save to")}
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <button
            className="ep-primary"
            disabled={
              working ||
              !target ||
              !title.trim() ||
              (!card && !state.writing?.trim())
            }
            onClick={() => void create(card)}
          >
            {card
              ? t("新建知识卡片", "Create card")
              : t("新建 Markdown 笔记", "Create Markdown note")}
          </button>
        </>
      ) : (
        <p>
          {t(
            "还没有可写空间。可以先在本机记下摘录或导出 Markdown。",
            "No writable space. Save a local highlight or export Markdown.",
          )}
        </p>
      )}
    </>
  );

  return (
    <>
      <div className="ep-toolbar">
        <button onClick={back} disabled={working}>
          <ChevronLeft />
          {t("书架", "Books")}
        </button>
        <button
          onClick={() => {
            if (!nav && window.innerWidth < 1180) toggle(null);
            setNav(!nav);
          }}
          aria-pressed={nav}
          disabled={pending && window.innerWidth < 1180}
        >
          <List />
          {t("目录", "Contents")}
        </button>
        <strong className="ep-spacer" title={book.title}>
          {book.title}
        </strong>
        <button
          onClick={() => toggle(mode === "style" ? null : "style")}
          aria-label={t("阅读样式", "Reading appearance")}
          title={t("阅读样式", "Reading appearance")}
          aria-pressed={mode === "style"}
          disabled={pending}
        >
          <Type />
        </button>
        <button
          aria-label={t("章节书签", "Chapter bookmark")}
          title={t("章节书签", "Chapter bookmark")}
          aria-pressed={bookmarks.includes(c)}
          onClick={() =>
            change(
              {
                bookmarks: bookmarks.includes(c)
                  ? bookmarks.filter((x) => x !== c)
                  : bookmarks.concat(c),
              },
              true,
            )
          }
        >
          <Bookmark />
        </button>
        <button
          onClick={() => (mode === "write" ? toggle(null) : make("write"))}
          aria-pressed={mode === "write"}
          disabled={pending}
        >
          <Columns2 />
          {t("边读边写", "Write")}
        </button>
        <button
          onClick={() => toggle(mode === "notes" ? null : "notes")}
          aria-pressed={mode === "notes"}
          disabled={pending}
        >
          <NotebookPen />
          {t("摘录", "Highlights")} {marks.length || ""}
        </button>
        <button
          aria-label={t("关闭阅读器", "Close reader")}
          onClick={onClose}
          disabled={working}
        >
          <X />
        </button>
      </div>
      {saveError && (
        <div className="ep-alert ep-row" role="alert">
          {saveError}
          <button onClick={() => void persist()}>{t("重试", "Retry")}</button>
        </div>
      )}
      {message && (
        <div role="status" className="ep-alert ep-row">
          {message}
          <button
            aria-label={t("关闭消息", "Dismiss")}
            onClick={() => setMessage("")}
          >
            <X />
          </button>
        </div>
      )}
      <div className="ep-layout">
        {nav && (
          <nav className="ep-nav" aria-label={t("书中目录", "Book contents")}>
            <div className="ep-book-head">
              {book.cover && (
                <Image
                  id={book.id}
                  name={book.cover}
                  alt={t("封面", "Cover")}
                />
              )}
              <div className="ep-spacer">
                <strong>{book.title}</strong>
                <small>{book.author}</small>
              </div>
            </div>
            <label className="ep-search">
              <Search />
              <input
                ref={search}
                type="search"
                maxLength={100}
                aria-label={t("在书中搜索", "Search this book")}
                placeholder={t("在书中搜索", "Search this book")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="ep-contents">
              {query.trim() ? (
                <>
                  <small role="status">
                    {searching
                      ? t("正在搜索…", "Searching…")
                      : hits.length >= 120
                        ? t("显示前 120 个段落", "First 120 paragraphs")
                        : hits.length + " " + t("处匹配", "matches")}
                  </small>
                  {hits.map((hit) => (
                    <button
                      key={hit.chapter + "-" + hit.para}
                      onClick={() => void go(hit.chapter, hit.para)}
                    >
                      <small>{hit.title}</small>
                      {hit.sample}
                    </button>
                  ))}
                </>
              ) : (
                book.entries.map((item, index) => (
                  <button
                    key={index}
                    aria-current={index === c}
                    style={{ paddingInlineStart: 10 + item.depth * 10 }}
                    onClick={() => void go(index)}
                  >
                    {bookmarks.includes(index) && <Bookmark size={13} />}
                    {item.title}
                  </button>
                ))
              )}
            </div>
            <div className="ep-import">
              {copy ? (
                <small>
                  <Check />{" "}
                  {t(
                    "已导入副本，随资料库备份",
                    "Imported · included in backups",
                  )}
                </small>
              ) : (
                <>
                  <button
                    className="ep-outline"
                    disabled={working}
                    onClick={async () => {
                      if (
                        await confirm(
                          t(
                            "将 EPUB 原件复制到本机资料库，今后随资料库备份。",
                            "Copy this EPUB to the library and include it in future backups?",
                          ),
                          {
                            title: book.title,
                            okLabel: t("导入副本", "Import copy"),
                            cancelLabel: t("取消", "Cancel"),
                          },
                        )
                      )
                        await persist(true);
                    }}
                  >
                    <Download />
                    {t("导入副本", "Import copy")}
                  </button>
                  <small>
                    {t("仅记录位置，未复制原书。", "Linked file · not copied.")}
                  </small>
                </>
              )}
            </div>
          </nav>
        )}
        <div className="ep-main">
          <div
            className="ep-page"
            ref={page}
            onScroll={scroll}
            tabIndex={0}
            aria-label={t("书籍正文", "Book text")}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
                e.preventDefault();
                if (pending && window.innerWidth < 1180) return;
                setNav(true);
                if (window.innerWidth < 1180) toggle(null);
                requestAnimationFrame(() => search.current?.focus());
              }
            }}
          >
            <article
              style={{
                fontSize: state.size,
                lineHeight: state.spacing,
                maxWidth: state.width + "em",
              }}
            >
              <div className="ep-rubric">
                {book.title}　/　{entry.title}
              </div>
              {blocks.map((block, p) => (
                <div
                  key={p}
                  data-para={p}
                  className={block.heading ? "ep-heading" : "ep-paragraph"}
                >
                  {block.image ? (
                    <Image
                      key={block.image}
                      id={book.id}
                      name={block.image}
                      alt={block.text}
                    />
                  ) : (
                    <>
                      <span
                        className="ep-text"
                        onMouseUp={() => {
                          if (!window.getSelection()?.isCollapsed) choose(p);
                        }}
                      >
                        {highlight(block.text, visibleMarks.get(p) || [])}
                      </span>
                      <button
                        className="ep-clip"
                        aria-label={
                          t("摘录第 ", "Highlight paragraph ") +
                          (p + 1) +
                          t(" 段", "")
                        }
                        title={t("摘录本段", "Highlight paragraph")}
                        onClick={() => choose(p, true)}
                      >
                        <Highlighter />
                      </button>
                    </>
                  )}
                  {block.links.length > 0 && (
                    <div className="ep-links">
                      {block.links.map((link, i) => (
                        <button key={i} onClick={() => follow(link.href)}>
                          {link.title} ↗
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </article>
          </div>
          <div className="ep-foot">
            <button disabled={!c || working} onClick={() => void go(c - 1)}>
              <ChevronLeft />
              {t("上一章", "Previous")}
            </button>
            {previous ? (
              <button
                onClick={() => {
                  void go(previous.chapter, previous.para);
                  setPrevious(undefined);
                }}
              >
                <ArrowLeft />
                {t("返回", "Back")}
              </button>
            ) : (
              <small>
                {c + 1} / {book.entries.length} · {info.progress}%
              </small>
            )}
            {c + 1 < book.entries.length ? (
              <button disabled={working} onClick={() => void go(c + 1)}>
                {t("下一章", "Next")}
                <ChevronRight />
              </button>
            ) : (
              <button
                onClick={() => change({ finished: !state.finished }, true)}
              >
                {state.finished
                  ? t("标为在读", "Mark reading")
                  : t("标为已读", "Mark finished")}
              </button>
            )}
          </div>
        </div>
        {mode && (
          <aside className={"ep-side ep-" + mode} ref={side}>
            <div className="ep-row">
              <strong>
                {mode === "notes"
                  ? t("读书笔记", "Reading notes")
                  : mode === "ask"
                    ? t("问选段", "Ask passage")
                    : mode === "card"
                      ? t("知识卡片", "Knowledge card")
                      : mode === "style"
                        ? t("阅读样式", "Reading appearance")
                        : t("边读边写", "Write alongside")}
              </strong>
              <button
                aria-label={t("收起面板", "Close panel")}
                disabled={pending}
                onClick={() => toggle(null)}
              >
                <X />
              </button>
            </div>
            {mode === "style" ? (
              <>
                <label>
                  {t("字号", "Size")} · {state.size}
                  <input
                    type="range"
                    min="14"
                    max="34"
                    value={state.size}
                    onChange={(e) => change({ size: Number(e.target.value) })}
                  />
                </label>
                <label>
                  {t("行距", "Spacing")} · {state.spacing}
                  <input
                    type="range"
                    min="1.4"
                    max="2.5"
                    step=".05"
                    value={state.spacing}
                    onChange={(e) =>
                      change({ spacing: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  {t("行宽", "Line width")} · {state.width} em
                  <input
                    type="range"
                    min="25"
                    max="60"
                    value={state.width}
                    onChange={(e) => change({ width: Number(e.target.value) })}
                  />
                </label>
                <button
                  className="ep-outline"
                  onClick={() => change({ size: 19, width: 36, spacing: 1.95 })}
                >
                  {t("恢复默认", "Reset")}
                </button>
              </>
            ) : mode === "write" ? (
              <>
                <label>
                  Markdown
                  <textarea
                    className="ep-writing"
                    rows={10}
                    placeholder={t("写下你的读书笔记…", "Write your notes…")}
                    value={state.writing || ""}
                    onChange={(e) => change({ writing: e.target.value })}
                  />
                </label>
                {draft && (
                  <button
                    className="ep-outline"
                    onClick={() => {
                      keep(draft);
                      change({
                        writing: [state.writing, excerpt(book, draft, true)]
                          .filter(Boolean)
                          .join("\n\n"),
                      });
                      make("write");
                    }}
                  >
                    {t("插入选段和出处", "Insert quote and source")}
                  </button>
                )}
                {destination(false)}
              </>
            ) : (
              <>
                {draft && (
                  <>
                    <small>{draft.chapterTitle}</small>
                    {mode === "ask" ? (
                      <>
                        <select
                          aria-label={t("取材范围", "Reading scope")}
                          value={
                            snapshot?.kind ?? (selection ? context : "selected")
                          }
                          disabled={pending}
                          onChange={(e) => {
                            setContext(selection ? e.target.value : "selected");
                            setAnswer("");
                          }}
                        >
                          <option value="selected">
                            {t("仅选段", "Selection only")}
                          </option>
                          {(selection || snapshot) && (
                            <>
                              <option value="near">
                                {t("加前后段", "Include adjacent paragraphs")}
                              </option>
                              <option value="chapter">
                                {t("本章文字", "Chapter text")}
                              </option>
                            </>
                          )}
                        </select>
                        <blockquote>{scope}</blockquote>
                        <small>
                          {t(
                            "只发送上方文字和问题",
                            "Only the displayed passage and question",
                          )}{" "}
                          · {scope.length} / 16000
                        </small>
                        <textarea
                          rows={2}
                          aria-label={t("问题", "Question")}
                          maxLength={1500}
                          value={question}
                          disabled={pending}
                          onChange={(e) => {
                            setQuestion(e.target.value);
                            setAnswer("");
                          }}
                        />
                        {service ? (
                          <>
                            <small>
                              {service.target.model} · {service.target.address}
                            </small>
                            {pending ? (
                              <button
                                onClick={() => {
                                  stop();
                                  warn(
                                    t(
                                      "已停止等待，已发出的请求可能计费。",
                                      "Stopped waiting. The sent request may be billed.",
                                    ),
                                  );
                                }}
                              >
                                {t("停止", "Stop")}
                              </button>
                            ) : (
                              <button
                                className="ep-primary"
                                disabled={
                                  !question.trim() ||
                                  !scope ||
                                  scope.length > 16000
                                }
                                onClick={() => void ask()}
                              >
                                {t("确认发送", "Confirm and send")}
                              </button>
                            )}
                          </>
                        ) : (
                          <p>
                            {t(
                              "请先在设置中启用模型。",
                              "First enable a model in Settings.",
                            )}
                          </p>
                        )}
                        {answer && (
                          <>
                            <div className="ep-answer">{answer}</div>
                            <button
                              onClick={() =>
                                void go(draft.chapter, draft.para, draft)
                              }
                            >
                              <BookOpen />
                              {t("核对原文", "Verify passage")}
                            </button>
                          </>
                        )}
                        <button
                          disabled={pending}
                          onClick={() => toggle("notes")}
                        >
                          {t("返回笔记", "Back to notes")}
                        </button>
                      </>
                    ) : (
                      <>
                        <blockquote>{draft.text}</blockquote>
                        <label>
                          {t("我的想法", "My thoughts")}
                          <textarea
                            rows={3}
                            placeholder={t(
                              "补充想法，或直接高亮选段",
                              "Add a thought or just highlight",
                            )}
                            value={draft.thought}
                            onChange={(e) =>
                              change({
                                draft: { ...draft, thought: e.target.value },
                              })
                            }
                          />
                        </label>
                        {mode === "card" ? (
                          <>
                            {destination(true)}
                            <button onClick={() => toggle("notes")}>
                              {t("取消", "Cancel")}
                            </button>
                          </>
                        ) : (
                          <div className="ep-actions">
                            <button
                              className="ep-primary"
                              onClick={() => keep(draft)}
                            >
                              <Highlighter />
                              {draft.thought
                                ? t("保存笔记", "Save note")
                                : t("高亮", "Highlight")}
                            </button>
                            <button onClick={() => make("card")}>
                              {t("存为卡片", "Create card")}
                            </button>
                            {onWork && <button disabled={working} onClick={()=>sendToWork(draft)}>{t("转为工作","Send to Work")}</button>}
                            <button onClick={() => toggle("ask")}>
                              <Sparkles />
                              {t("问选段", "Ask")}
                            </button>
                            <button
                              onClick={() => change({ draft: undefined })}
                            >
                              {t("取消", "Cancel")}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
                {mode === "notes" && (
                  <>
                    {!draft && (
                      <p className="ep-help">
                        {t(
                          "拖选原文或点段落右侧的笔，可高亮、写想法、制作卡片或提问。",
                          "Select text or use the pen beside a paragraph to highlight, annotate, make a card or ask.",
                        )}
                      </p>
                    )}
                    <div className="ep-row">
                      <strong>
                        {t("本书摘录", "Highlights")} · {marks.length}
                      </strong>
                      <button
                        aria-label={t("导出 Markdown", "Export Markdown")}
                        disabled={!marks.length && !state.writing}
                        onClick={() =>
                          void exportNotes(book.title, book.id, state).catch(
                            warn,
                          )
                        }
                      >
                        <Download /> Markdown
                      </button>
                    </div>
                    {marks.map((m) => (
                      <div className="ep-item" key={m.id}>
                        <small>{m.chapterTitle}</small>
                        <blockquote>{m.text}</blockquote>
                        <p>{m.thought}</p>
                        <div className="ep-actions">
                          {onWork && <button disabled={working} onClick={()=>sendToWork(m)}>{t("转为工作","Send to Work")}</button>}
                          <button onClick={() => void go(m.chapter, m.para, m)}>
                            <BookOpen />
                            {t("回到原文", "Source")}
                          </button>
                          <button
                            disabled={!!draft?.thought || pending}
                            onClick={() => {
                              change({ draft: m });
                              setAnswer("");
                              setContext("selected");
                              toggle("notes");
                            }}
                          >
                            {t("编辑", "Edit")}
                          </button>
                          <button
                            onClick={async () => {
                              if (
                                await confirm(
                                  t(
                                    "移除本条高亮和批注？已保存的知识卡片会保留原句。",
                                    "Remove this highlight and annotation? Saved cards keep their quotes.",
                                  ),
                                  { kind: "warning" },
                                )
                              )
                                change(
                                  {
                                    marks: live.current.marks.filter(
                                      (i) => i.id !== m.id,
                                    ),
                                    draft:
                                      live.current.draft?.id === m.id
                                        ? undefined
                                        : live.current.draft,
                                  },
                                  true,
                                );
                            }}
                          >
                            {t("移除", "Remove")}
                          </button>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}
          </aside>
        )}
      </div>
    </>
  );
}
