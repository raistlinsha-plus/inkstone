import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import ModalDialog from "../ModalDialog";
import { systemMessage, translate as t } from "../i18n";
import type { SearchResult } from "../types";
import { measureText, paragraphs, replaceRange } from "./answerRevision";
import { literalPassage, type PassageSelection } from "./passageSelection";
import type { AnswerRecord } from "./ConversationPanel";
import "./answer-followup.css";

export interface RevisionProvider {
  model: string;
  baseUrl: string;
}
type FollowupProps = {
  record: AnswerRecord;
  provider?: RevisionProvider;
  selection: () => PassageSelection;
  sources: (SearchResult | undefined)[];
  onSave: (text: string) => void;
  onInspect: (source: SearchResult) => void;
  onVerify?: (claim: string) => void;
  disabled: boolean;
};

export function AnswerFollowup(props: FollowupProps) {
  const [open, setOpen] = useState<"edit" | "check">();
  const [selected, setSelected] = useState<PassageSelection>({ text: "" });
  const { record, disabled } = props;
  const edit =
    record.trace?.route === "direct" &&
    !record.memory?.history &&
    !record.sources.length &&
    !record.externalSources?.length &&
    !!props.provider;
  if (
    !record.complete ||
    !record.text.trim() ||
    (!edit && !props.sources.some(Boolean))
  )
    return null;
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setSelected(props.selection());
          setOpen(edit ? "edit" : "check");
        }}
      >
        {edit
          ? t("定向改写", "Revise a passage")
          : t("核对这句话", "Check a claim")}
      </button>
      {open &&
        createPortal(
          <FollowupDialog
            {...props}
            mode={open}
            selected={selected}
            close={() => setOpen(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

function FollowupDialog({
  record,
  mode,
  selected,
  provider,
  sources,
  onSave,
  onInspect,
  onVerify,
  close,
}: FollowupProps & {
  mode: "edit" | "check";
  selected: PassageSelection;
  close: () => void;
}) {
  const ranges = paragraphs(record.text);
  const exact = selected.source === record.text ? selected.range : undefined;
  const [index, setIndex] = useState(exact ? -1 : -2);
  const [openingText] = useState(record.text);
  const [invalidated, setInvalidated] = useState(false);
  const stale = invalidated || openingText !== record.text;
  useEffect(() => {
    if (openingText !== record.text) setInvalidated(true);
  }, [openingText, record.text]);
  const range = index === -1 ? exact : ranges[index];
  const passage =
    index === -1 && exact
      ? selected.text
      : range
        ? record.text.slice(range.start, range.end)
        : "";
  const [instruction, setInstruction] = useState("");
  const [limit, setLimit] = useState("");
  const [revision, setRevision] = useState<string>();
  const [claim, setClaim] = useState(
    (
      (selected.insideAnswer && selected.text) ||
      record.text.match(/^[^\n。！？.!?]+[。！？.!?]?/u)?.[0] ||
      record.text
    ).slice(0, 420),
  );
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const revised =
    revision === undefined || !range || stale
      ? undefined
      : replaceRange(
          record.text,
          range,
          index === -1 ? literalPassage(revision) : revision,
        );
  const multilineInline =
    index === -1 && selected.inline && /[\r\n]/.test(revision ?? "");
  const count = measureText(revision ?? passage);
  const trimmed = claim.trim();
  const normalize = (value: string) =>
    value
      .replace(/\[\d+\]/g, "")
      .replace(/\s+/g, "")
      .trim();
  const needle = normalize(trimmed);
  const matches = sources.some(
    (source) => source && needle && normalize(source.text).includes(needle),
  );
  const flags = (record.citationChecks ?? []).filter((check) => {
    const text = normalize(check.excerpt);
    return needle && text && (text.includes(needle) || needle.includes(text));
  });
  const title =
    mode === "edit"
      ? t("定向改写", "Revise a passage")
      : t("核对这句话", "Check a claim");
  async function revise() {
    if (!provider || !range || stale || pending.current || !passage.trim())
      return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const text = await invoke<string>("assistant_revise_passage", {
        passage,
        instruction: instruction.trim(),
        maxChars: limit ? Number(limit) : null,
        ...provider,
      });
      setRevision(text);
    } catch (cause) {
      setError(systemMessage(String(cause)));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <ModalDialog
      label={title}
      className="answer-followup"
      onClose={close}
      busy={busy}
    >
      <h2>{title}</h2>
      {stale && mode === "edit" ? (
        <>
          <p role="alert">
            {t(
              "回答已变化，请重新打开并核对当前回答。",
              "This answer changed. Reopen the tool to review the current answer.",
            )}
          </p>
          <button onClick={close}>{t("关闭", "Close")}</button>
        </>
      ) : mode === "edit" ? (
        <>
          <label>
            {t("改哪一段", "Passage to edit")}
            <select
              value={index}
              disabled={busy}
              onChange={(e) => {
                setIndex(Number(e.target.value));
                setRevision(undefined);
              }}
            >
              {!exact && (
                <option disabled value={-2}>
                  {t("请选择要改写的段落", "Choose a passage to revise")}
                </option>
              )}
              {exact && (
                <option value={-1}>{t("选中的原文", "Selected text")}</option>
              )}
              {ranges.map((r, i) => (
                <option key={r.start} value={i}>
                  {i + 1} ·{" "}
                  {record.text.slice(r.start, Math.min(r.start + 42, r.end))}
                </option>
              ))}
            </select>
          </label>
          {index === -2 && selected.text && (
            <>
              <p role="status">
                {t(
                  "这段选区无法完整定位，请重新选一段。",
                  "This selection could not be located. Choose a passage or select the text again.",
                )}
              </p>
              <blockquote>{selected.text}</blockquote>
            </>
          )}
          {range && <blockquote>{passage}</blockquote>}
          <label>
            {t("改写要求", "Revision instructions")}
            <textarea
              value={instruction}
              maxLength={1500}
              disabled={busy}
              onChange={(e) => {
                setInstruction(e.target.value);
                setRevision(undefined);
              }}
              placeholder={t(
                "例如：写给供应商，保留日期和落款",
                "For example, address the supplier and keep the dates",
              )}
            />
          </label>
          <label>
            {t(
              "这一段的字数上限（选填）",
              "Maximum characters for this passage (optional)",
            )}
            <input
              type="number"
              min="1"
              max="12000"
              step="1"
              value={limit}
              disabled={busy}
              onChange={(e) => {
                setLimit(e.target.value);
                setRevision(undefined);
              }}
            />
          </label>
          <small>
            {t(
              "发送所选文字和改写要求至",
              "Send the selected passage and instructions to",
            )}{" "}
            {provider?.model} · {provider?.baseUrl}
          </small>
          {revised !== undefined && (
            <>
              <label>
                {t("改后选段，可继续编辑", "Revised passage, editable")}
                <textarea
                  value={revision}
                  onChange={(e) => setRevision(e.target.value)}
                />
              </label>
              <p role="status">
                {t(
                  `选段 ${count.chars} 字符 · ${count.sentences} 句`,
                  `Passage: ${count.chars} characters · ${count.sentences} sentences`,
                )}
                {limit &&
                  count.chars > Number(limit) &&
                  t(" · 超出上限", " · exceeds the limit")}
              </p>
              {multilineInline && (
                <p role="alert">
                  {t(
                    "请将这段行内改稿整理成一行后保存。",
                    "Keep this inline revision on one line before saving.",
                  )}
                </p>
              )}
              <details>
                <summary>{t("预览完整稿", "Preview the full draft")}</summary>
                <pre>{revised}</pre>
              </details>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="modal-actions">
            <button disabled={busy} onClick={close}>
              {t("关闭", "Close")}
            </button>
            <button
              disabled={
                busy ||
                !range ||
                !passage.trim() ||
                !instruction.trim() ||
                Array.from(passage).length > 12000 ||
                (!!limit &&
                  (!Number.isInteger(+limit) || +limit < 1 || +limit > 12000))
              }
              onClick={revise}
            >
              {busy
                ? t("正在改写…", "Revising…")
                : t("生成改稿", "Generate revision")}
            </button>
            {revised !== undefined && (
              <button
                className="primary"
                disabled={
                  busy ||
                  multilineInline ||
                  !revision?.trim() ||
                  (!!limit && count.chars > +limit)
                }
                onClick={() => {
                  close();
                  onSave(revised);
                }}
              >
                {t("保存完整稿…", "Save full draft…")}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <label>
            {t("待核对的说法", "Claim to check")}
            <textarea
              value={claim}
              maxLength={420}
              onChange={(e) => setClaim(e.target.value)}
            />
          </label>
          <p role="status">
            {!needle
              ? t("选取或输入一句话。", "Select or enter a claim.")
              : flags.some((f) => f.status === "conflict")
                ? t(
                    "上轮核对发现与引文不一致。",
                    "The previous check found a conflict.",
                  )
                : matches
                  ? t(
                      "上轮摘录中有相同文字。请结合前后文核对。",
                      "The previous excerpts contain these words. Check their context.",
                    )
                  : t(
                      "上轮摘录中未找到逐字匹配。可对照原文，或按当前资料重新追问。",
                      "No verbatim match in the previous excerpts. Read the source or ask again using your current sources.",
                    )}
          </p>
          {sources.map(
            (source, i) =>
              source && (
                <details
                  key={i}
                  open={!!needle && normalize(source.text).includes(needle)}
                >
                  <summary>
                    [{i + 1}] {source.title || source.path || source.heading}
                  </summary>
                  <blockquote>{source.text}</blockquote>
                  <button
                    onClick={() => {
                      close();
                      onInspect(source);
                    }}
                  >
                    {t("查看来源", "View source")}
                  </button>
                </details>
              ),
          )}
          <div className="modal-actions">
            <button onClick={close}>{t("关闭", "Close")}</button>
            {onVerify && (
              <button
                className="primary"
                disabled={!needle}
                onClick={() => {
                  close();
                  onVerify(trimmed);
                }}
              >
                {t("按当前资料追问…", "Ask using current sources…")}
              </button>
            )}
          </div>
        </>
      )}
    </ModalDialog>
  );
}
