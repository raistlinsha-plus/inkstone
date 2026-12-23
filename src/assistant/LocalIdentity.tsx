import { useEffect, useRef, useState } from "react";
import { translate as t } from "../i18n";
import { invoke } from "../platform/ipc";
import type { ChatResponse, SearchResult } from "../types";
import { answerCitations } from "./sourceDisplay";
import Answer from "../Answer";

// A typed choice is deliberately outside the saved answer, its transfer
// actions and its citation list. The server reopens the original turn.
export default function LocalIdentity({
  conversationId,
  candidateId,
  general,
  rows,
  onOpen,
}: {
  conversationId: string;
  candidateId: string;
  general: boolean;
  rows: SearchResult[];
  onOpen: (
    row: SearchResult,
    choices: SearchResult[],
    trigger?: HTMLButtonElement,
  ) => void;
}) {
  const [selection, select] = useState<number>();
  const [result, show] = useState<ChatResponse | "error">();
  const serial = useRef(0);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  async function choose(index: number) {
    const token = ++serial.current;
    show(undefined);
    select(index);
    try {
      const answer = await invoke("local_lookup_choose", {
        conversationId,
        candidateId,
        general,
        index,
      });
      if (serial.current !== token) return;
      show(answer?.finishReason === "stop" ? answer : "error");
    } catch {
      if (serial.current === token) show("error");
    }
  }
  const answer = result && result !== "error" ? result : undefined;
  const citations = answer
    ? answerCitations(answer.sources, answer.externalSources ?? []).filter(
        (r): r is SearchResult => !!r,
      )
    : [];
  const busy = selection !== undefined && !result;
  return (
    <aside
      className="lookup-choice"
      aria-label={t("仅本次选择人员", "Choose for this question only")}
    >
      <strong>{t("按哪份人员资料回答？", "Which record should I use?")}</strong>
      <div ref={controls}>
        {rows.slice(1).map((row, i) => (
          <button
            type="button"
            key={i}
            disabled={busy}
            aria-pressed={selection === i + 1}
            onClick={() => void choose(i + 1)}
          >
            <span>{row.text.split("\n")[0].replace(/^#+\s*/, "")}</span>
            <small>{row.title || row.path}</small>
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {busy && t("正在核对原文…", "Checking the original notes…")}
        {result === "error" &&
          t(
            "无法核实所选资料。请核对原文后重新提问。",
            "This selection could not be verified. Check the notes and ask again.",
          )}
        {answer && (
          <Answer
            text={answer.text}
            sources={answer.sources}
            externalSources={answer.externalSources}
            viewKey={candidateId + "-preview"}
            onOpen={(source, trigger) => onOpen(source, citations, trigger)}
          />
        )}
      </div>
      <small>
        {t(
          "仅此预览，不合并人员。复制或保存仍使用原回答。",
          "Preview only. Records stay separate. Copy and save use the original reply.",
        )}
      </small>
      {selection !== undefined && (
        <button
          className="lookup-save"
          type="button"
          onClick={() => {
            serial.current++;
            select(undefined);
            show(undefined);
            requestAnimationFrame(() =>
              controls.current
                ?.querySelectorAll("button")
                [selection - 1]?.focus(),
            );
          }}
        >
          {busy ? t("取消", "Cancel") : t("收起预览", "Dismiss preview")}
        </button>
      )}
    </aside>
  );
}
