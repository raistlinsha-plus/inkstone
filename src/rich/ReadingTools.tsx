import { useState, useMemo, useEffect, useRef, memo } from "react";
import {
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  GripVertical,
  Search,
  SlidersHorizontal,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { translate as t, msg } from "../i18n";
import ModalDialog from "../ModalDialog";
import TextEditor, { type EditorHandle } from "../TextEditor";
import Markdown from "../preview/Markdown";
import { isImeEvent } from "../platform/ime";
import { dismissOnOutside } from "../platform/menu";
import {
  findLiteral,
  moveSection,
  pagesOf,
  type Title,
  type Page,
} from "./sections";
import "./reading-tools.css";

type Apply = (before: string, after: string) => void;
type Select = (start: number, to: number) => void;

export const DocumentCount = memo(({ text }: { text: string }) => {
  const [counts, setCounts] = useState<number[]>();
  useEffect(() => {
    let index = 0,
      lines = 1,
      chars = 0,
      frame = 0;
    const tick = () => {
      const stop = Math.min(text.length, index + 196608);
      for (; index < stop; index++) {
        const n = text.charCodeAt(index);
        if (n === 10) lines++;
        if (n < 0xdc00 || n > 0xdfff) chars++;
      }
      if (index < text.length) frame = requestAnimationFrame(tick);
      else setCounts([chars, lines]);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [text]);
  return (
    <>
      <span>
        {counts?.[0].toLocaleString() ?? "…"} {msg("字符")}
      </span>
      <span>
        {counts?.[1].toLocaleString() ?? "…"} {msg("行")}
      </span>
    </>
  );
});

export function ChapterPane({
  sectionIndex,
  text,
  path,
  apply,
  select,
  position,
  onError,
}: {
  text: string;
  path: string;
  apply: Apply;
  select: Select;
  position: () => number;
  sectionIndex?: ReturnType<typeof pagesOf>;
  onError: (s: string) => void;
}) {
  const [offset, pick] = useState(0);
  const { pages } = useMemo(() => sectionIndex ?? pagesOf(text), [text, sectionIndex]);
  const index = Math.max(
    0,
    pages.findIndex((p) => p.to > Math.min(offset, text.length - 1)),
  );
  const page: Page = pages[index];
  const [edit, setEdit] = useState<{ base: string; page: Page }>();
  const view = useRef<EditorHandle>(null);
  const content = page && text.slice(page.from, page.to);
  if (!page) return null;
  const literal =
    page.literal ||
    !/\.md(?:own|arkdown)?$|\.markdown$/i.test(path) ||
    (content.match(/\|/g)?.length ?? 0) > 600;
  return (
    <div className="ed-pages">
      <div className="ed-page-nav">
        <button
          title={t("上一段", "Previous part")}
          disabled={index === 0}
          onClick={() => pick(pages[index - 1].from)}
        >
          <ChevronLeft size={15} />
        </button>
        <select
          value={index}
          aria-label={t("分段阅读", "Read in parts")}
          onChange={(e) => pick(pages[+e.target.value].from)}
        >
          {pages.map((p, i) => (
            <option key={p.from} value={i}>
              {i + 1} / {pages.length} · L{p.line} {p.label}
            </option>
          ))}
        </select>
        <button
          title={t("下一段", "Next part")}
          disabled={index === pages.length - 1}
          onClick={() => pick(pages[index + 1].from)}
        >
          <ChevronRight size={15} />
        </button>
        <button onClick={() => pick(position())}>
          {t("跟随光标", "Go to cursor")}
        </button>
        {literal ? (
          <button onClick={() => select(page.from, page.from)}>
            {t("定位源码", "Go to source")}
          </button>
        ) : (
          <button onClick={() => setEdit({ base: text, page })}>
            {t("编辑本段", "Edit part")}
          </button>
        )}
      </div>
      <div key={page.from} className="ed-page-body">
        {literal ? (
          <pre className="plain-preview">{content}</pre>
        ) : (
          <Markdown
            path={path}
            viewKey={path + ":" + page.from}
            source={content}
            onError={onError}
            readOnly
          />
        )}
      </div>
      {edit && (
        <ModalDialog
          className="ed-fragment"
          label={t("编辑本段", "Edit part")}
          dismissOnBackdrop={false}
          onClose={() => setEdit(undefined)}
        >
          <h3>
            {edit.page.label || t("编辑本段", "Edit part")} · L{edit.page.line}
          </h3>
          <TextEditor
            handleRef={view}
            content={edit.base.slice(edit.page.from, edit.page.to)}
            path={path}
            viewKey={path + ":fragment"}
            mode="visual"
            onChange={() => {}}
            onError={onError}
          />
          <footer>
            <button className="secondary" onClick={() => setEdit(undefined)}>
              {msg("取消")}
            </button>
            <button
              className="primary"
              onClick={() => {
                if (edit.base !== text) {
                  onError(
                    t(
                      "原文已修改，请重新选择。",
                      "The source has changed. Select it again.",
                    ),
                  );
                  return;
                }
                const next = view.current?.getContent();
                if (next === undefined) return;
                const { from, to } = edit.page;
                const ending =
                  edit.base.slice(from, to).match(/(?:\r?\n)+$/)?.[0] ?? "";
                const replacement =
                  next === edit.base.slice(from, to)
                    ? next
                    : next.replace(/(?:\r?\n)+$/, "") + ending;
                apply(
                  edit.base,
                  text.slice(0, from) + replacement + text.slice(to),
                );
                setEdit(undefined);
              }}
            >
              {t("应用到原文", "Apply to note")}
            </button>
          </footer>
        </ModalDialog>
      )}
    </div>
  );
}

export function SectionList({
  titles,
  text,
  apply,
  jump,
}: {
  titles: Title[];
  text: string;
  apply: Apply;
  jump: (line: number) => void;
}) {
  const [collapsed, fold] = useState<number[]>([]),
    [limit, show] = useState(150);
  const [move, setMove] = useState<{
    from: number;
    to: number;
    next: string;
    base: string;
    count: number;
  }>();
  const drag = useRef<number | null>(null);
  const destination=useRef<{text:string;index:number}|null>(null);
  useEffect(()=>{
    const pending=destination.current;
    if(!pending || text!==pending.text || !titles[pending.index])return;
    destination.current=null;
    jump(titles[pending.index].line);
  },[text,titles,jump]);
  function pathAt(index:number){
    const path=[titles[index].label];
    let depth=titles[index].depth;
    for(let i=index-1;i>=0 && depth>1;i--){
      if(titles[i].depth>=depth)continue;
      path.unshift(titles[i].label);depth=titles[i].depth;
    }
    return path.join(" › ")+" · L"+titles[index].line;
  }
  const preview = (from: number, to: number) => {
    const r = moveSection(text, titles, from, to);
    if (r) setMove({ ...r, from, to, base: text });
  };
  const sibling = (i: number, d: number) => {
    let j = i + d;
    while (titles[j]?.depth > titles[i].depth) j += d;
    return titles[j]?.depth === titles[i].depth ? j : -1;
  };
  let hidden = 7,
    seen = 0;
  const rows = [];
  for (let i = 0; i < titles.length; i++) {
    const h = titles[i];
    if (h.depth > hidden) continue;
    const closed = collapsed.includes(h.line);
    hidden = closed ? h.depth : 7;
    if (++seen > limit) break;
    rows.push(
      <div
        className="ed-section"
        key={h.line}
        style={{ paddingLeft: (h.depth - 1) * 9 }}
        onDragOver={(e) => {
          if (drag.current !== null) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }
        }}
        onDrop={(e) => {
          if (drag.current !== null) {
            e.preventDefault();
            e.stopPropagation();
            preview(drag.current, i);
            drag.current = null;
          }
        }}
      >
        {titles[i + 1]?.depth > h.depth ? (
          <button
            aria-expanded={!closed}
            aria-label={t("折叠或展开", "Collapse or expand")}
            onClick={() =>
              fold(
                closed
                  ? collapsed.filter((line) => line !== h.line)
                  : [...collapsed, h.line],
              )
            }
          >
            {closed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
        ) : (
          <span />
        )}
        <button title={h.label} onClick={() => jump(h.line)}>
          {h.label}
        </button>
        <button
          className="ed-grip"
          aria-label={t("移动整节","Move section")+" · "+h.label+" · L"+h.line}
          aria-keyshortcuts="ArrowUp ArrowDown"
          title={t(
            "拖动同级整节，或按 ↑ ↓ 移动",
            "Drag a sibling section or use ↑ ↓",
          )}
          draggable
          onDragStart={(e) => {
            drag.current = i;
            e.dataTransfer.setData("application/x-inkstone-section", String(i));
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => (drag.current = null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              preview(i, sibling(i, e.key === "ArrowUp" ? -1 : 1));
            }
          }}
        >
          <GripVertical size={14} />
        </button>
      </div>,
    );
  }
  return (
    <nav className="document-outline" aria-label={msg("文档大纲")}>
      {rows}
      {seen > limit && (
        <button onClick={() => show(limit + 150)}>
          {t("显示更多", "Show more")}
        </button>
      )}
      {!titles.length && <p>{msg("暂无标题")}</p>}
      {move && (
        <ModalDialog
          label={t("移动整节", "Move section")}
          onClose={() => setMove(undefined)}
          className="ed-move"
        >
          <h3>{t("移动整节", "Move section")}</h3>
          <p>
            {titles[move.from] && pathAt(move.from)} → {titles[move.to] && pathAt(move.to)}{" "}
            {move.from < move.to ? t("之后", "after") : t("之前", "before")}
          </p>
          <p>
            {t(
              `连同下级共 ${move.count} 个标题。正文和链接原样移动，重名锚点请手动核对。`,
              `Moves ${move.count} headings and their contents. Check duplicate anchors.`,
            )}
          </p>
          <footer>
            <button className="secondary" onClick={() => setMove(undefined)}>
              {msg("取消")}
            </button>
            <button
              className="primary"
              disabled={move.base !== text}
              onClick={() => {
                let index=move.to;
                if(move.from<move.to){
                  index++;
                  while(index<titles.length && titles[index].depth>titles[move.to].depth)index++;
                  index-=move.count;
                }
                destination.current={text:move.next,index};
                apply(move.base, move.next);
                fold([]);
                setMove(undefined);
              }}
            >
              {t("确认移动", "Move")}
            </button>
          </footer>
        </ModalDialog>
      )}
    </nav>
  );
}

import ReplaceReview from "./ReplaceReview";

export function FindPanel({
  text,
  apply,
  select,
  close,
  seed,
}: {
  text: string;
  apply: Apply;
  select: Select;
  close: () => void;
  seed: string;
}) {
  const [term, query] = useState(seed),
    [replace, setReplace] = useState(""),
    [active, setActive] = useState(0),
    [review, setReview] = useState<string>();
  const results = useMemo(() => findLiteral(text, term), [text, term]);
  const limited = results.length > 10000;
  const i = active < results.length ? active : 0;
  const reveal = (n: number) => {
    if (!results.length) return;
    const j = (n + results.length) % results.length;
    setActive(j);
    select(results[j], results[j] + term.length);
  };
  useEffect(() => {
    if (results.length) reveal(0);
  }, [term]);
  return (
    <div
      className="ed-find"
      role="search"
      aria-label={t("查找 Markdown 原文", "Search Markdown source")}
      onKeyDown={(e) => {
        if (isImeEvent(e.nativeEvent) || review !== undefined) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          reveal(i + (e.shiftKey ? -1 : 1));
        }
      }}
    >
      <Search size={15} />
      <input
        autoFocus
        type="text"
        value={term}
        placeholder={t("查找原文", "Find in source")}
        aria-label={t("查找原文", "Find in source")}
        onChange={(e) => {
          query(e.target.value);
          setActive(0);
        }}
      />
      <small>
        {limited
          ? "10000+"
          : results.length
            ? i + 1 + " / " + results.length
            : "0"}
      </small>
      <button
        disabled={!results.length}
        title={t("上一处", "Previous")}
        onClick={() => reveal(i - 1)}
      >
        <ArrowUp size={15} />
      </button>
      <button
        disabled={!results.length}
        title={t("下一处", "Next")}
        onClick={() => reveal(i + 1)}
      >
        <ArrowDown size={15} />
      </button>
      <input
        type="text"
        placeholder={t("替换为", "Replace with")}
        aria-label={t("替换为", "Replace with")}
        value={replace}
        onChange={(e) => setReplace(e.target.value)}
      />
      <button
        disabled={!results.length}
        onClick={() =>
          apply(
            text,
            text.slice(0, results[i]) +
              replace +
              text.slice(results[i] + term.length),
          )
        }
      >
        {t("替换", "Replace")}
      </button>
      <button
        disabled={!results.length || limited}
        title={limited ? t("超过 10000 处，请缩小搜索范围", "Over 10,000 matches. Narrow your search.") : undefined}
        onClick={() => setReview(text)}
      >
        {t("预览全部", "Preview all")}
      </button>
      <button aria-label={msg("关闭")} onClick={close}>
        <X size={16} />
      </button>
      {review !== undefined && <ReplaceReview original={review} current={text} term={term} replacement={replace}
        close={() => setReview(undefined)} onApply={next => {apply(review,next);setReview(undefined);setActive(0)}}/>}
    </div>
  );
}

export function WritingMenu({
  root,
  find,
}: {
  root: React.RefObject<HTMLDivElement | null>;
  find: () => void;
}) {
  const [open, toggle] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Keep the surrounding panels mounted, including unsettled forms and scroll positions.
  const [reading, setReading] = useState(false);
  useEffect(() => {
    const editor = root.current;
    if (!editor) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "F8" || event.repeat || event.defaultPrevented || event.altKey ||
          event.metaKey || event.shiftKey || event.ctrlKey || isImeEvent(event) ||
          document.querySelector('[aria-modal="true"]') || editor.closest("[hidden],[inert]")) return;
      event.preventDefault();
      setReading(value => !value);
      toggle(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [root]);
  useEffect(() => {
    const editor = root.current;
    if (!editor || !reading) return;
    editor.dataset.readingFocus = "true";
    return () => { delete editor.dataset.readingFocus; };
  }, [root, reading]);
  const [pref, set] = useState(() => {
    try {
      return (
        JSON.parse(localStorage.getItem("inkstone:writing-view") ?? "{}") ?? {}
      );
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (!root.current) return;
    const el = root.current;
    el.dataset.noteFont = pref.font === "serif" || pref.font === "sans" ? pref.font : "default";
    el.dataset.typewriter = pref.follow ? "true" : "false";
    el.dataset.focusWriting = pref.focus ? "true" : "false";
    el.style.setProperty(
      "--note-width",
      pref.wide ? "1020px" : pref.narrow ? "640px" : "800px",
    );
    el.style.setProperty(
      "--note-leading",
      pref.loose ? "2.05" : pref.tight ? "1.55" : "1.8",
    );
    try {
      localStorage.setItem("inkstone:writing-view", JSON.stringify(pref));
    } catch {}
  }, [pref]);
  useEffect(() => {
    if (open)
      return dismissOnOutside(
        (e) => e.composedPath().includes(ref.current!),
        () => toggle(false),
      );
  }, [open]);
  return (
    <div
      className="ed-view"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === "Escape") toggle(false);
      }}
    >
      <button
        type="button"
        aria-label={t("写作与查找", "Writing and search")}
        title={t("写作与查找", "Writing and search")}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <SlidersHorizontal size={16} />
      </button>
      <button type="button" className="ed-reading-toggle"
        aria-label={reading ? t("恢复周边面板","Restore panels") : t("专注阅读","Focus reading")}
        title={(reading ? t("恢复周边面板","Restore panels") : t("专注阅读","Focus reading"))+" · F8"}
        aria-keyshortcuts="F8" aria-pressed={reading}
        onClick={() => { setReading(value => !value); toggle(false); }}>
        {reading ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
      </button>
      {pref.focus && <button type="button" className="ed-exit-focus" onClick={()=>{set({...pref,focus:false});toggle(false)}}>{t("退出专注","Exit focus")}</button>}
      {open && (
        <div className="ed-view-menu">
          <button
            onClick={() => {
              toggle(false);
              find();
            }}
          >
            <Search size={14} />
            {t("查找与替换", "Find and replace")} <kbd>{/Mac/i.test(navigator.platform) ? "⌘F" : "Ctrl + F"}</kbd>
          </button>
          <label>
            {t("阅读宽度", "Page width")}
            <select
              value={pref.wide ? "wide" : pref.narrow ? "narrow" : ""}
              onChange={(e) =>
                set({
                  ...pref,
                  wide: e.target.value === "wide",
                  narrow: e.target.value === "narrow",
                })
              }
            >
              <option value="narrow">{t("窄", "Narrow")}</option>
              <option value="">{t("标准", "Standard")}</option>
              <option value="wide">{t("宽", "Wide")}</option>
            </select>
          </label>
          <label>
            {t("正文字体", "Text font")}
            <select value={pref.font ?? ""} onChange={event => set({ ...pref, font: event.target.value })}>
              <option value="">{t("默认", "Default")}</option>
              <option value="sans">{t("无衬线", "Sans serif")}</option>
              <option value="serif">{t("衬线", "Serif")}</option>
            </select>
          </label>
          <label>
            {t("行距", "Leading")}
            <select
              value={pref.loose ? "loose" : pref.tight ? "tight" : ""}
              onChange={(e) =>
                set({
                  ...pref,
                  loose: e.target.value === "loose",
                  tight: e.target.value === "tight",
                })
              }
            >
              <option value="tight">{t("紧凑", "Compact")}</option>
              <option value="">{t("标准", "Standard")}</option>
              <option value="loose">{t("舒展", "Relaxed")}</option>
            </select>
          </label>
          <label>
            {t("专注写作", "Focus writing")}
            <input
              type="checkbox"
              checked={!!pref.focus}
              onChange={(e) => set({ ...pref, focus: e.target.checked })}
            />
          </label>
          <label>
            {t("打字机跟随", "Typewriter")}
            <input
              type="checkbox"
              checked={!!pref.follow}
              onChange={(e) => set({ ...pref, follow: e.target.checked })}
            />
          </label>
        </div>
      )}
    </div>
  );
}
