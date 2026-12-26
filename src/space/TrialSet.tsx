import QuestionPreview, { parseQuestion } from "../knowledge/QuestionPreview";
import { useEffect, useRef, useState } from "react";
import { translate as t } from "../i18n";
import {
  chunkApi,
  type PlanDocument,
  type PreviewHit,
  type Strategy,
} from "./chunkApi";

export function questions(text: string) {
  return [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ].map((line) => {
    const {question, expected} = parseQuestion(line);
    return {q: question, expected};
  });
}
type Score = {
  q: string;
  expected: string;
  elapsed: number;
  report: Pick<
    PlanDocument,
    | "currentHits"
    | "proposedHits"
    | "before"
    | "after"
    | "reusedVectors"
    | "unmatched"
  >;
};
export function position(hits: PreviewHit[] | undefined, needle: string) {
  const i =
    hits?.findIndex((h) =>
      h.quote.toLowerCase().includes(needle.toLowerCase()),
    ) ?? -1;
  return i < 0 ? 0 : i + 1;
}
export default function TrialSet({
  root,
  path,
  recipe,
  limit,
  disabled,
}: {
  root: string;
  path: string;
  recipe: Strategy;
  limit: number;
  disabled: boolean;
}) {
  const key = "inkstone:trial-set:" + JSON.stringify([root, path]);
  const [text, edit] = useState(() => {
      try {
        return localStorage.getItem(key) ?? "";
      } catch {
        return "";
      }
    }),
    [rows, fill] = useState<Score[]>([]),
    [busy, setBusy] = useState(false),
    [message, say] = useState("");
  const generation = useRef(0);
  useEffect(() => {
    fill([]);
    setBusy(false);
    say("");
    return () => {
      generation.current++;
    };
  }, [key, text, recipe, limit]);
  const list = questions(text);
  const valid =
    list.length > 0 &&
    list.length <= 40 &&
    list.every(
      (v) => v.q.length > 0 && v.q.length <= 120 && v.expected.length <= 120,
    );
  function store(remove = false) {
    try {
      if (remove) {
        localStorage.removeItem(key);
        edit("");
        fill([]);
      } else {
        localStorage.setItem(key, text);
        say(t("已在此设备保存问题", "Questions saved on this device"));
      }
    } catch {
      say(t("无法保存，请检查本机存储。", "Local storage is unavailable."));
    }
  }
  async function run() {
    const current = ++generation.current;
    fill([]);
    setBusy(true);
    say("");
    try {
      for (const { q, expected } of list) {
        const start = performance.now();
        const plan = await chunkApi.plan({
          root,
          paths: [path],
          strategy: recipe,
          maxChars: limit,
          previewQuery: q,
        });
        if (current !== generation.current) return;
        const {
          currentHits,
          proposedHits,
          before,
          after,
          reusedVectors,
          unmatched,
        } = plan.documents[0];
        const elapsed = Math.round(performance.now() - start);
        fill((prev) => [
          ...prev,
          {
            q,
            expected,
            elapsed,
            report: {
              currentHits,
              proposedHits,
              before,
              after,
              reusedVectors,
              unmatched,
            },
          },
        ]);
      }
    } catch (e) {
      if (current === generation.current) say(String(e));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  const rated = rows.filter((r) => r.expected);
  const score = (k: "currentHits" | "proposedHits") =>
    rated.filter((r) => position(r.report[k], r.expected) > 0).length;
  const first = rows[0]?.report;
  return (
    <details className="sm-question-set">
      <summary>
        {t("批量试搜 · 问题集", "Compare a question set")} · {list.length}/40
      </summary>
      <p>
        {t(
          "每行一题，可在竖线后写预期短语。仅对比前五条摘录，摘录不含短语不等于原文中没有。保存仅保留此设备、此文档的问题和短语。",
          "One question per line. Add | followed by an expected phrase. Tests only the five preview quotations, not the whole source. Saves prompts and phrases on this device for this note.",
        )}
      </p>
      <textarea
        rows={3}
        aria-label={t("试搜问题集", "Test questions")}
        disabled={busy}
        value={text}
        onChange={(e) => edit(e.target.value)}
        placeholder={t(
          "新馆的开放时间？ | 十一点",
          "When is the museum open? | 11 am",
        )}
      />
      <QuestionPreview rows={list.slice(0,40).map(({q,expected}) => ({question:q,expected}))}/>
      <div className="sm-row">
        {busy ? (
          <button
            type="button"
            className="sm-btn"
            onClick={() => {
              generation.current++;
              setBusy(false);
            }}
          >
            {t("停止", "Stop")}
          </button>
        ) : (
          <button
            className="sm-btn"
            disabled={!valid || disabled}
            type="button"
            onClick={() => void run()}
          >
            {t("本机对比", "Compare locally")}
          </button>
        )}
        <button
          type="button"
          className="sm-btn"
          disabled={!valid || busy}
          onClick={() => store()}
        >
          {t("保存问题集", "Save questions")}
        </button>
        <button
          type="button"
          className="sm-btn"
          disabled={busy}
          onClick={() => store(true)}
        >
          {t("清除问题集", "Clear questions")}
        </button>
      </div>
      {!valid && !!text && (
        <small>
          {t(
            "最多 40 题，每题和预期短语各限 120 字。",
            "Up to 40 questions with 120 characters per question or phrase.",
          )}
        </small>
      )}
      <div role="status">
        {message}
        {!!first && (
          <p>
            {rows.length}/{list.length} ·{" "}
            {rows.reduce((n, row) => n + row.elapsed, 0)} ms ·{" "}
            {t("切片", "Chunks")} {first.before} → {first.after} ·{" "}
            {t("可复用向量", "Reusable vectors")} {first.reusedVectors}
            {!!rated.length && (
              <>
                {" "}
                · {t("预期短语命中", "Phrase matches")} {score("currentHits")}/
                {rated.length} → {score("proposedHits")}/{rated.length}
              </>
            )}
            {first.unmatched && t(" · 标识符未匹配", " · Delimiter not found")}
          </p>
        )}
      </div>
      {rows.map(({ q, expected, report, elapsed }, i) => (
        <details key={i}>
          <summary>
            {q} ·{" "}
            {expected
              ? t("预期摘录排名", "Expected rank")
              : t("摘录数", "Matches")}{" "}
            {(["currentHits", "proposedHits"] as const)
              .map((k) =>
                expected
                  ? position(report[k], expected) || "—"
                  : (report[k]?.length ?? 0),
              )
              .join(" → ")}{" "}
            · {elapsed} ms
          </summary>
          {expected && (
            <p>
              {t("预期", "Expected")} · {expected}
            </p>
          )}
          {(["currentHits", "proposedHits"] as const).map((k, j) => (
            <div key={k}>
              <strong>
                {j ? t("候选", "Candidate") : t("当前", "Current")}
              </strong>
              {report[k]?.map((h) => (
                <p key={h.index}>
                  L{h.startLine}–{h.endLine}　{h.quote}
                </p>
              ))}
            </div>
          ))}
        </details>
      ))}
    </details>
  );
}
