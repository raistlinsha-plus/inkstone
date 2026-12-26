import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import { translate as t, useLocale } from "../i18n";
import ModalDialog from "../ModalDialog";
import { recallCopy } from "./recallCopy";
import type { Card } from "./PersonalMemory";

type Row = {
  conversation: string;
  turn: string;
  candidate: string;
  created: string;
  question: string;
  answer: string;
  sources: string[];
  progress?: Card | null;
};
type Page = { rows: Row[]; more: boolean };
export type HistoryLink = {
  conversation: string;
  turn: string;
  candidate: string;
};
const excerpt = (value: string, n: number) =>
  Array.from(value).slice(0, n).join("") +
  (Array.from(value).length > n ? "…" : "");
function isGoal(text: string) {
  return /^(?:目标|目標|goal|objectif|objetivo|ziel|목표)\s*[:：]/iu.test(text);
}
function isNext(text: string) {
  return /^(?:待办|待辦|下一步|待确认|待確認|次の作業|다음 단계|next|next step|todo|à faire|siguiente paso|nächster schritt)\s*[:：]/iu.test(
    text,
  );
}

export function MemoryHistory({
  workspaceRoot,
  general,
  conversation,
  scope,
  used,
  close,
  open,
  attach,
  locked,
  initialQuery = "",
}: {
  initialQuery?: string;
  workspaceRoot?: string;
  general: boolean;
  conversation?: string;
  scope?: string | null;
  used?: Card;
  close: () => void;
  open?: (link: HistoryLink) => void;
  attach?: (card: Card) => void;
  locked: boolean;
}) {
  const { language } = useLocale();
  const label = (key: Parameters<typeof recallCopy>[1]) =>
    recallCopy(language, key);
  const [query, setQuery] = useState(initialQuery),
    [offset, setOffset] = useState(0),
    [here, setHere] = useState(!!conversation && !used && !initialQuery);
  const [page, setPage] = useState<Page>(),
    [error, setError] = useState("");
  const branch = here ? conversation : undefined;
  useEffect(() => {
    setPage(undefined);
    setError("");
    let current = true;
    const timer = setTimeout(
      () => {
        const input = {
          query,
          offset,
          scope: scope || null,
          conversation: branch,
          used: used ? { id: used.id, revision: used.revision } : undefined,
        };
        void invoke<Page>("assistant_recall", {
          workspaceRoot,
          general,
          input,
        }).then(
          (value) => {
            if (current) setPage(value);
          },
          (e) => {
            if (current) setError(String(e));
          },
        );
      },
      query ? 160 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [workspaceRoot, general, query, offset, branch, scope, used]);
  const rows = page?.rows ?? [];
  const title = label(used ? "used" : "search");
  const goal = rows.find((r) => isGoal(r.question));
  const next = rows.find((r) => isNext(r.question));
  const summary = [goal, next, rows[0]].filter(
    (r, i, list): r is Row => !!r && list.indexOf(r) === i,
  );
  const focus = (turn: string) =>
    document.getElementById("recall-" + turn)?.focus();
  return (
    <ModalDialog
      label={title}
      className="memory-dialog memory-history"
      onClose={close}
    >
      <div className="modal-heading">
        <h2>
          <BookOpen size={19} />
          {title}
        </h2>
        <button type="button" aria-label={t("关闭", "Close")} onClick={close}>
          <X size={16} />
        </button>
      </div>
      <p>{label("source")}</p>
      {used && <strong>{used.body}</strong>}
      <div className="recall-nav">
        {conversation && (
          <div className="memory-tools">
            {[true, false].map((local) => (
              <button
                key={String(local)}
                type="button"
                aria-pressed={local === here}
                onClick={() => {
                  setHere(local);
                  setOffset(0);
                }}
              >
                {local
                  ? label("branch")
                  : scope
                    ? t("本文", "This document")
                    : general
                      ? t("通用问答", "General chat")
                      : label("scope")}
              </button>
            ))}
          </div>
        )}
        <label className="recall-filter">
          <Search size={15} />
          <input
            type="search"
            data-autofocus
            maxLength={90}
            placeholder={label("placeholder")}
            aria-label={label("placeholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
          />
        </label>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !page ? (
        <p role="status">{label("waiting")}</p>
      ) : rows.length === 0 ? (
        <div role="status">{t("没有匹配的结果", "No matches")} · {branch ? label("branch") : t("各会话当前分支的问题、回答和资料名","Questions, answers and source names in each active branch")}
          {branch && <button type="button" onClick={() => {setHere(false);setOffset(0);}}>{t("扩大至所有讨论","Search across discussions")}</button>}
        </div>
      ) : (
        <div className="recall-results" key={[query, offset, branch].join("/")}>
          {branch && !query && !used && !offset && (
            <section className="recall-summary">
              <strong>{label("summary")}</strong>
              {summary.map((r) => (
                <button
                  type="button"
                  key={r.turn}
                  onClick={() => focus(r.turn)}
                >
                  <span>
                    {label(
                      isGoal(r.question)
                        ? "goal"
                        : isNext(r.question)
                          ? "next"
                          : "latest",
                    )}
                  </span>
                  <span>
                    {excerpt(r.question.replace(/^.{1,14}[:：]\s*/u, ""), 88)}
                  </span>
                </button>
              ))}
            </section>
          )}
          {rows.map((row) => (
            <article key={row.turn} id={"recall-" + row.turn} tabIndex={-1}>
              <small>{new Date(row.created).toLocaleString(language)}</small>
              <strong>{row.question}</strong>
              <details>
                <summary>
                  {label("reply")}
                  <span> · {excerpt(row.answer, 52)}</span>
                </summary>
                <p>{row.answer}</p>
              </details>
              {!!row.sources.length && <small>{row.sources.join(" · ")}</small>}
              <div className="memory-tools">
                {open && (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      close();
                      open(row);
                    }}
                  >
                    {label("open")} <ArrowUpRight size={14} />
                  </button>
                )}
                {attach && row.progress && (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      if (row.progress) attach(row.progress);
                    }}
                  >
                    {label("quote")}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {(offset > 0 || page?.more) && (
        <div className="memory-tools">
          <button
            type="button"
            disabled={!offset}
            onClick={() => setOffset(offset - 20)}
          >
            <ChevronLeft size={14} />
            {label("prev")}
          </button>
          <button
            type="button"
            disabled={!page?.more}
            onClick={() => setOffset(offset + 20)}
          >
            {label("more")}
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </ModalDialog>
  );
}
