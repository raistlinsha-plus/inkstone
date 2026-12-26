import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { ChevronDown, ChevronUp, CornerUpLeft, X } from "lucide-react";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import Answer from "../Answer";
import type { Candidate, Turn } from "./types";
import { answerCitations } from "./sourceDisplay";
import type { SearchResult } from "../types";
import { isImeEvent } from "../platform/ime";
import "./thread-tools.css";

// Search only visible selected answers and questions, never a sibling branch or hidden attachment.
function findMessages(parent: HTMLElement, query: string) {
  const hits: Range[] = [];
  for (const area of parent.querySelectorAll<HTMLElement>(
    ".assistant-question > p,.chat-reply .answer-text",
  )) {
    const tree = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    while (tree.nextNode()) {
      const node = tree.currentNode as Text;
      if (node.parentElement?.closest("button,[hidden],[aria-hidden=true]"))
        continue;
      const text = node.data.toLowerCase();
      let pos = 0;
      for (;;) {
        const at = text.indexOf(query, pos);
        if (at < 0) break;
        pos = at + query.length;
        if (pos > node.length) break;
        const r = document.createRange();
        r.setStart(node, at);
        r.setEnd(node, pos);
        hits.push(r);
        if (hits.length >= 2000) return hits;
      }
    }
  }
  return hits;
}
export function ThreadFind({
  container,
  conversation,
  revision,
  pause,
  restore,
}: {
  container: RefObject<HTMLDivElement | null>;
  conversation?: string;
  revision?: number;
  pause: () => void;
  restore: (top: number) => void;
}) {
  const [searchUnavailable,setSearchUnavailable] = useState(false);
  const [previous, setPrevious] = useState<number>(),
    [query, setQuery] = useState(""),
    [cursor, setCursor] = useState(0),
    [matches, setMatches] = useState<Range[]>([]);
  const trigger = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = previous != null;
  const index = matches.length ? cursor % matches.length : 0;
  const hit = matches[index];
  useEffect(() => {
    function start(event: Event) {
      if ((event as CustomEvent).detail !== conversation || !container.current)
        return;
      if (!open) {
        trigger.current = document.activeElement as HTMLElement;
        setPrevious(container.current.scrollTop);
        pause();
      }
      input.current?.focus();
    }
    window.addEventListener("inkstone-find-in-thread", start);
    return () => window.removeEventListener("inkstone-find-in-thread", start);
  });
  useLayoutEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open || !query.trim()) {
      setMatches([]);
      return;
    }
    const timer = setTimeout(() => {
      if (container.current) {
        setMatches(findMessages(container.current, query.trim().toLowerCase()));
        setCursor(0);
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [query, open, revision, container]);
  useLayoutEffect(() => {
    if (!hit || !container.current || !open) return;
    const item = hit.startContainer.parentElement;
    const r = hit.getBoundingClientRect?.(),
      p = container.current.getBoundingClientRect();
    if (r) container.current.scrollTop += r.top - p.top - p.height * 0.4;
    const highlights = globalThis.CSS?.highlights;
    if (highlights && typeof Highlight !== "undefined") {
      highlights.set("inkstone-result", new Highlight(hit));
    } else item?.classList.add("chat-find-active");
    return () => {
      highlights?.delete("inkstone-result");
      item?.classList.remove("chat-find-active");
    };
  }, [hit, container, open]);
  if (!open) return null;
  function close(back = false) {
    if (previous != null)
      restore(back ? previous : (container.current?.scrollTop ?? previous));
    setPrevious(undefined);
    setQuery("");
    setMatches([]);
    trigger.current?.focus({ preventScroll: true });
  }
  function move(n: number) {
    if (matches.length)
      setCursor((cursor + n + matches.length) % matches.length);
  }
  return (
    <div
      className="chat-find"
      role="search"
      onKeyDown={(e) => {
        if (isImeEvent(e.nativeEvent)) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close(true);
        }
        if (e.target === input.current && e.key === "Enter") {
          e.preventDefault();
          move(e.shiftKey ? -1 : 1);
        }
      }}
    >
      <input
        type="search"
        ref={input}
        aria-label={t("查找本次会话", "Find in chat")}
        placeholder={t("查找当前分支…", "Find in branch…")}
        value={query}
        maxLength={120}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!matches.length && query.trim() && <button type="button"
        title={t("当前分支无结果，搜索其他讨论","No result in this branch. Search other discussions.")}
        onClick={() => {
          const handled = !window.dispatchEvent(new CustomEvent("inkstone-search-discussions",{
            cancelable:true,detail:{conversation,query:query.slice(0,90)}
          }));
          if (handled) close(true);
          else setSearchUnavailable(true);
        }}>{searchUnavailable ? t("请先开启记忆搜索","Enable memory search") : t("搜讨论","Search discussions")}</button>}
      <small role="status">
        {matches.length ? String(index + 1) + "/" + matches.length : "0"}
      </small>
      <button
        type="button"
        aria-label={t("上一处", "Previous result")}
        disabled={!hit}
        onClick={() => move(-1)}
      >
        <ChevronUp size={15} />
      </button>
      <button
        type="button"
        aria-label={t("下一处", "Next result")}
        disabled={!hit}
        onClick={() => move(1)}
      >
        <ChevronDown size={15} />
      </button>
      <button
        type="button"
        title={t("返回原位置", "Restore position")}
        aria-label={t("返回原位置", "Restore position")}
        onClick={() => close(true)}
      >
        <CornerUpLeft size={15} />
      </button>
      <button
        type="button"
        aria-label={t("结束查找", "Close search")}
        onClick={() => close()}
      >
        <X size={15} />
      </button>
    </div>
  );
}
export function CompareAnswers({
  turn,
  current,
  choose,
  disabled,
  onOpen,
}: {
  turn: Turn;
  current: Candidate;
  choose: (c: Candidate) => void;
  disabled: boolean;
  onOpen: (source: SearchResult, choices: SearchResult[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const options = turn.candidates.filter(
    (c) => c.status === "complete" && !!c.response?.text && c.id !== current.id,
  );
  const [id, setId] = useState("");
  const other = options.find((c) => c.id === id) ?? options[0];
  if (!other || !current.response?.text) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {t("对照回答", "Compare answers")}
      </button>
      {open && (
        <ModalDialog
          label={t("对照回答", "Compare answers")}
          className="compare-replies"
          onClose={() => setOpen(false)}
        >
          <div className="modal-heading">
            <h2>{t("对照回答", "Compare answers")}</h2>
            <button
              type="button"
              aria-label={t("关闭", "Close")}
              onClick={() => setOpen(false)}
            >
              <X size={16} />
            </button>
          </div>
          <p>{turn.question}</p>
          <div className="compare-columns">
            {[current, other].map((c, i) => {
              const r = c.response!;
              const list = answerCitations(
                r.sources,
                r.externalSources ?? [],
              ).filter((s): s is SearchResult => !!s);
              return (
                <section key={c.id}>
                  <header>
                    {i === 0
                      ? t("当前回答", "Current answer")
                      : t("另一个回答", "Alternative")}{" "}
                    · {r.model} · {turn.candidates.indexOf(c) + 1}
                  </header>
                  <Answer
                    text={r.text}
                    viewKey={"compare-" + c.id}
                    sources={r.sources}
                    externalSources={r.externalSources}
                    citationChecks={r.citationChecks}
                    rejectedCharts={r.rejectedCharts}
                    onOpen={(s) => {
                      setOpen(false);
                      onOpen(s, list);
                    }}
                  />
                </section>
              );
            })}
          </div>
          <div className="modal-actions">
            {options.length > 1 && (
              <select
                aria-label={t("选择对照回答", "Choose alternative")}
                value={other.id}
                onChange={(e) => setId(e.target.value)}
              >
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {turn.candidates.indexOf(c) + 1} · {c.response?.model}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="button"
              onClick={() => setOpen(false)}
            >
              {t("保留当前", "Keep current")}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={disabled}
              onClick={() => {
                choose(other);
                setOpen(false);
              }}
            >
              {t("采用另一个回答", "Use alternative")}
            </button>
          </div>
        </ModalDialog>
      )}
    </>
  );
}
