import { useState } from "react";
import { FlaskConical, ShieldCheck } from "lucide-react";
import { translate as t } from "../i18n";
import type { Change, SpaceDocument, Strategy } from "./chunkApi";
import { strategyLabel } from "./state";

export default function Trial({
  root,
  documents,
  current,
  selected,
  initialBatch,
  onReview,
  onSelect,
  busy,
}: {
  root: string;
  documents: SpaceDocument[];
  current?: SpaceDocument;
  selected: string[];
  initialBatch: boolean;
  onReview: (change: Change) => void;
  onSelect: (path: string) => void;
  busy: boolean;
}) {
  const [range, setRange] = useState<"one" | "checked" | "changes" | "all">(
    initialBatch && selected.length ? "checked" : "one",
  );
  const [strategy, setStrategy] = useState<Strategy>("keep");
  const [length, setLength] = useState("1600");
  const included = documents.filter((d) => d.included);
  const pending = included.filter((d) => d.keywordState !== "ready");
  // The IPC protocol reserves [] for a space-wide plan. Never use it when
  // an explicit selection has gone empty after a refresh.
  const targets =
    range === "one"
      ? current
        ? [current]
        : []
      : range === "checked"
        ? documents.filter((d) => selected.includes(d.path) && d.included)
        : range === "changes"
          ? pending
          : included;
  const allowed =
    Number.isInteger(+length) && +length >= 128 && +length <= 12000;
  const valid = targets.length > 0 && (strategy === "keep" || allowed);
  const single =
    range !== "all" && targets.length === 1 ? targets[0] : undefined;
  const manual =
    single &&
    (single.excludedCount > 0 ||
      ["manual", "conflict"].includes(single.strategy ?? ""));
  const reset = !!manual && strategy === "auto";
  const review = () => {
    if (!valid) return;
    onReview({
      kind: "preview",
      reset,
      request: {
        root,
        paths: range === "all" ? [] : targets.map((d) => d.path),
        strategy,
        maxChars: strategy === "keep" ? 1600 : +length,
      },
    });
  };
  return (
    <div className="sm-stack sm-trial">
      <div>
        <h3>{t("本机试切", "Local splitting preview")}</h3>
        <p>
          {t(
            "先检查计划中的变化，确认后才更新关键词索引。",
            "Review the proposed changes before updating the keyword index.",
          )}
        </p>
      </div>
      <div className="sm-grid">
        <label>
          {t("处理范围", "Scope")}
          <select
            value={range}
            onChange={(e) => setRange(e.target.value as typeof range)}
          >
            <option value="one">{t("单篇文档", "One document")}</option>
            <option value="checked" disabled={!selected.length}>
              {t("已勾选", "Selected")} · {selected.length}
            </option>
            <option value="changes">
              {t("关键词待更新", "Keyword updates")} · {pending.length}
            </option>
            <option value="all">
              {t("整个空间的纳入项", "All included documents")} ·{" "}
              {included.length}
            </option>
          </select>
        </label>
        {range === "one" ? (
          <label>
            {t("试切文档", "Document")}
            <select
              value={current?.path ?? ""}
              onChange={(e) => onSelect(e.target.value)}
            >
              {documents.map((d) => (
                <option key={d.path} value={d.path}>
                  {d.title}
                  {!d.included ? t("（未纳入）", " (not included)") : ""}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="sm-field-note">
            {t("本次检查", "Documents to check")} · {targets.length}
            <small>
              {t(
                "批量处理只包含已明确纳入的 JSON，其他 JSON 仍跳过。",
                "Only explicitly included JSON files participate in batch updates.",
              )}
            </small>
          </div>
        )}
        <label>
          {t("切片方式", "Strategy")}
          <select
            value={strategy}
            onChange={(e) => setStrategy(e.target.value as Strategy)}
          >
            {(
              ["keep", "auto", "section", "paragraph", "length"] as Strategy[]
            ).map((v) => (
              <option value={v} key={v}>
                {strategyLabel(v)}
              </option>
            ))}
          </select>
        </label>
        {strategy === "keep" ? (
          <div className="sm-field-note">
            {t("沿用每篇文档的已有配置", "Retain each document’s rules")}
            <small>
              {t(
                "缺少索引时使用自动切分。",
                "Use automatic splitting for missing indexes.",
              )}
            </small>
          </div>
        ) : (
          <label>
            {t("每片字符上限", "Character limit per chunk")}
            <input
              type="number"
              min={128}
              max={12000}
              step={1}
              value={length}
              aria-invalid={!allowed}
              onChange={(e) => setLength(e.target.value)}
            />
            <small>
              {t("可设 128–12,000 的整数。", "Integer between 128 and 12,000.")}
            </small>
          </label>
        )}
      </div>
      {range === "one" && single && !single.included && (
        <p className="sm-warning">
          {t(
            "该文档默认跳过。确认更新后会显式纳入本空间索引。",
            "This document is normally skipped. Applying will explicitly include it in the index.",
          )}
        </p>
      )}
      {range !== "one" && (
        <small>
          {t(
            "单次最多 2,000 篇、30 MB。如果有文档无法读取，先缩小范围后重试。",
            "Up to 2,000 documents and 30 MB. Narrow the scope if a document is unreadable.",
          )}
        </small>
      )}
      {reset ? (
        <p className="sm-warning">
          {t(
            "本次自动切分将移除此文档的手动边界和排除规则。",
            "Automatic splitting will clear manual boundaries and exclusions on this document.",
          )}
        </p>
      ) : (
        <p>
          {t(
            "批量重切保留已有的手动调整。要清除某篇的手动边界和排除规则，请选单篇并使用自动切分。",
            "Batch splitting preserves manual edits. To clear a document’s boundaries and exclusions, choose that document and Automatic.",
          )}
        </p>
      )}
      {!targets.length && (
        <p role="status">
          {t("当前范围没有待处理的文档。", "No documents in this scope.")}
        </p>
      )}
      <div className="sm-note">
        <ShieldCheck size={15} />
        {t(
          "预览使用本机已保存的正文，不读取编辑器内未保存的草稿，不调用模型。",
          "Uses saved local text. Unsaved drafts are not included. No model calls.",
        )}
      </div>
      <div className="sm-row">
        <button
          className="sm-btn sm-primary"
          disabled={busy || !valid}
          onClick={review}
        >
          <FlaskConical size={16} />
          {t("预览更新范围", "Preview changes")}
        </button>
      </div>
    </div>
  );
}
