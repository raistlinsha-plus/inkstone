import { Search, ChevronUp, ChevronDown, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { translate as t } from "../i18n";
import { imeBoundary, isImeEvent } from "../platform/ime";
import "./mind-find.css";

interface Topic {
  id: string;
  label: string;
  children: Topic[];
}
function matches(tree: Topic, query: string) {
  const result: { id: string; ancestors: string[] }[] = [];
  const needle = query.trim().normalize().toLocaleLowerCase();
  function visit(node: Topic, path: string[]) {
    if (node.label.normalize().toLocaleLowerCase().includes(needle))
      result.push({ id: node.id, ancestors: path });
    if (node.children.length)
      node.children.forEach((c) => visit(c, [...path, node.id]));
  }
  if (needle) visit(tree, []);
  return result;
}

export function MindFind({
  tree,
  disabled,
  onJump,
  onExit,
  onSearching,
}: {
  tree: Topic;
  disabled?: boolean;
  onJump: (id: string, path: string[]) => void;
  onExit?: () => void;
  onSearching?: (active: boolean) => void;
}) {
  const action = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [open, toggle] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const hits = open ? matches(tree, query) : [];
  const close = () => {
    toggle(false);
    setQuery("");
    setIndex(0);
  };
  const back = () => {
    close();
    action.current?.focus({ preventScroll: true });
    onExit?.();
  };
  useEffect(() => {
    if (disabled) close();
  }, [disabled]);
  useLayoutEffect(() => {
    if (!open) return;
    onSearching?.(true);
    return () => onSearching?.(false);
  }, [onSearching, open]);
  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      if (!action.current || !box.current) return;
      const r = action.current.getBoundingClientRect();
      const panel = box.current;
      panel.style.left =
        Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, r.left)) +
        "px";
      panel.style.top =
        Math.max(
          8,
          r.bottom + panel.offsetHeight + 12 > innerHeight
            ? r.top - panel.offsetHeight - 6
            : r.bottom + 6,
        ) + "px";
    };
    function outside(e: PointerEvent) {
      if (
        e.target instanceof Node &&
        !box.current?.contains(e.target) &&
        !action.current?.contains(e.target)
      )
        close();
    }
    position();
    field.current?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [open]);
  const search = (value: string) => {
    if (value === query) return;
    setQuery(value);
    setIndex(0);
    const first = matches(tree, value)[0];
    if (first) onJump(first.id, first.ancestors);
  };
  const jump = (step: number) => {
    if (!hits.length) return;
    const next = (index + step + hits.length) % hits.length;
    setIndex(next);
    onJump(hits[next].id, hits[next].ancestors);
    field.current?.focus({ preventScroll: true });
  };
  const label = t("查找节点", "Find node");
  return (
    <>
      <button
        type="button"
        ref={action}
        disabled={disabled}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => {
          if (open) close();
          else toggle(true);
        }}
      >
        <Search size={16} />
      </button>
      {open &&
        createPortal(
          <div
            className="mind-find-panel"
            ref={box}
            role="search"
            aria-label={label}
            {...imeBoundary}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (isImeEvent(e.nativeEvent)) return;
              if (e.key === "Escape") {
                e.preventDefault();
                back();
              }
              if (e.key === "Enter") {
                e.preventDefault();
                jump(e.shiftKey ? -1 : 1);
              }
            }}
            onBlur={(e) => {
              if (
                e.relatedTarget instanceof Node &&
                !e.currentTarget.contains(e.relatedTarget) &&
                e.relatedTarget !== action.current
              )
                close();
            }}
          >
            <input
              ref={field}
              type="search"
              aria-label={label}
              placeholder={label}
              onCompositionEnd={(e) => search(e.currentTarget.value)}
              onChange={(e) => {
                if (e.target.dataset.imeComposing !== "true")
                  search(e.currentTarget.value);
              }}
            />
            <small role="status">
              {hits.length
                ? (index % hits.length) + 1 + " / " + hits.length
                : query
                  ? t("无匹配", "None")
                  : ""}
            </small>
            <button
              type="button"
              aria-label={t("上一个匹配", "Previous match")}
              disabled={!hits.length}
              onClick={() => jump(-1)}
            >
              <ChevronUp size={16} />
            </button>
            <button
              type="button"
              aria-label={t("下一个匹配", "Next match")}
              disabled={!hits.length}
              onClick={() => jump(1)}
            >
              <ChevronDown size={16} />
            </button>
            <button
              type="button"
              aria-label={t("关闭查找", "Close search")}
              onClick={back}
            >
              <X size={16} />
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
