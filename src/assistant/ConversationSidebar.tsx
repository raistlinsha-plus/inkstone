import { AssistantBadge, toggleMiniChat } from "./MiniChat";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Settings2, MoreHorizontal, Pencil, SquarePen, Trash2 } from "lucide-react";
import { msg, translate as t } from "../i18n";
import { dismissOnOutside, focusMenuButton } from "../platform/menu";
import { isImeEvent } from "../platform/ime";
import ConversationActionDialog, { actionFor, type ConversationAction } from "./ConversationActionDialog";
import type { AssistantController } from "./useAssistant";

interface RowMenu {
  id: string;
  trigger: HTMLButtonElement;
  point?: { x: number; y: number };
  last: boolean;
}

export default function ConversationSidebar({
  controller,
  disabled,
  onNew,
  onSelect,
  activity,
  running,
  onCompanion,
}: {
  onCompanion?: ()=>void;
  controller: AssistantController;
  disabled: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  activity?: (id: string) => string | undefined;
  running?: (id: string) => boolean;
}) {
  const activeId = controller.conversation?.id;
  const recent = controller.summaries.filter(row => !row.archived || row.id === activeId);
  const [menu, setMenu] = useState<RowMenu>();
  const [action, setAction] = useState<ConversationAction>();
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const newChat = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const selected = recent.find(row => row.id === menu?.id);
  const unavailable = (id: string) => disabled || controller.isRunning(id) || !!running?.(id);
  const closeMenu = (restore = false) => {
    if (restore) menu?.trigger.focus({ preventScroll: true });
    setMenu(undefined);
  };
  useLayoutEffect(() => {
    setMenu(undefined);
    setAction(undefined);
  }, [controller.workspaceKey]);
  const hasMenu = selected && !unavailable(selected.id);
  useLayoutEffect(() => {
    if (!menu) return;
    const panel = popup.current;
    if (!hasMenu || !panel || !menu.trigger.isConnected) {
      setMenu(undefined);
      return;
    }
    const rect = menu.trigger.getBoundingClientRect();
    const x = menu.point?.x ?? rect.right - panel.offsetWidth;
    const y = menu.point?.y ?? rect.bottom;
    panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, x)) + "px";
    panel.style.top = Math.max(8, y + panel.offsetHeight + 8 <= innerHeight
      ? y : (menu.point?.y ?? rect.top) - panel.offsetHeight) + "px";
    focusMenuButton(panel, menu.last ? "End" : "Home");
    const close = () => setMenu(undefined);
    const stop = dismissOnOutside(event => event.composedPath().includes(panel) ||
      event.composedPath().includes(menu.trigger), close);
    window.addEventListener("resize", close);
    const scroll = list.current;
    scroll?.addEventListener("scroll", close);
    return () => {
      stop();
      window.removeEventListener("resize", close);
      scroll?.removeEventListener("scroll", close);
    };
  }, [menu, hasMenu]);

  function choose(kind: ConversationAction["kind"]) {
    if (!selected || !menu || unavailable(selected.id)) return;
    setAction(actionFor(controller, selected, kind, menu.trigger));
    closeMenu();
  }
  return (
    <section className="workbench-history" aria-label={msg("最近会话")}>
      <button ref={newChat} className="workbench-new-chat" type="button"
        title={msg("新建会话")} disabled={disabled} onClick={onNew}>
        <SquarePen size={16} aria-hidden="true" />
        {msg("新建会话")}
      </button>
      <h2>{msg("最近会话")}</h2>
      {!recent.length && (
        <p role="status">
          {controller.loading ? msg("正在读取会话…") : msg("发送问题后，会话将出现在这里。")}
        </p>
      )}
      <ul ref={list}>
        {recent.map((row, index) => (
          <li key={row.id} className="conversation-row"
            onContextMenu={event => {
              if (unavailable(row.id)) return;
              const trigger = event.currentTarget.querySelector<HTMLButtonElement>(".conversation-more")!;
              event.preventDefault();
              setMenu({id: row.id, trigger, last: false, point: event.clientX || event.clientY
                ? {x: event.clientX, y: event.clientY} : undefined});
            }}
            onKeyDown={event => {
              if (isImeEvent(event.nativeEvent) || unavailable(row.id)) return;
              const trigger = event.currentTarget.querySelector<HTMLButtonElement>(".conversation-more")!;
              if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10") ||
                  (event.target === trigger && ["ArrowDown", "ArrowUp"].includes(event.key))) {
                event.preventDefault();
                event.stopPropagation();
                setMenu({id: row.id, trigger, last: event.key === "ArrowUp"});
              }
            }}>
            <button type="button" aria-current={activeId === row.id ? "true" : undefined}
              disabled={disabled} title={row.title} onClick={() => onSelect(row.id)}>
              <span>
                {row.title}
                {row.archived && msg(" · 已归档")}
                {activity?.(row.id) && <small className="conversation-activity">{activity(row.id)}</small>}
              </span>
            </button>
            <button type="button" className="conversation-more" data-index={index}
              title={msg("更多会话操作")} aria-label={msg("更多会话操作") + " · " + row.title}
              aria-haspopup="menu" aria-expanded={menu?.id === row.id}
              aria-controls={menu?.id === row.id ? menuId : undefined}
              disabled={unavailable(row.id)}
              onClick={e => menu?.id === row.id ? closeMenu(true) :
                setMenu({id: row.id, trigger: e.currentTarget, last: false})}>
              <MoreHorizontal size={16} aria-hidden="true"/>
            </button>
          </li>
        ))}
      </ul>
      {onCompanion && <footer className="chat-role-footer">
        <button type="button" onClick={toggleMiniChat} title={t("迷你助手","Mini assistant")+" · ⌥ Space"}>
          <AssistantBadge running={!!activeId&&!!running?.(activeId)}/>
        </button>
        <button type="button" onClick={onCompanion} aria-label={t("迷你助手与同伴","Mini assistant and companion")} title={t("迷你助手与同伴","Mini assistant and companion")}>
          <Settings2 size={15}/>
        </button>
      </footer>}
      {menu && selected && hasMenu && createPortal(
        <div className="conversation-row-menu" ref={popup} role="menu" id={menuId}
          aria-label={selected.title}
          onKeyDown={event => {
            if (isImeEvent(event.nativeEvent)) return;
            if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
              event.preventDefault();
              focusMenuButton(event.currentTarget, event.key);
            } else if (event.key === "Escape" || event.key === "Tab") {
              if (event.key === "Escape") event.preventDefault();
              closeMenu(true);
            }
            event.stopPropagation();
          }}>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => choose("rename")}>
            <Pencil size={15} aria-hidden="true"/>{msg("重命名会话")}
          </button>
          <button type="button" role="menuitem" tabIndex={-1} className="conversation-delete" onClick={() => choose("delete")}>
            <Trash2 size={15} aria-hidden="true"/>{msg("删除会话…")}
          </button>
        </div>, document.body)}
      {action && <ConversationActionDialog
        controller={controller} action={action} disabled={unavailable(action.target.id)}
        onNew={onNew}
        onClose={committed => {
          setAction(undefined);
          if (committed && action.kind === "delete" && !action.target.active) {
            const i = Number(action.trigger?.dataset.index) || 0;
            requestAnimationFrame(() => {
              const rows = list.current?.children;
              const next = rows?.[Math.min(i, rows.length - 1)]?.querySelector("button");
              (next ?? newChat.current)?.focus({preventScroll: true});
            });
          }
        }}
      />}
    </section>
  );
}
