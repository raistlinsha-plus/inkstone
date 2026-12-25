import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, ArrowRight, BookOpenCheck, Check, X } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t } from "../i18n";
import "../knowledge/decisions.css";
import "./decision-context.css";

type Choice = {
  id: string;
  revision: number;
  at: number;
  sources: number;
  digest: string;
  preview: {
    question: string;
    decision: string;
    reason: string;
    counter: string;
    pending: string;
  };
};
const label = () => t("选用上次决定", "Use a past decision");
function Picker({
  project,
  space,
  initial,
  close,
  choose,
  model,
  address,
}: {
  project: string;
  space: string;
  model: string;
  address: string;
  initial?: Choice;
  close: () => void;
  choose: (row: Choice) => void;
}) {
  const [rows, setRows] = useState<Choice[]>(),
    [failed, fail] = useState(false);
  const [query, search] = useState(""),
    [attempt, refresh] = useState(0);
  const [active, show] = useState<Choice>();
  const searchBox = useRef<HTMLInputElement>(null),
    preview = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let current = true;
    invoke<Choice[]>("decision_choices", { project })
      .then((list) => {
        if (!current) return;
        setRows(list);
        if (initial) show(list.find((r) => r.digest === initial.digest));
      })
      .catch(() => {
        if (current) fail(true);
      });
    return () => {
      current = false;
    };
  }, [project, attempt, initial]);
  useLayoutEffect(() => {
    if (active) preview.current?.focus();
    else searchBox.current?.focus();
  }, [active, rows]);
  const results = rows?.filter((c) =>
    Object.values(c.preview).some((v) =>
      v.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ),
  );
  const stale =
    initial && rows && !rows.some((r) => r.digest === initial.digest);
  const fields = {
    question: t("原问题", "Original question"),
    decision: t("我的决定", "My decision"),
    reason: t("理由", "Reasons"),
    counter: t("反对意见", "Objections"),
    pending: t("待确认", "Open questions"),
  };
  return createPortal(
    <ModalDialog
      label={label()}
      onClose={close}
      onEscape={() => (active ? show(undefined) : close())}
      className="ink-decision-dialog decision-picker"
      backdropClassName="ink-decision-cover"
    >
      <header>
        <BookOpenCheck size={18} />
        <h2>{label()}</h2>
        <button type="button" onClick={close} aria-label={t("关闭", "Close")}>
          <X size={16} />
        </button>
      </header>
      <div className="ink-decision-scroll" key={active?.digest ?? "list"}>
        <div className="ink-decisions">
          {failed ? (
            <div role="alert">
              {t(
                "无法读取本空间的决定。",
                "Couldn't load this space’s decisions.",
              )}{" "}
              <button
                type="button"
                onClick={() => {
                  fail(false);
                  refresh((v) => v + 1);
                }}
              >
                {t("重试", "Retry")}
              </button>
            </div>
          ) : !rows ? (
            <small role="status">{t("核对来源中…", "Checking sources…")}</small>
          ) : active ? (
            <>
              <h3 ref={preview} tabIndex={-1}>
                {t("本轮发送预览", "Preview for this turn")}
              </h3>
              <small>
                {space} · {new Date(active.at).toLocaleString()} · v
                {active.revision} · {active.sources} {t("处原文", "sources")}
              </small>
              <small className="decision-destination">
                {t(
                  "提问时只向以下模型附上这份摘录作为背景。原文另行检索，重答不会附上决定。",
                  "Only this excerpt goes to the model as background for this turn. Sources are retrieved separately. Regeneration omits the decision.",
                )}
                <br />
                <strong>{model}</strong> · {address}
              </small>
              <dl>
                {(Object.keys(fields) as (keyof typeof fields)[]).map(
                  (key) =>
                    active.preview[key] && (
                      <div key={key}>
                        <dt>{fields[key]}</dt>
                        <dd>{active.preview[key]}</dd>
                      </div>
                    ),
                )}
              </dl>
            </>
          ) : (
            <>
              <small>
                {space} ·{" "}
                {t(
                  "仅在来源有效、未过期的决定摘录中搜索。",
                  "Search excerpts of current decisions with valid sources.",
                )}
              </small>
              {stale && (
                <p role="alert">
                  {t(
                    "原选择已变化，请移除或重新选择。",
                    "Your selection changed. Remove or replace it.",
                  )}
                </p>
              )}
              {rows.length > 0 ? (
                <>
                  <input
                    type="search"
                    ref={searchBox}
                    data-autofocus
                    aria-label={t("查找决定", "Find decisions")}
                    placeholder={t(
                      "查找问题、理由、反对意见",
                      "Search questions, reasons and objections",
                    )}
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  <div className="decision-results">
                    {results?.map((row) => (
                      <button
                        type="button"
                        key={row.id}
                        onClick={() => show(row)}
                      >
                        <span>
                          <strong>{row.preview.decision}</strong>
                          <small>
                            {new Date(row.at).toLocaleDateString()} ·{" "}
                            {row.preview.question}
                          </small>
                        </span>
                        <ArrowRight size={15} />
                      </button>
                    ))}
                  </div>
                  {!results?.length && (
                    <small role="status">
                      {t("未找到匹配的决定", "No matching decisions")}
                    </small>
                  )}
                </>
              ) : (
                <p>
                  {t(
                    "还没有可用的决定。可在完整回答下记下决定，或前往空间设置中的「决定与比较」复核来源。",
                    "Record a decision below a completed answer or review sources in Decisions and comparisons in space settings.",
                  )}
                </p>
              )}
            </>
          )}
        </div>
      </div>
      {active && (
        <footer>
          <button type="button" onClick={() => show(undefined)}>
            <ArrowLeft size={15} />
            {t("返回", "Back")}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => choose(active)}
          >
            <Check size={15} />
            {t("仅本轮使用", "Use this turn only")}
          </button>
        </footer>
      )}
    </ModalDialog>,
    document.body,
  );
}

