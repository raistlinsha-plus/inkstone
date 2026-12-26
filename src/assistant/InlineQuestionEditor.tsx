import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLocale } from "../i18n";
import { imeBoundary, isImeEvent } from "../platform/ime";
import type { Turn } from "./types";
import "./question-edit.css";

export type EditQuestion = (
  turn: Turn,
  question: string,
) => boolean | void | Promise<boolean | void>;

export function InlineQuestionEditor({
  turn,
  localOnly,
  locked,
  onEdit,
  onDirty,
  onClose,
}: {
  turn: Turn;
  localOnly?: boolean;
  locked: boolean;
  onEdit: EditQuestion;
  onDirty?: (dirty: boolean) => void;
  onClose: (sent: boolean) => void;
}) {
  const { t } = useLocale();
  const [value, setValue] = useState(turn.question);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const hint = useId();
  const dirty = value !== turn.question;
  const canSend =
    !locked &&
    !sending &&
    value.length <= 1500 &&
    !!value.trim() &&
    value.trim() !== turn.question.trim();
  const notify = useRef(onDirty);
  useLayoutEffect(() => {
    notify.current = onDirty;
  }, [onDirty]);
  useLayoutEffect(() => {
    const field = input.current;
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
    field?.parentElement?.scrollIntoView?.({ block: "nearest" });
    return () => {
      notify.current?.(false);
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  async function submit() {
    if (!canSend || pending.current) return;
    pending.current = true;
    setSending(true);
    setFailed(false);
    try {
      const sent = await onEdit(turn, value.trim());
      if (!input.current) return;
      if (sent === true) {
        onClose(true);
        return;
      }
    } catch {
      // Preserve the local edit even when native confirmation or saving fails.
    }
    pending.current = false;
    if (!input.current) return;
    setFailed(true);
    setSending(false);
    input.current.focus({ preventScroll: true });
  }

  const label = t("修改原问题", "Edit original question");
  return (
    <div
      className="chat-question-editor"
      role="group"
      aria-label={label}
      {...imeBoundary}
      onKeyDown={(event) => {
        if (isImeEvent(event.nativeEvent)) {
          event.stopPropagation();
          return;
        }
        if (event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          if (!pending.current) onClose(false);
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.stopPropagation();
          event.preventDefault();
          if (!event.repeat && !event.shiftKey && !event.altKey) void submit();
        }
      }}
    >
      <textarea
        ref={input}
        aria-label={label}
        aria-describedby={hint}
        aria-invalid={value.length > 1500}
        rows={Math.min(9, Math.max(3, value.split("\n").length))}
        readOnly={sending || locked}
        value={value}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setValue(next);
          setFailed(false);
          if ((next !== turn.question) !== dirty) onDirty?.(!dirty);
        }}
      />
      <small id={hint}>
        {t(
          "原问答保留在原分支，重新发送沿用原资料范围。",
          "The original branch stays available. Resend uses the original sources.",
        )}
        {(localOnly || turn.webAccess === "local-only") && (
          <> {t("本轮不读取网页。", "Web access is off for this turn.")}</>
        )}
      </small>
      {failed && (
        <span role="alert">
          {t("未发送，修改仍保留。", "Not sent. Your edit is still here.")}
        </span>
      )}
      <div className="chat-question-editor-actions">
        <small>
          {value.length >= 1350 ? (
            <span data-limit={value.length > 1500}>{value.length} / 1500</span>
          ) : (
            "⌘ / Ctrl + Enter"
          )}
        </small>
        <button type="button" disabled={sending} onClick={() => onClose(false)}>
          {t("取消", "Cancel")}
        </button>
        <button
          type="button"
          className="question-resend"
          disabled={!canSend}
          aria-keyshortcuts="Meta+Enter Control+Enter"
          onClick={() => void submit()}
        >
          {sending ? t("正在发送…", "Sending…") : t("重新发送", "Resend")}
        </button>
      </div>
    </div>
  );
}
