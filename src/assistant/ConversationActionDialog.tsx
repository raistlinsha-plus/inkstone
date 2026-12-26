import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { msg, systemMessage, translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import ModalDialog from "../ModalDialog";
import type { AssistantController, ConversationTarget } from "./useAssistant";
import type { ConversationSummary } from "./types";

function failure(reason: unknown) {
  const message = reason instanceof Error ? reason.message : String(reason);
  return systemMessage(message.replace(/^REVISION_CONFLICT:/, ""));
}

export interface ConversationAction {
  kind: "rename" | "delete";
  target: ConversationTarget;
  trigger?: HTMLElement;
}

export function actionFor(
  controller: AssistantController,
  row: Pick<ConversationSummary, "id" | "title" | "revision">,
  kind: ConversationAction["kind"],
  trigger?: HTMLElement,
): ConversationAction {
  const active = controller.conversation?.id === row.id;
  const { id, title, revision } = active ? controller.conversation! : row;
  return { kind, target: { id, title, revision, active, workspaceKey: controller.workspaceKey }, trigger };
}

// The selected conversation need not be the one open in the editor.
// Keep the action bound to its original owner, even while a review is loading.
export default function ConversationActionDialog({
  action: { kind, target, trigger },
  controller,
  disabled,
  onClose,
  onNew,
}: {
  action: ConversationAction;
  controller: AssistantController;
  disabled: boolean;
  onClose: (committed: boolean) => void;
  onNew: () => void;
}) {
  const deleting = kind === "delete";
  const [title, setTitle] = useState(target.title);
  const [erase, setErase] = useState(false);
  const [review, setReview] = useState<Awaited<ReturnType<AssistantController["reviewRemoval"]>>>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const submitting = useRef(false);
  const last = useRef(controller);
  last.current = controller;
  const changed = target.workspaceKey !== controller.workspaceKey ||
    target.active !== (controller.conversation?.id === target.id) ||
    (target.active && (controller.conversation?.title !== target.title ||
      (review && controller.conversation?.revision !== review.target.revision)));
  const blocked = busy || disabled || changed;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!deleting) return;
    let current = true;
    setErase(false);
    setReview(undefined);
    setError("");
    void controller.reviewRemoval(target).then(
      result => { if (current) setReview(result); },
      reason => { if (current) setError(failure(reason)); },
    );
    return () => { current = false; };
  }, [controller.reviewRemoval, deleting, target, attempt]);

  async function submit() {
    if (submitting.current || blocked || (deleting ? !review : !title.trim())) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      let reset = false;
      if (deleting) {
        if (!review) return;
        reset = await controller.remove(!erase, review.counts, review.target);
      } else {
        await controller.rename(target, title.trim());
      }
      if (!mounted.current || last.current.workspaceKey !== target.workspaceKey) return;
      onClose(true);
      if (reset) onNew();
    } catch (e) {
      if (mounted.current) {
        setError(failure(e));
        setReview(undefined);
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const counts = review?.counts;
  return createPortal(
    <ModalDialog
      label={deleting ? msg("删除问答会话") : msg("重命名会话")}
      className="assistant-history-dialog conversation-action-dialog"
      returnFocus={trigger}
      busy={busy}
      dismissOnBackdrop={deleting || title === target.title}
      onClose={() => onClose(false)}
    >
      <div className="modal-heading">
        <h2>{deleting ? msg("删除这段会话？") : msg("重命名会话")}</h2>
        <button type="button" disabled={busy} aria-label={msg("关闭会话管理")} onClick={() => onClose(false)}>
          <X size={18}/>
        </button>
      </div>
      {deleting && <>
        <strong className="conversation-delete-title">{target.title}</strong>
        <p>{msg("将删除此会话、问题、回答候选、来源快照和草稿。工作文档与角色进度保留。你自行保存的导出文件或旧备份仍可能含有历史内容。")}</p>
        {counts ? <>
          {counts.some(Boolean) && <p role="status">
            {counts[2] > 0 && <>{t("删除改稿", "Delete revision drafts")} {counts[2]}</>}
            {(counts[0] > 0 || counts[1] > 0) && <>
              {counts[2] > 0 && <br/>}
              {erase ? t("一起删除", "Also delete") : t("保留并解除关联", "Keep and unlink")}
              {counts[0] > 0 && <> · {t("记忆", "Memories")} {counts[0]}</>}
              {counts[1] > 0 && <> · {t("任务进度", "Task progress")} {counts[1]}</>}
            </>}
          </p>}
          {(counts[0] > 0 || counts[1] > 0) &&
            <label className="memory-check"><input type="checkbox" disabled={busy} checked={erase} onChange={e => setErase(e.target.checked)}/>
              {t("同时删除从此会话保存的记忆和进度","Also forget memories and progress saved from this chat")}
            </label>}
        </> : !error && !changed && <p>{t("正在核对删除范围…", "Checking what will be deleted…")}</p>}
      </>}
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        {!deleting && <label>
          {msg("会话标题")}
          <input autoFocus maxLength={80} value={title} disabled={busy}
            onFocus={e => e.currentTarget.select()}
            onKeyDown={e => { if (isImeEvent(e.nativeEvent)) e.stopPropagation(); }}
            onChange={event => setTitle(event.target.value)}/>
        </label>}
        {!busy && (changed || error) && <p role="alert" className="inline-message error">
          {changed ? t("会话已变化，请重新预览。", "The conversation changed. Open the preview again.") : error}
        </p>}
        <div className="modal-actions">
          <button type="button" disabled={busy} data-autofocus={deleting ? "" : undefined} onClick={() => onClose(false)}>
            {deleting ? msg("保留会话") : t("取消", "Cancel")}
          </button>
          {deleting && error && !changed
            ? <button type="button" disabled={busy} onClick={() => setAttempt(n => n + 1)}>{t("重新核对", "Check again")}</button>
            : <button type="submit" className={deleting ? "danger" : "primary"}
                disabled={blocked || (deleting ? !review : !title.trim())}>
                {deleting ? msg("删除此会话") : msg("保存标题")}
              </button>}
        </div>
      </form>
    </ModalDialog>,
    document.body,
  );
}
