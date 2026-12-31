import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp,
  Expand,
  MessageCircle,
  PanelTop,
  Square,
  X,
} from "lucide-react";
import { translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import ModalDialog from "../ModalDialog";
import CharacterSprite from "../companion/CharacterSprite";
import { characterProfiles, type CharacterId } from "../companion/types";
import { selectedCandidate, type Conversation } from "./types";
import "./chat-491.css";

// The dock owns the preference. No drafts, names or document state live in
// the event payload or a second persistent conversation store.
let currentRole: CharacterId | null = null;
const changes = new Set<() => void>();
function subscribe(change: () => void) {
  changes.add(change);
  return () => {
    changes.delete(change);
  };
}
export function setAssistantRole(role: CharacterId | null) {
  if (currentRole === role) return;
  currentRole = role;
  changes.forEach((change) => change());
}
export function AssistantBadge({ running = false }: { running?: boolean }) {
  const role = useSyncExternalStore(subscribe, () => currentRole);
  return (
    <span className="mini-chat-badge">
      {role ? (
        <CharacterSprite
          role={role}
          outfit={0}
          mood={running ? "reading" : "idle"}
          animate={false}
        />
      ) : (
        <MessageCircle size={16} />
      )}
      <span>
        {role ? characterProfiles()[role].name : t("AI 助手", "AI assistant")}
      </span>
    </span>
  );
}
export function toggleMiniChat() {
  window.dispatchEvent(new CustomEvent("inkstone:mini-chat"));
}
export function MiniTrigger() {
  const label = t("迷你助手", "Mini assistant");
  return (
    <button
      type="button"
      className="mini-chat-launch"
      title={label + " · ⌥ Space"}
      aria-label={label}
      aria-keyshortcuts="Alt+Space"
      onClick={toggleMiniChat}
    >
      <PanelTop size={16} aria-hidden="true" />
    </button>
  );
}

interface MiniChatProps {
  conversation?: Conversation | null;
  general: boolean;
  draft: string;
  scopeKey?: string;
  model?: string;
  liveText?: string;
  running: boolean;
  disabled: boolean;
  visible: boolean;
  requireReview?: boolean;
  onDraft: (text: string) => void;
  onExpand: () => void;
  onSend: () => void;
  onStop: () => void;
}
export function MiniChat({
  conversation,
  general,
  draft,
  scopeKey,
  model,
  liveText,
  disabled,
  running,
  visible,
  requireReview,
  onDraft,
  onExpand,
  onSend,
  onStop,
}: MiniChatProps) {
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const draftOwner = JSON.stringify([scopeKey, general]);
  const owner = conversation?.id
    ? draftOwner + ":" + conversation.id
    : draftOwner;
  const typedInNewChat = useRef(false);
  // The first debounced draft save creates its empty conversation before
  // filling the draft. Preserve that editor without crossing a scope boundary.
  const boundDraft =
    openedFor === draftOwner &&
    owner !== draftOwner &&
    typedInNewChat.current &&
    !conversation?.turns.length &&
    (!conversation?.draft || conversation.draft === draft);
  // Never render a previous draft or response for a different owner, even for
  // one paint. Focus loss (including system lock) dismisses the private view.
  useLayoutEffect(() => {
    if (openedFor !== null && openedFor !== owner)
      setOpenedFor(boundDraft ? owner : null);
    if (openedFor === null || owner !== draftOwner)
      typedInNewChat.current = false;
  }, [owner, openedFor, boundDraft, draftOwner]);
  useEffect(() => {
    function conceal() {
      setOpenedFor(null);
    }
    function hide() {
      if (document.hidden) conceal();
    }
    function toggle(event: Event) {
      if (
        event instanceof KeyboardEvent &&
        (event.code !== "Space" ||
          !event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.repeat ||
          event.defaultPrevented ||
          isImeEvent(event))
      )
        return;
      const modals = document.querySelectorAll(
        '[aria-modal="true"],dialog[open]',
      );
      if (modals.length && !modals[modals.length - 1]?.contains(area.current))
        return;
      if (document.querySelector('[data-ime-composing="true"]')) return;
      event.preventDefault();
      setOpenedFor((value) => (value === owner ? null : owner));
    }
    window.addEventListener("blur", conceal);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("inkstone:mini-chat", toggle);
    window.addEventListener("keydown", toggle);
    return () => {
      window.removeEventListener("blur", conceal);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("inkstone:mini-chat", toggle);
      window.removeEventListener("keydown", toggle);
    };
  }, [owner]);
  if (openedFor !== owner && !boundDraft) return null;
  const turn = conversation?.turns.find(
    (item) => item.id === conversation.activeLeafId,
  );
  const last = turn && selectedCandidate(turn);
  const preview = running
    ? liveText
    : last?.status === "complete"
      ? last.response?.text
      : undefined;
  // The small preview is plain text. Bound work even while a long reply streams.
  const plainPreview = preview?.slice(0, 640)
    .replace(/^\s*`{3}.*$/gm, "")
    .replace(/^\s*(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, "")
    .replace(/!?\[([^\]\n]+)\]\([^)\n]*\)/g, "$1")
    .replace(/(?:\*\*|__|~~|`)/g, "")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/^\s*\|(?:[:\s-]+\|)+\s*$/gm, "")
    .replace(/\s*\|\s*/g, " · ")
    .replace(/\s+/g, " ")
    .trim();
  const excerpt = plainPreview && Array.from(plainPreview).slice(0, 140).join("");
  const locked = disabled || !!conversation?.archived;
  const expand = () => {
    setOpenedFor(null);
    onExpand();
  };
  // Opening a contextual draft outside a visible conversation should never
  // transmit a selection or attachment that the compact view can't display.
  const direct =
    !locked &&
    visible &&
    general &&
    !requireReview &&
    !conversation?.draftContext?.sources &&
    !conversation?.draftContext?.branch;
  const send = () => {
    if (!direct) return expand();
    if (locked || running || !draft.trim()) return;
    setOpenedFor(null);
    onSend();
  };
  return createPortal(
    <ModalDialog
      label={t("迷你助手", "Mini assistant")}
      className="mini-chat"
      onClose={() => setOpenedFor(null)}
    >
      <div className="mini-chat-head">
        <AssistantBadge running={running} />
        <span title={conversation?.title}>
          {conversation?.title || t("新会话", "New conversation")}
        </span>
        <button
          type="button"
          title={t("展开问答", "Expand chat")}
          aria-label={t("展开问答", "Expand chat")}
          onClick={expand}
        >
          <Expand size={16} />
        </button>
        <button
          type="button"
          title={t("收起", "Close")}
          aria-label={t("收起", "Close")}
          onClick={() => setOpenedFor(null)}
        >
          <X size={17} />
        </button>
      </div>
      {excerpt && (
        <button type="button" className="mini-chat-preview" onClick={expand}>
          <small>
            {running
              ? t("正在生成", "Generating")
              : t("最近的回答", "Latest reply")}
          </small>
          <span>
            {excerpt}
            {preview && (preview.length > 640 || excerpt.length < (plainPreview?.length ?? 0)) ? "…" : ""}
          </span>
        </button>
      )}
      <textarea
        data-autofocus
        ref={area}
        value={draft}
        rows={3}
        maxLength={1500}
        placeholder={t("写下你的问题或想法…", "Ask a question…")}
        aria-label={t("问答草稿", "Chat draft")}
        disabled={locked}
        onChange={(event) => {
          typedInNewChat.current = !conversation?.id;
          onDraft(event.target.value);
        }}
        onKeyDown={(e) => {
          if (
            e.key !== "Enter" ||
            e.shiftKey ||
            e.repeat ||
            isImeEvent(e.nativeEvent)
          )
            return;
          let requireModifier = false;
          try {
            requireModifier =
              localStorage.getItem("inkstone.chat.submit") === "command";
          } catch {
            /* use default */
          }
          if (requireModifier && !e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          if (!running) send();
        }}
      />
      <div className="mini-chat-foot">
        <span>{model}</span>
        <small role="status">
          {running
            ? t("正在生成", "Generating")
            : locked
              ? t("展开问答查看详情", "Open chat to check availability")
              : direct
                ? t("与当前问答共用草稿", "Shared chat draft")
                : t("展开后核对资料再发送", "Review sources before sending")}
        </small>
        {running ? (
          <button
            type="button"
            onClick={onStop}
            aria-label={t("停止生成", "Stop generating")}
          >
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            onClick={send}
            disabled={direct && (locked || !draft.trim())}
            aria-label={
              direct
                ? t("发送问题", "Send question")
                : t("核对并继续", "Review and continue")
            }
          >
            {direct ? <ArrowUp size={17} /> : t("继续", "Continue")}
          </button>
        )}
      </div>
    </ModalDialog>,
    document.body,
  );
}
