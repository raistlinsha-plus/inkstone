import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Pencil, Undo2 } from "lucide-react";
import { useLocale } from "../i18n";
import ModalDialog from "../ModalDialog";
import type { BriefEvidence, BriefJob, BriefSuggestion } from "./briefTypes";
import type { BriefApply, BriefReview } from "./briefWriteTypes";
import { lineLabel, reviewKey, storeDraft, unread } from "./briefDraft";

export function RequestContent({ job }: { job: BriefJob }) {
  const { t } = useLocale();
  return (
    <>
      <section className="brief-stack">
        <strong>{t("本次要求", "Instructions")}</strong>
        <pre>{job.brief}</pre>
      </section>
      <section className="brief-stack">
        <strong>
          {t("要更新的原文", "Original passages")} · {job.paragraphs.length}
        </strong>
        {job.paragraphs.map((p) => (
          <div className="brief-excerpt" key={p.id}>
            <small>
              {[p.heading, lineLabel(p)].filter(Boolean).join(" · ")}
            </small>
            <pre>{p.text}</pre>
          </div>
        ))}
      </section>
      <section className="brief-stack">
        <strong>
          {t("实际发送的资料", "Source excerpts")} · {job.reports.length}{" "}
          {job.topic && job.topicTitle && (
            <span>
              {job.topicTitle} · v{job.topic.revision}
            </span>
          )}
        </strong>
        {job.excludedTarget && (
          <small>
            {t(
              "目标稿只供对照，已从依据中排除。",
              "The brief is for comparison only. Its quotes were excluded.",
            )}
          </small>
        )}
        {job.omittedQuotes > 0 && (
          <small>
            {t(
              "另有 " + job.omittedQuotes + " 条引文未读。",
              job.omittedQuotes + " additional quotes will not be read.",
            )}
          </small>
        )}
        {job.reports.map((r, i) => (
          <details key={r.documentId + ":" + i} className="brief-excerpt">
            <summary>
              {r.title} ·{" "}
              {[r.heading, lineLabel(r)].filter(Boolean).join(" · ")}
              <small>{unread(r)}</small>
            </summary>
            <pre>{r.text}</pre>
          </details>
        ))}
      </section>
    </>
  );
}

