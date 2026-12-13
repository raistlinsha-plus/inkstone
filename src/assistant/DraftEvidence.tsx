import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import ModalDialog from "../ModalDialog";
import { translate as t } from "../i18n";
import type { SearchResult } from "../types";
import { documentCitation } from "./sourceDisplay";

export type DraftSource = {
  number: number;
  source: SearchResult;
  excerpt: string;
  flagged?: boolean;
};

export function draftSources(
  citations: (SearchResult | undefined)[],
  checks: { citations: number[] }[] = [],
): DraftSource[] {
  return citations.flatMap((item, i) => {
    const source = item?.external ? documentCitation(item.external, "") : item;
    if (
      i >= 128 ||
      !source?.documentId ||
      !/^[a-f0-9]{64}$/.test(source.hash) ||
      !source.text.trim()
    )
      return [];
    const excerpt = source.text.trim();
    return [{ number: i + 1, source, excerpt, flagged: checks.some(c => c.citations.includes(i + 1)) }];
  });
}

export async function checkDraftSources(sources: DraftSource[]) {
  const documents = new Map<
    string,
    Promise<{ hash: string; lines: number; archived?: boolean } | null>
  >();
  for (const { source } of sources) {
    const id = source.documentId!;
    if (!documents.has(id))
      documents.set(id, invoke("library_answer_source", { documentId: id }));
  }
  await Promise.all(
    sources.map(async ({ source }) => {
      const current = await documents.get(source.documentId!);
      if (
        !current ||
        current.archived ||
        current.hash !== source.hash ||
        current.lines < source.endLine
      )
        throw Error(
          t(
            "来源已变化或不可用。已有草稿仍可另存，请从当前文档重新提问后再生成。",
            "The source changed or is unavailable. You can save this draft and ask again using the current document.",
          ),
        );
    }),
  );
}

// These offsets and citation rules are also checked against the stored answer
// by the native draft writer. Links such as [1](file.md) are ordinary Markdown.
export function answerPassages(text: string) {
  return text.replace(/\r\n/g, "\n").split(/\n(?:[ \t]*\n)+/u).filter(p => p.trim());
}
function remap(text: string, lookup: (n: number) => string) {
  return text.replace(/\[([0-9]+)\](?!\()/g, (_, raw) => lookup(Number(raw)));
}
export function citationIds(text: string) {
  const ids = new Set<number>();
  remap(text, n => { ids.add(n); return ""; });
  return [...ids].sort((a, b) => a - b);
}
export function plainBody(text: string) {
  return remap(text, () => "").trim();
}
export function boundBody(text: string, refs: number[]) {
  return remap(text, n => "[" + (refs.indexOf(n) + 1) + "]").trim();
}

export function EvidencePicker({
  text, sources, saving, error, close, begin,
}: {
  text: string;
  sources: DraftSource[];
  saving: boolean;
  error: string;
  close: () => void;
  begin: (text: string, selection: number[], origin: number[]) => void;
}) {
  const paragraphs = answerPassages(text);
  const [chosen, choose] = useState<number[]>([]);
  const [verified, verify] = useState<number[]>([]);
  const toggle = (items: number[], i: number) =>
    items.includes(i)
      ? items.filter(v => v !== i)
      : [...items, i].sort((a, b) => a - b);
  const selected = chosen.map(i => paragraphs[i]);
  const passage = selected.join("\n\n");
  const refs = citationIds(passage);
  const required = sources.filter(item => refs.includes(item.number));
  const incomplete = required.length !== refs.length || selected.some(p => !citationIds(p).length);
  const conflict = required.some(item => item.flagged);
  const body = boundBody(passage, refs);
  const plain = plainBody(passage);
  const canCreate = !!body && refs.length > 0 && !incomplete && !conflict &&
    refs.every(n => verified.includes(n)) && Array.from(body).length <= 12000;
  return (
    <ModalDialog
      label={t("基于回答起草", "Draft from answer")}
      onClose={close}
      busy={saving}
      className="draft-evidence"
    >
      <h2>{t("基于回答起草", "Draft from answer")}</h2>
      <fieldset disabled={saving}>
        <legend>{t("选用回答中的段落", "Select answer passages")}</legend>
        {paragraphs.map((p, i) => (
          <label key={i}>
            <input
              type="checkbox"
              checked={chosen.includes(i)}
              onChange={() => {
                choose(toggle(chosen, i));
                verify([]);
              }}
            />
            <span>{p}</span>
          </label>
        ))}
      </fieldset>
      <fieldset disabled={saving}>
        <legend>{t("核对所选段落的原句", "Check the cited excerpts")}</legend>
        <p aria-live="polite">
          {!chosen.length
            ? t("选择段落后，这里只显示它引用的原句。", "Select a passage to see its cited excerpts.")
            : incomplete
              ? t("有段落未引用可用的本地原句。可调整段落或起草普通文稿。", "Some passages lack a local citation. Adjust the selection or start a plain draft.")
              : conflict
                ? t("有引文存在冲突或尚未核实。请重新查证，或先按普通文稿起草。", "A citation conflicts or is unverified. Check the source or start a plain draft.")
                : t("逐条确认时间、人物和条件。修改段落后请重新核对。", "Check dates, people and conditions. Review again when changing passages.")}
        </p>
        {required.map(({ number, source, excerpt, flagged }) => (
          <label key={number}>
            <input
              type="checkbox"
              disabled={flagged || incomplete}
              checked={verified.includes(number)}
              onChange={() => verify(toggle(verified, number))}
            />
            <span>
              <strong>[{number}] {source.title || source.path}</strong>
              <small>
                {t("第", "Lines ")} {source.startLine}–{source.endLine} ·{" "}
                {flagged ? t("待重新查证", "Check again") : t("对应稿件", "Draft citation")} [{refs.indexOf(number) + 1}]
              </small>
              {excerpt}
            </span>
          </label>
        ))}
      </fieldset>
      {Array.from(body).length > 12000 && <p role="alert">{t("请选择不超过 12,000 字的段落。","Select up to 12,000 characters.")}</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button disabled={saving} onClick={close}>{t("取消", "Cancel")}</button>
        <button disabled={saving || !plain || Array.from(plain).length > 12000}
          onClick={() => begin(plain, [], chosen)}>
          {t("普通草稿 · 不带引文", "Plain draft without citations")}
        </button>
        <button className="primary" disabled={saving || !canCreate}
          onClick={() => begin(body, refs, chosen)}>
          {t("创建本机草稿", "Create local draft")}
        </button>
      </footer>
    </ModalDialog>
  );
}
