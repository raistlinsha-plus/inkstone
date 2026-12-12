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
};

export function draftSources(
  citations: (SearchResult | undefined)[],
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
    const excerpt = Array.from(source.text.trim()).slice(0, 420).join("");
    return [{ number: i + 1, source, excerpt }];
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

export function EvidencePicker({
  text,
  sources,
  saving,
  error,
  close,
  begin,
}: {
  text: string;
  sources: DraftSource[];
  saving: boolean;
  error: string;
  close: () => void;
  begin: (text: string, selection: number[]) => void;
}) {
  const paragraphs = text.split(/\n\s*\n/u).filter((p) => p.trim());
  const [chosen, choose] = useState<number[]>([]);
  const [verified, verify] = useState<number[]>([]);
  const toggle = (items: number[], i: number) =>
    items.includes(i)
      ? items.filter((v) => v !== i)
      : [...items, i].sort((a, b) => a - b);
  const body = chosen
    .map((i) => paragraphs[i])
    .join("\n\n")
    .replace(/\[(\d+)\](?!\()/g, (_, raw) => {
      const pos = verified.indexOf(Number(raw));
      return pos >= 0 ? "[" + (pos + 1) + "]" : "";
    })
    .trim();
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
              onChange={() => choose(toggle(chosen, i))}
            />
            <span>{p}</span>
          </label>
        ))}
      </fieldset>
      <fieldset disabled={saving}>
        <legend>
          {t("勾选已核对的来源原句", "Select the source excerpts you verified")}
        </legend>
        {sources.map(({ number, source, excerpt }) => (
          <label key={number}>
            <input
              type="checkbox"
              checked={verified.includes(number)}
              onChange={() => verify(toggle(verified, number))}
            />
            <span>
              <strong>
                [{number}] {source.title || source.path}
              </strong>
              <small>
                {t("第", "Lines ")} {source.startLine}–{source.endLine} ·{" "}
                {source.hash.slice(0, 8)}
              </small>
              {excerpt}
            </span>
          </label>
        ))}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button disabled={saving} onClick={close}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="primary"
          disabled={
            saving ||
            !body ||
            !verified.length ||
            Array.from(body).length > 12000
          }
          onClick={() => begin(body, verified)}
        >
          {t("创建本机草稿", "Create local draft")}
        </button>
      </footer>
    </ModalDialog>
  );
}