function highlighted(text: string, other: string) {
  const a = Array.from(text),
    b = Array.from(other);
  let start = 0,
    end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (
    end < Math.min(a.length, b.length) - start &&
    a[a.length - end - 1] === b[b.length - end - 1]
  )
    end++;
  return (
    <>
      {a.slice(0, start).join("")}
      <mark>{a.slice(start, a.length - end).join("")}</mark>
      {a.slice(a.length - end).join("")}
    </>
  );
}
type Choices = { ids: string[]; edits: Record<string, string> };
function choicesFor(job: BriefJob): Choices {
  try {
    const saved = JSON.parse(localStorage.getItem(reviewKey(job.id)) ?? "null");
    if (
      Array.isArray(saved?.ids) &&
      saved.edits &&
      typeof saved.edits === "object"
    ) {
      const ids = job.suggestions.map((s) => s.paragraphId);
      return {
        ids: ids.filter((id) => saved.ids.includes(id)),
        edits: Object.fromEntries(
          ids
            .filter((id) => typeof saved.edits[id] === "string")
            .map((id) => [id, saved.edits[id]]),
        ),
      };
    }
  } catch {
    /* Review defaults to no writes. */
  }
  return { ids: [], edits: {} };
}
type Props = {
  job: BriefJob;
  review: BriefReview;
  busy: boolean;
  onRevise: () => void;
  onApply: (args: BriefApply) => void;
};
export default function ReviewPassages({
  job,
  review,
  busy,
  onRevise,
  onApply,
}: Props) {
  const { t } = useLocale();
  const [choices, setChoices] = useState(() => choicesFor(job));
  const [saved, setSaved] = useState(true);
  const [evidence, showEvidence] = useState<BriefEvidence>();
  const [editing, edit] = useState<BriefSuggestion>();
  const [wording, changeWording] = useState("");
  const [checked, recheck] = useState(false);
  const selected = choices.ids.filter(
    (id) =>
      !review.conflicts.some((c) => c.paragraphId === id) &&
      job.suggestions.some((s) => s.paragraphId === id && s.evidence.length),
  );
  useEffect(() => {
    if (selected.length !== choices.ids.length)
      setChoices((old) => ({ ...old, ids: selected }));
    setSaved(storeDraft(reviewKey(job.id), { ...choices, ids: selected }));
  }, [choices, review]);
  const report =
    evidence &&
    job.reports.find(
      (r) =>
        r.documentId === evidence.documentId &&
        r.startLine <= evidence.startLine &&
        r.endLine >= evidence.endLine,
    );
  function saveEdit(suggestion: BriefSuggestion) {
    const id = suggestion.paragraphId;
    const edits = { ...choices.edits };
    if (wording.trim() === suggestion.replacement) delete edits[id];
    else edits[id] = wording.trim();
    setChoices({ ids: selected.filter((k) => k !== id), edits });
    edit(undefined);
  }
  const editLabel = t("调整措辞", "Edit wording");
  function apply() {
    const changes = job.suggestions
      .filter((s) => selected.includes(s.paragraphId))
      .map((s) => ({
        paragraphId: s.paragraphId,
        replacement: choices.edits[s.paragraphId] ?? s.replacement,
      }));
    if (changes.length)
      onApply({ jobId: job.id, expectedHash: review.targetHash, changes });
  }
  return (
    <>
      <div className="brief-body">
        {review.targetHash !== job.targetHash && (
          <div className="brief-callout" role="status">
            {t(
              "手稿已有修改，已按最新版本重新定位。请核对后再应用。",
              "The draft changed. Review the suggestions against the latest version before applying.",
            )}
          </div>
        )}
        {!job.suggestions.length && (
          <p>
            {t(
              "在已读范围内没有找到需要更新的内容。",
              "No updates found in the excerpts that were read.",
            )}
          </p>
        )}
        {job.suggestions.map((s, i) => {
          const id = s.paragraphId;
          const p = job.paragraphs.find((p) => p.id === id);
          if (!p) return null;
          const conflict = review.conflicts.find((c) => c.paragraphId === id);
          const replacement = choices.edits[id] ?? s.replacement;
          const isSelected = selected.includes(id);
          return (
            <article
              key={id}
              className="brief-change"
              data-selected={isSelected}
            >
              <div className="brief-stack">
                <div className="brief-between">
                  <label className="brief-check">
                    <input
                      type="checkbox"
                      disabled={busy || !!conflict || !s.evidence.length}
                      checked={isSelected}
                      onChange={(e) =>
                        setChoices({
                          ...choices,
                          ids: e.target.checked
                            ? [...selected, id]
                            : selected.filter((k) => k !== id),
                        })
                      }
                    />
                    <b>
                      {p.heading || t("段落 " + (i + 1), "Passage " + (i + 1))}
                    </b>
                    <small>{lineLabel(p)}</small>
                  </label>
                  {!conflict && (
                    <button
                      className="brief-link"
                      disabled={busy}
                      onClick={() => {
                        edit(s);
                        changeWording(replacement);
                        recheck(false);
                      }}
                    >
                      <Pencil size={13} />
                      {editLabel}
                    </button>
                  )}
                </div>
                <div className="brief-copy">
                  <small>{t("原文", "Original")}</small>
                  <pre>{highlighted(p.text, replacement)}</pre>
                </div>
                {conflict && (
                  <div className="brief-callout">
                    <strong>
                      {t("当前手稿 · 保留", "Current draft · kept")}
                    </strong>
                    <pre>
                      {conflict.current ||
                        t(
                          "原段已删除或无法唯一定位。",
                          "Deleted or ambiguous passage.",
                        )}
                    </pre>
                  </div>
                )}
                <div className="brief-copy proposed">
                  <small>
                    {t("建议", "Suggested")}
                    {choices.edits[id] && t(" · 已手改", " · Edited")}
                  </small>
                  <pre>{highlighted(replacement, p.text)}</pre>
                </div>
              </div>
              <aside>
                <details
                  open={
                    typeof matchMedia === "function" &&
                    matchMedia("(min-width: 900px)").matches
                  }
                >
                  <summary>
                    {t("依据", "Evidence")} · {s.evidence.length}{" "}
                    {job.topic && " · v" + job.topic.revision}
                  </summary>
                  {s.evidence.map((ev, index) => (
                    <button
                      key={index}
                      className="brief-proof"
                      disabled={busy}
                      onClick={() => showEvidence(ev)}
                    >
                      <small>
                        <BookOpen size={13} />
                        {ev.title} · {lineLabel(ev)}
                      </small>
                      <span>{ev.quote}</span>
                    </button>
                  ))}
                </details>
              </aside>
            </article>
          );
        })}
        {job.unresolved.length > 0 && (
          <section className="brief-stack brief-callout">
            <strong>
              {t("待核对 · 不写入", "Needs review · will not be applied")}
            </strong>
            {job.unresolved.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
          </section>
        )}
        <details className="brief-range" open={!job.suggestions.length}>
          <summary>
            {t("本次阅读范围与要求", "Sources and instructions")}
          </summary>
          <RequestContent job={job} />
        </details>
        {!saved && (
          <small role="alert">
            {t("未能保存审阅进度。", "Could not save your review progress.")}
          </small>
        )}
      </div>
      <footer className="brief-footer">
        <div className="brief-actions">
          <small role="status">
            {t(
              "已选 " +
                selected.length +
                " / " +
                job.suggestions.length +
                " 段",
              selected.length + " / " + job.suggestions.length + " selected",
            )}
          </small>
          <button className="brief-link" disabled={busy} onClick={onRevise}>
            {t("重新选材", "Revise sources")}
          </button>
        </div>
        <button
          className="primary"
          disabled={busy || !selected.length}
          onClick={apply}
        >
          {t(
            "应用所选 " + selected.length + " 段",
            "Apply selected (" + selected.length + ")",
          )}
        </button>
      </footer>
      {evidence &&
        createPortal(
          <ModalDialog
            className="brief-workbench brief-subdialog"
            label={t("原句与上下文", "Quote in context")}
            onClose={() => showEvidence(undefined)}
          >
            <h2>{evidence.title}</h2>
            <small>
              {lineLabel(evidence)}
              {job.topic &&
                " · " + job.topicTitle + " · v" + job.topic.revision}
            </small>
            <div className="brief-body">
              {report ? (
                report.text.split("\n").map((text, i) => {
                  const line = report.startLine + i,
                    active =
                      line >= evidence.startLine && line <= evidence.endLine;
                  return (
                    <div
                      className="brief-line"
                      key={i}
                      ref={(el) => {
                        if (el && line === evidence.startLine)
                          el.scrollIntoView?.({ block: "center" });
                      }}
                    >
                      <small>{line}</small>
                      <pre>{active ? <mark>{text}</mark> : text}</pre>
                    </div>
                  );
                })
              ) : (
                <pre>{evidence.quote}</pre>
              )}
            </div>
            <footer className="brief-footer">
              <button data-autofocus onClick={() => showEvidence(undefined)}>
                {t("返回审阅", "Back to review")}
              </button>
            </footer>
          </ModalDialog>,
          document.body,
        )}
      {editing &&
        createPortal(
          <ModalDialog
            className="brief-workbench brief-subdialog"
            label={editLabel}
            onClose={() => edit(undefined)}
            dismissOnBackdrop={false}
          >
            <h2>{editLabel}</h2>
            <div className="brief-body">
              <textarea
                data-autofocus
                aria-label={editLabel}
                rows={4}
                value={wording}
                onChange={(e) => {
                  changeWording(e.target.value);
                  recheck(false);
                }}
              />
              <button
                className="brief-link"
                onClick={() => {
                  changeWording(editing.replacement);
                  recheck(false);
                }}
              >
                <Undo2 size={14} />
                {t("还原建议", "Restore suggestion")}
              </button>
              {editing.evidence.map((ev, i) => (
                <div className="brief-excerpt" key={i}>
                  <small>
                    {ev.title} · {lineLabel(ev)}
                  </small>
                  <pre>{ev.quote}</pre>
                </div>
              ))}
              {wording.trim() !== editing.replacement && (
                <label className="brief-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => recheck(e.target.checked)}
                  />
                  {t(
                    "已重新核对原句，未添加新事实。保存后需重新勾选。",
                    "I checked the quotes and added no new facts. Select this passage again after saving.",
                  )}
                </label>
              )}
            </div>
            <footer className="brief-footer">
              <button onClick={() => edit(undefined)}>
                {t("取消", "Cancel")}
              </button>
              <button
                className="primary"
                disabled={
                  !wording.trim() ||
                  wording.length > 2000 ||
                  (!checked && wording.trim() !== editing.replacement)
                }
                onClick={() => saveEdit(editing)}
              >
                {t("保存措辞", "Save wording")}
              </button>
            </footer>
          </ModalDialog>,
          document.body,
        )}
    </>
  );
}
