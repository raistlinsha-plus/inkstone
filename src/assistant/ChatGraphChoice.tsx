import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import type { ChatResponse, SearchResult } from "../types";
import {
  ChooseSubject,
  type SubjectOption,
} from "../knowledge/graph/ChooseSubject";

type Resolution = {
  choices?: SubjectOption[];
  answer?: ChatResponse;
  unresolved?: string;
};

// Unresolved queries may have complete branches alongside missing links.
// Render only a local explanation, never fragments without their citations.
function explainGap(status: string | undefined) {
  switch (status) {
    case "conflict":
      return t(
        "相关记录有冲突，请先在知识图谱中核对原句。",
        "The records conflict. Review the source lines in Knowledge graph.",
      );
    case "partial":
      return t(
        "只能核实部分关系，请在知识图谱中检查缺少的依据。",
        "Only some links could be verified. Check the missing evidence in Knowledge graph.",
      );
    case "ambiguous":
    case "clarify":
      return t(
        "仍有多个可能匹配，请写明完整编号或日期再问。",
        "Several matches are still possible. Ask again with the full ID or date.",
      );
    default:
      return t(
        "这条记录缺少回答所需的依据，请核对来源或重选主体。",
        "This record lacks the evidence needed to answer. Check the sources or choose again.",
      );
  }
}

// Keep the user's choice transient. The saved turn remains an unresolved
// question. An answer here cannot silently become support for another turn.
export default function ChatGraphChoice({
  conversationId,
  candidateId,
  general,
  onOpen,
}: {
  conversationId: string;
  candidateId: string;
  general: boolean;
  onOpen: (
    source: SearchResult,
    choices: SearchResult[],
    trigger?: HTMLButtonElement,
  ) => void;
}) {
  const [result, show] = useState<Resolution>();
  const [busy, wait] = useState(true);
  const [chosen, setChosen] = useState("");
  const [error, fail] = useState(false);
  const id = useRef(0);
  function load(choice?: SubjectOption) {
    const call = ++id.current;
    wait(true);
    fail(false);
    setChosen(choice?.title ?? "");
    void invoke<Resolution>("graph_resolve_chat", {
      conversationId,
      candidateId,
      general,
      ...(choice && { choice: choice.key }),
    })
      .then((value) => {
        if (call === id.current) {
          show(value);
          wait(false);
        }
      })
      .catch(() => {
        if (call === id.current) {
          show(undefined);
          fail(true);
          wait(false);
        }
      });
  }
  useEffect(() => {
    const timer = window.setTimeout(() => load(), 0);
    return () => {
      window.clearTimeout(timer);
      id.current++;
    };
  }, []);
  function cancel() {
    id.current++;
    show(undefined);
    wait(false);
    fail(false);
    setChosen("");
  }
  if (result?.choices?.length)
    return (
      <ChooseSubject
        choices={result.choices}
        busy={busy}
        confirm={load}
        cancel={cancel}
      />
    );
  const { answer, unresolved } = result ?? {};
  return (
    <section className="kg-once-result" aria-live="polite">
      {busy ? (
        t("正在核对当前来源…", "Checking current sources…")
      ) : error ? (
        t(
          "当前问题或原文无法重新核对，请重新提问。",
          "Could not verify this question and its sources. Ask again.",
        )
      ) : answer || unresolved ? (
        <>
          <strong>
            {t("本次选自", "Selected for this question")} · {chosen}
          </strong>
          <span className="kg-once-line">
            {answer?.text ?? explainGap(unresolved)}
          </span>
          {answer?.sources.map((row, i) => (
            <button
              key={row.id}
              type="button"
              className="kg-once-source"
              onClick={(event) =>
                onOpen(row, answer.sources, event.currentTarget)
              }
            >
              [{i + 1}] {row.title || row.path} ·{" "}
              {t("第 " + row.startLine + " 行", "Line " + row.startLine)} ·{" "}
              {row.text}
            </button>
          ))}
          <small>
            {t(
              "只显示在这里，不会改写会话记录。",
              "This preview leaves the saved conversation unchanged.",
            )}
          </small>
        </>
      ) : null}
      {!busy && (
        <div className="kg-once-actions">
          {(answer || unresolved) && (
            <button type="button" onClick={cancel}>
              {t("收起", "Dismiss")}
            </button>
          )}
          <button type="button" onClick={() => load()}>
            {answer || unresolved
              ? t("重选主体", "Choose again")
              : t("查看同名记录", "Compare matches")}
          </button>
        </div>
      )}
    </section>
  );
}
