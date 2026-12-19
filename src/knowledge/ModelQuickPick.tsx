import { useEffect, useState, useRef, useLayoutEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Eye,
  Search,
  Settings2,
  Star,
  X,
} from "lucide-react";
import { translate as t } from "../i18n";
import { chatTarget, modelsFor } from "../modelCatalog";
import { familyOf, searchKey } from "../modelLibrary";
import { possibleUses } from "../modelDiscovery";
import { isImeEvent } from "../platform/ime";
import type { Settings } from "../types";
import "./model-picker.css";

const get = (key: string): string[] => {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(list)
      ? list.filter((s) => typeof s === "string").slice(0, 100)
      : [];
  } catch {
    return [];
  }
};
const store = (key: string, list: string[]) => {
  try {
    localStorage.setItem(
      key,
      JSON.stringify(
        list.filter((s) => s.startsWith("ink:model:")).slice(0, 100),
      ),
    );
  } catch {
    /* Private session */
  }
};
const favoritesKey = "inkstone.chat-favorites.v1",
  recentKey = "inkstone.chat-recent.v1";

// Drafts receive their conversation ID after the first autosave. An explicit
// New/Load action drops the transient choice, never a saved conversation choice.
export function useConversationModel(
  owner: string | undefined,
  id: string | undefined,
  empty: boolean,
) {
  const [chosen, set] = useState<Record<string, string>>({});
  const draft = JSON.stringify([owner, null]),
    key = JSON.stringify([owner, id]);
  const pending = chosen[draft];
  useLayoutEffect(() => {
    if (!id || !pending) return;
    set((old) => {
      const next = { ...old };
      if (empty && !next[key] && old[draft]) next[key] = old[draft];
      delete next[draft];
      return next;
    });
  }, [draft, key, id, empty, pending]);
  return {
    selection: chosen[key] ?? (empty ? pending : "") ?? "",
    choose: (value: string) => set((old) => ({ ...old, [key]: value })),
    resetBlank: () => set((old) => ({ ...old, [draft]: "" })),
  };
}