// A new draft acquires its first conversation id on autosave. Keep an explicit
// choice through that single transition, but never across conversations.
export function useDecisionContext({
  project,
  space,
  address,
  model,
  context,
  conversation,
}: {
  project?: string | null;
  space: string;
  address: string;
  model: string;
  context: string;
  conversation?: string;
}) {
  const [choice, select] = useState<Choice>(),
    [opened, open] = useState(false);
  const previous = useRef({ context: "", conversation });
  function clear() {
    select(undefined);
    open(false);
  }
  const key = JSON.stringify([context, project, address, model]);
  const changed =
    previous.current.context !== key ||
    (!!previous.current.conversation &&
      previous.current.conversation !== conversation);
  useLayoutEffect(() => {
    if (changed) clear();
    previous.current = { context: key, conversation };
  }, [key, conversation, changed]);
  const picked = !changed && choice;
  const active = !!(project && model && address);
  return {
    request:
      active && picked
        ? {
            project: project!,
            model,
            address,
            id: picked.id,
            revision: picked.revision,
            digest: picked.digest,
          }
        : undefined,
    clear,
    trigger: active ? (
      <button
        type="button"
        className="choose-decision"
        onClick={(e) => {
          const menu = e.currentTarget.closest("details");
          if (menu) {
            menu.open = false;
            menu.querySelector("summary")?.focus();
          }
          open(true);
        }}
      >
        <BookOpenCheck size={15} />
        {label()}
      </button>
    ) : null,
    strip:
      active && picked ? (
        <div className="picked-decision">
          <button type="button" onClick={() => open(true)}>
            <BookOpenCheck size={15} />
            <strong>{t("本轮决定", "Decision for this turn")}</strong>
            <span>{picked.preview.decision}</span>
          </button>
          <button
            type="button"
            onClick={clear}
            aria-label={t("移除决定", "Remove decision")}
          >
            <X size={15} />
          </button>
        </div>
      ) : null,
    dialog:
      active && !changed && opened ? (
        <Picker
          project={project!}
          space={space}
          model={model}
          address={address}
          initial={picked || undefined}
          close={() => open(false)}
          choose={(row) => {
            select(row);
            open(false);
          }}
        />
      ) : null,
  };
}
