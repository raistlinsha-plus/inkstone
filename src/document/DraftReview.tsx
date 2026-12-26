import { useState } from "react";
import { translate as t } from "../i18n";
import "./draft-review.css";

export type DraftChoice = "recover" | "copy" | "discard" | "refresh";

/** No writable editor, toolbar or block handlers are mounted until this is resolved. */
export function DraftReview({ title, disk, draft, busy, resolve }: {
  title: string;
  disk: string;
  draft: string;
  busy: boolean;
  resolve: (choice: DraftChoice, copy: string, committed: (name: string) => void) => void;
}) {
  const [showDraft, show] = useState(false);
  const [copied, commit] = useState("");
  return <section className="draft-review" aria-busy={busy}>
    <div className="editor-toolbar workbench-page-bar">
      <strong title={title}>{title}</strong>
      <span>{t("只读预览", "Read-only preview")}</span>
      <div className="mode-switch">
        <button aria-pressed={!showDraft} className={!showDraft ? "active" : ""} onClick={()=>show(false)}>
          {t("磁盘版本", "Disk version")}
        </button>
        <button aria-pressed={showDraft} className={showDraft ? "active" : ""} onClick={()=>show(true)}>
          {t("旧草稿", "Previous draft")}
        </button>
      </div>
    </div>
    <div className="draft-review-choice">
      <p role="status">{copied
        ? t("已另存旧稿，原草稿仍待处理。", "The copy was saved. Resolve the original draft to continue.") + " " + copied
        : t("旧草稿尚未处理。恢复后可编辑草稿，另存或放弃后可编辑磁盘版本。", "Recover the draft to edit it, or save a copy or discard it to edit the disk version.")}</p>
      <button type="button" className="button small primary" disabled={busy}
        onClick={()=>resolve("recover",copied,commit)}>{t("恢复草稿","Recover draft")}</button>
      <button type="button" className="button small" disabled={busy}
        onClick={()=>resolve("copy",copied,commit)}>{copied ? t("继续处理","Continue") : t("另存旧稿后编辑","Save draft copy and edit")}</button>
      <button type="button" className="button small" disabled={busy}
        onClick={()=>resolve("refresh",copied,commit)}>{t("重新核对", "Check again")}</button>
      <button type="button" className="text-button" disabled={busy}
        onClick={()=>resolve("discard",copied,commit)}>{t("放弃旧草稿","Discard previous draft")}</button>
    </div>
    <textarea key={String(showDraft)} readOnly spellCheck={false} autoFocus
      aria-label={showDraft ? t("旧草稿预览","Previous draft preview") : t("磁盘版本预览","Disk version preview")}
      value={showDraft ? draft : disk}/>
  </section>;
}