export function ModelQuickPick({
  settings,
  model,
  inherited,
  vision,
  disabled,
  onChange,
  onManage,
  onDismiss,
}: {
  settings: Settings;
  model: string;
  inherited: string;
  vision: boolean;
  disabled: boolean;
  onChange: (ref: string) => void;
  onManage?: (reference?: string) => void;
  onDismiss?: () => void;
}) {
  const [open, show] = useState(false),
    [query, filter] = useState(""),
    [index, highlight] = useState(0);
  const [stars, favorite] = useState(() => get(favoritesKey));
  const [recent, remember] = useState(() => get(recentKey));
  const [onlyStarred, setOnly] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    pop = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  const [limit, more] = useState(40);
  const target = chatTarget(settings, model || inherited);
  const unavailable =
    (model || inherited).startsWith("ink:model:") && !target.reference;
  const list = useMemo(() => {
    const key = searchKey(query);
    return modelsFor(settings.modelCatalog, "chat")
      .map(({ service, model: m }) => {
        const visual = m.uses.includes("vision"),
          suggested = possibleUses(m.id).includes("vision");
        const starred = stars.includes(m.reference),
          last = recent.indexOf(m.reference);
        const rank =
          (vision ? (visual ? 0 : suggested ? 1 : 2) * 100 : 0) +
          (starred ? 0 : last === -1 ? 20 : last + 1);
        return { m, service, visual, suggested, starred, last, rank };
      })
      .filter(
        ({ m, service, starred }) =>
          (!onlyStarred || starred) &&
          searchKey(service.name + " " + familyOf(m.id) + " " + m.id).includes(
            key,
          ),
      )
      .sort((a, b) => a.rank - b.rank);
  }, [query, settings.modelCatalog, stars, recent, onlyStarred, vision]);
  const focusRow = (i: number) => {
    highlight(i);
    if (i >= limit) more(i + 40);
    requestAnimationFrame(() =>
      pop.current
        ?.querySelector('[data-index="' + i + '"]')
        ?.scrollIntoView?.({ block: "nearest" }),
    );
  };
  const close = () => {
    show(false);
    if (onDismiss) onDismiss();
    else trigger.current?.focus();
  };
  const choose = (ref: string) => {
    if (disabled) return;
    if (ref) {
      const next = [ref, ...recent.filter((s) => s !== ref)].slice(0, 5);
      remember(next);
      store(recentKey, next);
    }
    onChange(ref);
    close();
  };
  useEffect(() => {
    if (disabled) show(false);
  }, [disabled]);
  useLayoutEffect(() => {
    if (!open) return;
    function position() {
      const box = trigger.current?.getBoundingClientRect(),
        panel = pop.current;
      if (!box || !panel) return;
      panel.style.left =
        Math.max(
          10,
          Math.min(
            box.right - panel.offsetWidth,
            innerWidth - panel.offsetWidth - 10,
          ),
        ) + "px";
      panel.style.top =
        Math.max(
          8,
          Math.min(box.bottom + 5, innerHeight - panel.offsetHeight - 8),
        ) + "px";
    }
    position();
    search.current?.focus();
    const outside = (e: Event) => {
      if (
        e.target instanceof Node &&
        !pop.current?.contains(e.target) &&
        !trigger.current?.contains(e.target)
      )
        show(false);
    };
    window.addEventListener("resize", position);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [open]);
  const reset = () => {
    highlight(0);
    more(40);
    if (pop.current) pop.current.querySelector(".mq-list")!.scrollTop = 0;
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        className="sr-model"
        title={(target.name || target.address) + " · " + target.model}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          filter("");
          setOnly(false);
          reset();
          show(!open);
        }}
      >
        {vision && <Eye size={13} />}
        <span>
          {unavailable
            ? t("原服务不可用", "Provider unavailable")
            : target.model || t("选择模型", "Choose model")}
        </span>
        <ChevronDown size={13} />
      </button>
      {open &&
        createPortal(
          <div
            ref={pop}
            className="mq-panel"
            role="dialog"
            aria-label={t("切换会话模型", "Switch chat model")}
            onKeyDown={(e) => {
              if (isImeEvent(e.nativeEvent)) return;
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close();
                return;
              }
              if (e.target !== search.current) return;
              if (e.key === "Enter" && list[index]) {
                e.preventDefault();
                choose(list[index].m.reference);
              }
              if (["ArrowDown", "ArrowUp"].includes(e.key) && list.length) {
                e.preventDefault();
                focusRow(
                  (index + (e.key === "ArrowDown" ? 1 : -1) + list.length) %
                    list.length,
                );
              }
            }}
          >
            <div className="mq-head">
              <label>
                <Search size={15} />
                <input
                  ref={search}
                  type="search"
                  aria-label={t("查找问答模型", "Find chat model")}
                  placeholder={t(
                    "找服务、模型或 ID…",
                    "Provider, model or ID…",
                  )}
                  value={query}
                  onChange={(e) => {
                    filter(e.target.value);
                    reset();
                  }}
                />
              </label>
              <button
                aria-pressed={onlyStarred}
                title={t("仅看收藏", "Favorites only")}
                aria-label={t("仅看收藏", "Favorites only")}
                onClick={() => {
                  setOnly(!onlyStarred);
                  reset();
                }}
              >
                <Star size={15} />
              </button>
              <button aria-label={t("关闭", "Close")} onClick={close}>
                <X size={15} />
              </button>
            </div>
            <div className="mq-hint">
              {vision
                ? t(
                    "优先列出可读图的问答模型，发送前可核对图片。",
                    "Vision-first chat models. Review images before sending.",
                  )
                : t(
                    "仅切换本会话 · 收藏和最近使用优先",
                    "This chat only · Favorites and recent first",
                  )}
            </div>
            <div className="mq-list">
              {model && !query && !onlyStarred && (
                <button className="mq-inherit" onClick={() => choose("")}>
                  {t("恢复默认", "Use default")} ·{" "}
                  {chatTarget(settings, inherited).model}
                </button>
              )}
              {list
                .slice(0, limit)
                .map(({ m, service, starred, visual, suggested, last }, i) => (
                  <div
                    key={m.reference}
                    className="mq-row"
                    data-index={i}
                    data-active={i === index}
                    onPointerMove={() => highlight(i)}
                  >
                    <button
                      type="button"
                      className="mq-select"
                      aria-pressed={target.reference === m.reference}
                      onFocus={() => highlight(i)}
                      onClick={() => choose(m.reference)}
                    >
                      <span>
                        <b>{m.id}</b>
                        <small>
                          {service.name}
                          {settings.modelCatalog?.defaults.chat ===
                            m.reference && t(" · 默认", " · Default")}
                          {last !== -1 && t(" · 最近", " · Recent")}
                          {visual
                            ? t(" · 可读图", " · Vision")
                            : vision
                              ? suggested
                                ? t(" · 可能读图", " · Suggested vision")
                                : t(" · 未标注读图", " · Vision unknown")
                              : ""}
                        </small>
                      </span>
                      {target.reference === m.reference && <Check size={15} />}
                    </button>
                    <button
                      type="button"
                      aria-pressed={starred}
                      aria-label={
                        t("收藏", "Favorite") + " " + service.name + " " + m.id
                      }
                      onClick={() => {
                        const next = starred
                          ? stars.filter((s) => s !== m.reference)
                          : [m.reference, ...stars];
                        favorite(next);
                        store(favoritesKey, next);
                        reset();
                      }}
                    >
                      <Star
                        size={15}
                        fill={starred ? "currentColor" : "none"}
                      />
                    </button>
                  </div>
                ))}
              {!list.length && (
                <p>{t("没有相符的问答模型", "No matching chat models")}</p>
              )}
              {list.length > limit && (
                <button type="button" onClick={() => more(limit + 50)}>
                  {t("显示更多", "Show more")}
                </button>
              )}
            </div>
            {onManage && (
              <div className="mq-actions">
                <button
                  onClick={() => {
                    show(false);
                    onManage();
                  }}
                >
                  <Settings2 size={14} />
                  {t("管理模型", "Manage")}
                </button>
                {target.reference &&
                  settings.modelCatalog?.defaults.chat !== target.reference && (
                    <button
                      onClick={() => {
                        show(false);
                        onManage(target.reference);
                      }}
                    >
                      {t("将当前模型设为默认…", "Make current model default…")}
                    </button>
                  )}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
