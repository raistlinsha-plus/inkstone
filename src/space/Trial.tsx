import { useState } from "react";
import { FlaskConical, ShieldCheck } from "lucide-react";
import { translate as t } from "../i18n";
import type { Change, SpaceDocument, Strategy } from "./chunkApi";
import { strategyLabel } from "./state";
import "./policies.css";
import TrialSet from "./TrialSet";
import { NewDocumentRule } from "./NewDocumentRule";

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
  const [levels, setLevels] = useState("123456");
  const [marker, setMarker] = useState("【通知】");
  const [placement, setPlacement] = useState("next");
  const [matching, setMatching] = useState("line");
  const [overlap, setOverlap] = useState("0");
  const [query, setQuery] = useState("");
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
  const policyValid =
    (strategy === "keep" || allowed) &&
    (strategy !== "marker" ||
      (!!marker.trim() && !/[\x00-\x1F\x7F]/.test(marker))) &&
    (strategy !== "section" || !!levels) &&
    (strategy !== "length" ||
      (+overlap >= 0 && Number.isInteger(+overlap) && +overlap <= +length / 2));
  const valid = targets.length > 0 && policyValid;
  const single =
    range !== "all" && targets.length === 1 ? targets[0] : undefined;
  const manual =
    single &&
    (single.excludedCount > 0 ||
      ["manual", "conflict"].includes(single.strategy ?? ""));
  const reset = !!manual && strategy === "auto";
  const recipe: Strategy =
    strategy === "section" && levels !== "123456"
      ? `heading2:${levels}`
      : strategy === "marker"
        ? `marker2:${matching}:${placement}:${marker}`
        : strategy === "length" && +overlap > 0
          ? `window2:${+overlap}`
          : strategy;
  const review = () => {
    if (!valid) return;
    onReview({
      kind: "preview",
      reset,
      request: {
        root,
        paths: range === "all" ? [] : targets.map((d) => d.path),
        strategy: recipe,
        ...(single && query.trim() ? { previewQuery: query.trim() } : {}),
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
              [
                "keep",
                "auto",
                "section",
                "marker",
                "paragraph",
                "length",
              ] as Strategy[]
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
                "首次建索引使用空间默认方案。",
                "First-time indexing uses the space default.",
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
      {strategy === "auto" && (
        <div className="sm-field-note">
          {t(
            "优先保留标题层级、问答对与围栏代码。短段在同一节内合并，长节按行与长度续切。",
            "Keeps headings, Q&A and code fences together where possible. Short paragraphs share a section.",
          )}
        </div>
      )}
      {strategy === "section" && (
        <fieldset className="sm-levels">
          <legend>{t("选择分节标题", "Split on heading levels")}</legend>
          {["1", "2", "3", "4", "5", "6"].map((v) => (
            <button
              type="button"
              key={v}
              className="sm-btn"
              aria-pressed={levels.includes(v)}
              onClick={() =>
                setLevels(
                  levels.includes(v)
                    ? levels.replace(v, "")
                    : (levels + v).split("").sort().join(""),
                )
              }
            >
              H{v}
            </button>
          ))}
          <small>
            {levels
              ? t(
                  "保留引言与同名章节，超长部分按长度续切。",
                  "Intro and duplicate headings are kept. Long sections are split again.",
                )
              : t("至少选择一级标题。", "Choose at least one level.")}
          </small>
        </fieldset>
      )}
      {strategy === "marker" && (
        <div className="sm-grid">
          <label>
            {t("标识符", "Delimiter")}
            <input
              type="text"
              value={marker}
              maxLength={80}
              placeholder="【通知】"
              onChange={(e) => setMarker(e.target.value)}
            />
          </label>
          <label>
            {t("匹配位置", "Match position")}
            <select
              value={matching}
              onChange={(e) => setMatching(e.target.value)}
            >
              <option value="line">{t("独占一行", "Whole line")}</option>
              <option value="prefix">{t("行首", "Line start")}</option>
              <option value="literal">{t("文中任意位置", "Anywhere")}</option>
            </select>
          </label>
          <label>
            {t("标识符归属", "Keep delimiter")}
            <select
              value={placement}
              onChange={(e) => setPlacement(e.target.value)}
            >
              <option value="next">
                {t("下一片开头", "Start of next chunk")}
              </option>
              <option value="prev">
                {t("上一片末尾", "End of previous chunk")}
              </option>
              <option value="skip">
                {t("仅作为边界", "Remove from chunks")}
              </option>
            </select>
          </label>
          <div className="sm-field-note">
            {t(
              "按原文匹配，忽略围栏代码中的标记。零命中保留原策略，另示按段落试切结果。",
              "Literal match outside fenced code. No matches preserves existing rules and previews paragraphs.",
            )}
          </div>
        </div>
      )}
      {strategy === "length" && (
        <label className="sm-preview-query">
          {t("重叠字符数", "Overlap in characters")}
          <input
            type="number"
            value={overlap}
            min={0}
            max={Math.floor(+length / 2)}
            onChange={(e) => setOverlap(e.target.value)}
          />
          <small>
            {t(
              "最多为每片长度的一半。字符数与模型 token 数不同，手动排除前请将重叠设为 0。",
              "At most half the chunk size, measured in characters, not tokens. Use zero for manual exclusions.",
            )}
          </small>
        </label>
      )}
      {single && (
        <label className="sm-preview-query">
          {t("对比试搜（可选）", "Compare local matches (optional)")}
          <input
            type="search"
            maxLength={120}
            placeholder={t("例如，周日几点开门？", "When do the doors open?")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <small>
            {t(
              "在本机按原句和相邻字词匹配，查看当前与新方案各自的前 5 项。",
              "Ranks the top five per layout locally using literal phrases and character pairs.",
            )}
          </small>
        </label>
      )}
      {single?.included && (
        <TrialSet
          key={JSON.stringify([root, single.path])}
          root={root}
          path={single.path}
          recipe={recipe}
          limit={strategy === "keep" ? 1600 : +length}
          disabled={busy || !valid}
        />
      )}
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
            "单次最多 2,000 篇、32 MiB。如果有文档无法读取，先缩小范围后重试。",
            "Up to 2,000 documents and 32 MiB. Narrow the scope if a document is unreadable.",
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
      <NewDocumentRule
        key={root}
        root={root}
        strategy={recipe}
        limit={+length}
        busy={busy}
        valid={policyValid}
      />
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
