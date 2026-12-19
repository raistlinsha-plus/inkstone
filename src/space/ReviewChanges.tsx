import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, ShieldCheck, X } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t } from "../i18n";
import {
  chunkApi,
  type Change,
  type SpaceDocument,
  type Plan,
} from "./chunkApi";
import { lines, strategyLabel, useRead } from "./state";

type Props = {
  change: Change;
  name: string;
  documents: SpaceDocument[];
  disabled: boolean;
  onClose: () => void;
  onConfirm: (plan?: Plan) => void;
};
export default function ReviewChanges({
  change,
  name,
  documents,
  disabled,
  onClose,
  onConfirm,
}: Props) {
  const [retry, setRetry] = useState(0);
  const [ack, setAck] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const submitted = useRef(false);
  const req = change.kind === "preview" ? change.request : null;
  const read = useRead(req ? JSON.stringify([req, retry]) : null, () =>
    chunkApi.plan(req!),
  );
  const plan = read?.value;
  const rows = plan?.documents ?? [];
  const title =
    change.kind === "undo"
      ? t("回退此文档的索引", "Roll back this document")
      : t("预览索引变更", "Review index changes");
  const byPath = new Map(documents.map((d) => [d.path, d]));
  const sum = (key: "reusedVectors" | "before" | "after" | "excluded") =>
    rows.reduce((n, r) => n + r[key], 0);
  const resets =
    change.kind === "preview" &&
    (change.reset ||
      (req?.strategy === "auto" &&
        req.paths.length === 1 &&
        ["manual", "conflict"].includes(
          byPath.get(req.paths[0])?.strategy ?? "",
        )));
  const only = rows.length === 1 ? rows[0] : null;
  const changes = rows.filter((r) => r.changed || r.protected || r.unmatched);
  const shown = expanded || !changes.length ? rows : changes;
  const original = change.kind === "preview" ? change.original : null;
  const canSubmit =
    !disabled &&
    (change.kind === "undo" ||
      (!!plan?.changed && !!plan.token && (!resets || ack)));
  return createPortal(
    <ModalDialog
      className="sm-review"
      backdropClassName="sm-cover sm-review-cover"
      label={title}
      onClose={onClose}
    >
      <header className="sm-header">
        <div>
          <small>{name}</small>
          <h2>{title}</h2>
        </div>
        <button
          className="sm-icon"
          aria-label={t("关闭预览", "Close review")}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="sm-body sm-stack">
        <div className="sm-note">
          <ShieldCheck size={16} />
          {t(
            "只更新本机索引，不修改原文，不向模型发送内容。",
            "Local index only. No source edits or model requests.",
          )}
        </div>
        {change.kind === "undo" ? (
          <>
            <h3>{byPath.get(change.path)?.title ?? change.path}</h3>
            <p>
              {t(
                "恢复该文档上一次保存的切片、排除状态和可复用向量。将先核对当前正文及索引版本，版本不符时停止。",
                "Restore the previous boundaries, exclusions and reusable vectors. The operation stops if the source or index has changed.",
              )}
            </p>
          </>
        ) : !read ? (
          <p role="status">
            {t(
              "正在本机试切，尚未修改索引…",
              "Preparing a local preview. The index has not changed…",
            )}
          </p>
        ) : read.error ? (
          <>
            <p role="alert" className="sm-warning">
              {read.error}
            </p>
            <button className="sm-btn" onClick={() => setRetry(retry + 1)}>
              {t("重试预览", "Retry preview")}
            </button>
          </>
        ) : (
          plan && (
            <>
              <div className="sm-metrics">
                <div>
                  <small>{t("变更文档 / 检查", "Changed / checked")}</small>
                  <strong>
                    {plan.changed} / {rows.length}
                  </strong>
                </div>
                <div>
                  <small>{t("切片变化", "Chunks before → after")}</small>
                  <strong>
                    {sum("before")} → {sum("after")}
                  </strong>
                </div>
                <div>
                  <small>{t("可复用向量", "Reusable vectors")}</small>
                  <strong>{sum("reusedVectors")}</strong>
                </div>
                <div>
                  <small>{t("排除片段", "Excluded chunks")}</small>
                  <strong>{sum("excluded")}</strong>
                </div>
              </div>
              <p>
                {t(
                  "仅复用模型和文本一致的向量。新增或更改的片段可先用关键词查找，补建向量需另到资料索引确认。",
                  "Only vectors with matching models and text can be reused. New chunks remain searchable by keyword. Embedding is a separate action under Index.",
                )}
              </p>
              {rows.some((r) => r.unmatched) && (
                <p className="sm-warning">
                  {t(
                    "有文档未匹配指定边界。请检查标题级别、行首或独占行设置。下方按段落示例仅供对比，未匹配的文档不会写入。",
                    "Some documents have no matching boundary. Check headings or delimiter placement. Paragraph examples for those documents are preview-only.",
                  )}
                </p>
              )}
              {only && !only.protected && only.shortest !== undefined && (
                <div className="sm-policy-meta">
                  <span>{strategyLabel(only.strategy)}</span>
                  {only.strategy === "smart2" && (
                    <span>
                      {only.headingCount
                        ? t("已识别章节结构", "Headings detected")
                        : t(
                            "按段落、问答与长度组织",
                            "Grouped by paragraphs, Q&A and size",
                          )}
                    </span>
                  )}
                  {!!only.markerCount && (
                    <span>
                      {t("匹配标识符", "Delimiters")} · {only.markerCount}
                    </span>
                  )}
                  <span>
                    {only.shortest}–{only.longest}{" "}
                    {t("字符 / 片", "chars per chunk")}
                  </span>
                  <span>
                    {t("边界省略", "Omitted markers")} ·{" "}
                    {only.omittedChars ?? 0} {t("字符", "chars")}
                  </span>
                  <span>
                    {t("重叠", "Overlap")} ·{" "}
                    {(
                      ((only.duplicateChars ?? 0) * 100) /
                      Math.max(only.characters, 1)
                    ).toFixed(1)}
                    %
                  </span>
                  {!only.unmatched && (
                    <span>
                      {t("预计需补向量", "Estimated missing vectors")} ·{" "}
                      {Math.max(0, only.after - only.reusedVectors)}
                    </span>
                  )}
                </div>
              )}
              {req?.previewQuery && only && (
                <section className="sm-policy-compare">
                  <h4>
                    {t("本机试搜", "Local matches")} · {req.previewQuery}
                  </h4>
                  {[only.currentHits, only.proposedHits].map((hits, i) => (
                    <div key={i}>
                      <strong>
                        {i
                          ? only.unmatched
                            ? t("按段落示例", "Paragraph fallback")
                            : t("试切结果", "Proposed")
                          : t("当前切片", "Current")}
                      </strong>
                      {hits?.length ? (
                        hits.map((hit) => (
                          <p key={hit.index}>
                            <small>
                              #{hit.index + 1} · L{hit.startLine}–{hit.endLine}
                            </small>
                            <br />
                            {hit.quote}
                          </p>
                        ))
                      ) : (
                        <p>
                          {t(
                            "未命中或索引待更新",
                            "No matches or pending index",
                          )}
                        </p>
                      )}
                    </div>
                  ))}
                </section>
              )}
              {rows.some((r) => r.protected) && (
                <p className="sm-warning">
                  {t(
                    "有手动边界或排除规则的文档已受保护，本次跳过。请逐篇检查。",
                    "Documents with manual boundaries or exclusions are protected and skipped. Review them individually.",
                  )}
                </p>
              )}
              {!plan.changed && (
                <p role="status">
                  {t("本次没有需要写入的变化。", "No changes to apply.")}
                </p>
              )}
              {resets && !!plan.changed && (
                <label className="sm-warning sm-check">
                  <input
                    type="checkbox"
                    checked={ack}
                    onChange={(e) => setAck(e.target.checked)}
                  />
                  {t(
                    "我确认恢复自动切分，并清除此文档的手动边界和排除规则。",
                    "Reset this document to automatic splitting and clear its manual boundaries and exclusions.",
                  )}
                </label>
              )}
              {req?.edits?.some((e) => e.action === "exclude") && (
                <p className="sm-warning">
                  {t(
                    "排除仅影响检索。直接阅读整篇文档仍可能使用这段文字。",
                    "Exclusion affects retrieval only. Reading the document directly can still include this passage.",
                  )}
                </p>
              )}
              {changes.length > 0 && changes.length < rows.length && (
                <button
                  className="sm-link"
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded
                    ? t("仅看变化与跳过项", "Show changes and skips")
                    : t("显示全部检查项", "Show all checked documents")}
                </button>
              )}
              <div className="sm-list sm-review-list">
                {shown.map((r) => (
                  <div key={r.path} title={r.path} className="sm-review-row">
                    <strong>{byPath.get(r.path)?.title || r.path}</strong>
                    <span>
                      {strategyLabel(r.strategy)} ·{" "}
                      {r.unmatched
                        ? t("未匹配，跳过", "No matches, skipped")
                        : r.protected
                          ? t("受保护，已跳过", "Protected, skipped")
                          : r.changed
                            ? r.before + " → " + r.after
                            : t("未变化", "Unchanged")}
                    </span>
                  </div>
                ))}
              </div>
              {original && (
                <div>
                  <h4>
                    {t("当前切片", "Current chunk")} · {lines(original)}
                  </h4>
                  <pre className="sm-excerpt">
                    {original.text ?? original.preview}
                  </pre>
                </div>
              )}
              {!!only?.items?.length && (
                <div>
                  <h4>
                    {t("试切结果", "Proposed chunks")} · {t("展示", "Showing")}{" "}
                    {only.items.length} {t("条摘要", "previews")}
                  </h4>
                  <div className="sm-list sm-trial-list">
                    {only.items.map((p) => (
                      <div key={p.index}>
                        <small>
                          #{p.index + 1} · {lines(p)} · {p.chars}{" "}
                          {t("字", "chars")}{" "}
                          {p.excluded && t("· 已排除", "· Excluded")}
                        </small>
                        {p.heading && <strong>{p.heading}</strong>}
                        <p>{p.preview}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )
        )}
        {disabled && (
          <p className="sm-warning">
            <AlertTriangle size={15} />
            {t(
              "空间有其他任务或处于只读模式，暂时不能写入。",
              "Another job is running or this space is read-only.",
            )}
          </p>
        )}
      </div>
      <footer className="sm-footer">
        <button className="sm-btn" data-autofocus onClick={onClose}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="sm-btn sm-primary"
          disabled={!canSubmit}
          onClick={() => {
            if (canSubmit && !submitted.current) {
              submitted.current = true;
              onConfirm(plan);
            }
          }}
        >
          <Check size={15} />
          {change.kind === "undo"
            ? t("确认回退", "Confirm rollback")
            : t("确认更新本机索引", "Update local index")}
        </button>
      </footer>
    </ModalDialog>,
    document.body,
  );
}
