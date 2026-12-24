import { useEffect, useState, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight, BookOpenCheck, Check, RefreshCw, X } from "lucide-react";
import ModalDialog from "../ModalDialog";
import CopyTextButton from "../CopyTextButton";
import { translate as t, systemMessage } from "../i18n";
import type { TopicHint } from "./answerTopic";
import { DiscussionPicker } from "./DiscussionPicker";
import type { Discussion } from "./decisionDiscussion";
import { DecisionNote } from "./DecisionNote";
import "./decisions.css";

type Anchor = TopicHint & { role: "support" | "against" | "context" };
type Draft = {
  id: string;
  revision: number;
  question: string;
  decision: string;
  reason: string;
  counter: string;
  pending: string;
  tracking: boolean;
  expires: number;
  comparison: boolean;
  anchors: Anchor[];
};
type Ref = {
  status: "current" | "changed" | "moved" | "unavailable";
  title: string;
  path: string;
  previous: string;
  quote: string;
  current: Anchor | null;
};
export type Entry = {
  draft: Draft;
  at: number;
  references: Ref[];
  snapshot: string;
};
export type Seed = {
  project: string;
  question: string;
  answer: string;
  hints: TopicHint[];
  earlier?: Discussion[];
  askedAt?: string;
  answeredAt?: string;
  comparison: boolean;
};
const labels = () => ({
  support: t("支持", "Supports"),
  against: t("反对", "Opposes"),
  context: t("背景", "Context"),
});
const active = (d: Draft) =>
  d.tracking && (!d.expires || d.expires > Date.now());
const changed = (entry: Entry) =>
  entry.references.some((ref) => ref.status !== "current");
const status = (ref: Ref) =>
  ({
    current: t("原文一致", "Unchanged"),
    changed: t("内容有变，请核对", "Passage changed"),
    moved: t("原句仍在，版本有变", "Quote found in newer version"),
    unavailable: t(
      "来源不可用，请检查索引和范围",
      "Source unavailable. Check the index and scope.",
    ),
  })[ref.status];
const format = (ms: number) => new Date(ms).toLocaleString();
const send = (project: string, draft: Draft, preview = true) =>
  invoke<Entry>("decision_save", { project, draft, preview });
const load = (
  project: string,
  id: string | null = null,
  beforeRevision: number | null = null,
) => invoke<Entry[]>("decision_list", { project, id, beforeRevision });
const sections = () => ({
  reason: t("选择依据", "Rationale"),
  counter: t("反对意见与限制", "Objections and limits"),
  pending: t("待确认", "Open questions"),
});
export function markdown(entry: Entry) {
  const d = entry.draft;
  return [
    "## " + d.decision,
    format(entry.at) + " · v" + d.revision,
    d.question,
    ...Object.entries(sections()).flatMap(([key, title]) =>
      d[key as keyof ReturnType<typeof sections>]
        ? ["### " + title, d[key as keyof ReturnType<typeof sections>]]
        : [],
    ),
    entry.snapshot,
    ...entry.references.map((r, i) =>
      r.current
        ? labels()[d.anchors[i].role] +
          " · " +
          r.title +
          " · " +
          status(r) +
          "\n> " +
          (r.previous || r.quote).replace(/\n/g, "\n> ")
        : status(r),
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
}
function empty(seed: Seed): Draft {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    decision: seed.comparison ? seed.question : "",
    question: seed.question,
    reason: "",
    pending: "",
    counter: "",
    tracking: false,
    expires: 0,
    comparison: seed.comparison,
    anchors: seed.hints.map((h) => ({ ...h, role: "context" })),
  };
}
export function DecisionDialog({
  seed,
  previous,
  close,
  done,
}: {
  seed: Seed;
  previous?: Entry;
  close: () => void;
  done: () => void;
}) {
  const { project, comparison } = seed;
  const [draft, set] = useState(() => previous?.draft ?? empty(seed));
  const [refs, setRefs] = useState<Ref[]>(previous?.references ?? []);
  const [preview, setPreview] = useState<Entry>();
  const [error, fail] = useState("");
  const [saving, busy] = useState(false);
  const [approved, approve] = useState(false);
  const [dirty, edit] = useState(false);
  const [discard, confirm] = useState(false);
  const inflight = useRef(false);
  const [remove, omit] = useState<number[]>([]);
  const closeOrAsk = () => (dirty ? confirm(true) : close());
  const title = comparison
    ? t("保存比较条件", "Save comparison")
    : previous
      ? t("修订决定", "Revise decision")
      : t("记下这次决定", "Record a decision");
  const update = (patch: Partial<Draft>) => {
    edit(true);
    confirm(false);
    set((old) => ({ ...old, ...patch }));
  };
  const missing = refs.some((r, i) => !remove.includes(i) && !r.current);
  const targets = () =>
    draft.anchors.flatMap((a, i) =>
      remove.includes(i) ? [] : [{ ...(refs[i]?.current ?? a), role: a.role }],
    );
  useEffect(() => {
    let alive = true;
    if (previous || !draft.anchors.length) return;
    busy(true);
    send(project, { ...draft, decision: draft.decision || draft.question })
      .then((res) => {
        if (alive) {
          setRefs(res.references);
          setPreview(res);
        }
      })
      .catch((e) => {
        if (alive) fail(systemMessage(String(e)));
      })
      .finally(() => {
        if (alive) busy(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  async function save(test: boolean) {
    if (inflight.current) return;
    inflight.current = true;
    busy(true);
    fail("");
    if (comparison) {
      setPreview(undefined);
      approve(false);
    }
    try {
      const r = await send(project, { ...draft, anchors: targets() }, test);
      if (test) {
        setPreview(r);
        setRefs(
          r.references.map((ref, i) => {
            const old = previous?.references[i];
            if (!old || old.status === "current") return ref;
            return {
              ...ref,
              previous: old.previous,
              status: old.previous === ref.quote ? "moved" : "changed",
            };
          }),
        );
        approve(false);
      } else done();
    } catch (e) {
      fail(systemMessage(String(e)));
      approve(false);
    } finally {
      inflight.current = false;
      busy(false);
    }
  }
  const needsReview = !!previous && changed(previous);
  return createPortal(
    <ModalDialog
      label={title}
      className="ink-decision-dialog"
      backdropClassName="ink-decision-cover"
      busy={saving}
      onClose={closeOrAsk}
      dismissOnBackdrop={false}
    >
      <header>
        <BookOpenCheck size={19} />
        <h2>{title}</h2>
        <button
          aria-label={t("关闭", "Close")}
          disabled={saving}
          onClick={closeOrAsk}
        >
          <X size={17} />
        </button>
      </header>
      <div className="ink-decision-scroll" aria-busy={saving}>
        <fieldset className="ink-decisions" disabled={saving}>
          <small>
            {t(
              "仅此空间 · 手动保存 · 不发送给模型",
              "This space only · Manual save · Never sent to a model",
            )}
          </small>
          <p>{seed.question}</p>
          {seed.answer && !comparison && (
            <DiscussionPicker
              current={{
                question: seed.question,
                answer: seed.answer,
                askedAt: seed.askedAt ?? "",
                answeredAt: seed.answeredAt ?? "",
              }}
              previous={seed.earlier}
              fields={draft}
              labels={sections()}
              append={(key, value) => update({ [key]: value })}
            />
          )}
          <label>
            {comparison
              ? t("比较名称", "Comparison name")
              : t("我的决定", "My decision")}
            <textarea
              data-autofocus
              rows={2}
              maxLength={4000}
              value={draft.decision}
              placeholder={t(
                "用自己的话写下选择",
                "Describe your choice in your own words",
              )}
              onChange={(e) => update({ decision: e.target.value })}
            />
          </label>
          {!comparison &&
            Object.entries(sections()).map(([k, label]) => (
              <label key={k}>
                {label}
                <textarea
                  rows={2}
                  maxLength={4000}
                  value={draft[k as keyof ReturnType<typeof sections>]}
                  onChange={(e) => update({ [k]: e.target.value })}
                />
              </label>
            ))}
          {comparison ? (
            <small>
              {t(
                "仅按下列资料重算，合计仅限此范围。原快照与新结果分别保存。",
                "Totals cover only the sources below. The previous snapshot and new result are saved separately.",
              )}
            </small>
          ) : (
            refs.length > 0 &&
            !previous && (
              <small>
                {t(
                  "每篇资料只保留首段可用引用。",
                  "Only the first available citation from each document is kept.",
                )}
              </small>
            )
          )}
          {refs.map((r, i) => (
            <div key={i} className="ink-ref">
              <header>
                <strong>{r.title || t("来源不可用", "Unavailable")}</strong>
                {!comparison && (
                  <button
                    onClick={() => {
                      omit(
                        remove.includes(i)
                          ? remove.filter((n) => n !== i)
                          : [...remove, i],
                      );
                      edit(true);
                    }}
                  >
                    {remove.includes(i)
                      ? t("撤销移除", "Undo removal")
                      : t("移除", "Remove")}
                  </button>
                )}
              </header>
              {!remove.includes(i) && (
                <>
                  <small>
                    {status(r)}
                    {r.current &&
                      ` · L${r.current.startLine}–${r.current.endLine}`}
                  </small>
                  {r.status === "changed" && (
                    <>
                      <p>{t("原依据", "Previous evidence")}</p>
                      <blockquote>{r.previous}</blockquote>
                      <p>
                        {t(
                          "当前行附近，请核对是否对应",
                          "Current lines. Verify that they still correspond.",
                        )}
                      </p>
                    </>
                  )}
                  {r.quote && <blockquote>{r.quote}</blockquote>}
                  {!comparison && r.current && (
                    <div className="ink-roles">
                      {Object.entries(labels()).map(([role, label]) => (
                        <button
                          key={role}
                          aria-pressed={draft.anchors[i]?.role === role}
                          onClick={() =>
                            update({
                              anchors: draft.anchors.map((a, j) =>
                                j === i
                                  ? { ...a, role: role as Anchor["role"] }
                                  : a,
                              ),
                            })
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          {error && <p role="alert">{error}</p>}
          {!previous &&
            draft.anchors.length > 0 &&
            !refs.length &&
            !comparison &&
            !saving && (
              <button
                onClick={() => {
                  update({ anchors: [] });
                  fail("");
                }}
              >
                {t(
                  "仅保留个人决定，移除所有引用",
                  "Remove references and keep a personal decision only",
                )}
              </button>
            )}
          {comparison && previous && (
            <>
              <details>
                <summary>{t("上次结果", "Previous result")}</summary>
                <pre>{previous.snapshot}</pre>
              </details>
              <button
                disabled={missing || saving || discard}
                onClick={() => save(true)}
              >
                {t("按当前原文重算", "Recalculate with current sources")}
              </button>
            </>
          )}
          {preview?.snapshot && <pre>{preview.snapshot}</pre>}
          <label className="ink-confirm">
            <input
              type="checkbox"
              checked={draft.tracking}
              onChange={(e) =>
                update({ tracking: e.target.checked, expires: 0 })
              }
            />
            {t(
              "在本空间回顾时优先提示来源变化",
              "Prioritize changes when reviewing this space",
            )}
          </label>
          {draft.tracking && (
            <div className="ink-roles">
              {[7, 30, 0].map((n) => (
                <button
                  key={n}
                  aria-pressed={
                    n
                      ? Math.ceil((draft.expires - Date.now()) / 86400000) === n
                      : !draft.expires
                  }
                  onClick={() =>
                    update({ expires: n ? Date.now() + n * 86400000 : 0 })
                  }
                >
                  {n ? n + " " + t("天", "days") : t("不限期", "No expiry")}
                </button>
              ))}
            </div>
          )}
          {needsReview && (
            <label className="ink-confirm">
              <input
                type="checkbox"
                checked={approved}
                disabled={comparison && !preview}
                onChange={(e) => approve(e.target.checked)}
              />
              {t(
                "已核对来源变化，使用当前版本",
                "I reviewed the changes and accept the current version",
              )}
            </label>
          )}
          {saving && <small role="status">{t("正在核对…", "Checking…")}</small>}
        </fieldset>
      </div>
      <footer>
        {discard ? (
          <>
            <span>{t("放弃未保存的修改？", "Discard unsaved changes?")}</span>
            <button onClick={close}>{t("放弃", "Discard")}</button>
            <button className="primary" onClick={() => confirm(false)}>
              {t("继续编辑", "Keep editing")}
            </button>
          </>
        ) : (
          <>
            <button onClick={closeOrAsk} disabled={saving}>
              {t("取消", "Cancel")}
            </button>
            <button
              className="primary"
              onClick={() => save(false)}
              disabled={
                !draft.decision.trim() ||
                saving ||
                missing ||
                refs.length !== draft.anchors.length ||
                (comparison && !preview) ||
                (needsReview && !approved)
              }
            >
              <Check size={15} />
              {previous
                ? t("保存新版本", "Save version")
                : t("确认保存", "Confirm and save")}
            </button>
          </>
        )}
      </footer>
    </ModalDialog>,
    document.body,
  );
}
function Review({
  entry,
  open,
}: {
  entry: Entry;
  open?: (p: string, line: number) => void;
}) {
  const d = entry.draft;
  return (
    <>
      <small>
        {format(entry.at)} · v{d.revision}
        {d.tracking && d.expires
          ? " · " + t("跟踪至", "Track until") + " " + format(d.expires)
          : ""}
      </small>
      <p>{d.question}</p>
      {Object.entries(sections()).map(([k, title]) => {
        const value = d[k as keyof ReturnType<typeof sections>];
        return (
          value && (
            <div key={k}>
              <strong>{title}</strong>
              <p>{value}</p>
            </div>
          )
        );
      })}
      {entry.snapshot && <pre>{entry.snapshot}</pre>}
      {entry.references.map((r, i) => (
        <div className="ink-ref" key={i}>
          <header>
            <strong>
              {labels()[d.anchors[i].role]} · {r.title}
            </strong>
            <small>{status(r)}</small>
          </header>
          {r.status === "changed" && (
            <>
              <small>{t("原依据", "Previous evidence")}</small>
              <blockquote>{r.previous}</blockquote>
              <small>
                {t(
                  "当前行附近，请核对是否对应",
                  "Current lines. Verify that they still correspond.",
                )}
              </small>
            </>
          )}
          {r.quote && <blockquote>{r.quote}</blockquote>}
          {open && r.current && (
            <button onClick={() => open(r.path, r.current!.startLine)}>
              {t("打开原文", "Open source")}
              <ArrowUpRight size={14} />
            </button>
          )}
        </div>
      ))}
      <CopyTextButton
        showText
        label={t("复制 Markdown", "Copy Markdown")}
        text={markdown(entry)}
      />
    </>
  );
}
function Fold({ label, children }: { label: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && children}
    </details>
  );
}
export function Decisions({
  project,
  open,
  onCreated,
}: {
  onCreated?: () => Promise<void>;
  project: string;
  open?: (p: string, line: number) => void;
}) {
  const [entries, show] = useState<Entry[]>([]),
    [history, past] = useState<Entry[]>([]);
  const [error, fail] = useState(""),
    [query, search] = useState(""),
    [deleting, forget] = useState("");
  const [state, edit] = useState<Entry | "new">();
  const [busy, wait] = useState(false);
  const serial = useRef(0);
  async function run(fn: (current: () => boolean) => Promise<void>) {
    const token = ++serial.current;
    wait(true);
    fail("");
    try {
      await fn(() => token === serial.current);
    } catch (e) {
      if (token === serial.current) fail(systemMessage(String(e)));
    } finally {
      if (token === serial.current) wait(false);
    }
  }
  const refresh = () =>
    run(async (current) => {
      past([]);
      forget("");
      show([]);
      const result = await load(project);
      if (current()) show(result);
    });
  useEffect(() => {
    void refresh();
    return () => {
      serial.current++;
    };
  }, [project]);
  const loadHistory = (d: Draft, before = d.revision) =>
    run(async (current) => {
      const rows = await load(project, d.id, before);
      if (current())
        past((old) => (before === d.revision ? rows : [...old, ...rows]));
    });
  const oldest = history.at(-1)?.draft;
  const filtered = entries
    .filter(({ draft: d }) =>
      [d.question, d.decision, d.reason, d.counter, d.pending]
        .join("\n")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(active(b.draft) && changed(b)) -
        Number(active(a.draft) && changed(a)),
    );
  return (
    <div className="ink-decisions">
      <header>
        <h2>{t("决定与比较", "Decisions and comparisons")}</h2>
        <button disabled={busy} onClick={() => refresh()}>
          <RefreshCw size={15} />
          {t("刷新", "Refresh")}
        </button>
        <button className="primary" onClick={() => edit("new")}>
          {t("记下决定", "Record decision")}
        </button>
      </header>
      <small>
        {t(
          "这里保留当时的判断。打开或刷新时核对来源，不会自动改写结论。",
          "Your original decisions stay intact. Opening or refreshing checks their sources.",
        )}
      </small>
      <input
        type="search"
        aria-label={t("查找决定", "Find decisions")}
        placeholder={t(
          "搜索问题、理由和反对意见",
          "Search questions, reasons and objections",
        )}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {busy && <p role="status">{t("正在核对…", "Checking…")}</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && !error && !filtered.length && (
        <p>
          {query
            ? t("没有匹配项", "No matches")
            : t(
                "从回答的更多操作中记下决定，也可以在这里直接记录。",
                "Record a decision here or from the actions under an answer.",
              )}
        </p>
      )}
      {filtered.map((e) => (
        <Fold
          key={e.draft.id}
          label={
            <>
              {e.draft.decision}{" "}
              <small>
                v{e.draft.revision}{" "}
                {e.draft.comparison ? t("比较", "Comparison") : ""}{" "}
                {changed(e) ? t("来源有变化", "Sources changed") : ""}
              </small>
            </>
          }
        >
          <Review entry={e} open={open} />
          <DecisionNote entry={e} project={project} onCreated={onCreated} />
          <header>
            <button disabled={busy} onClick={() => edit(e)}>
              {e.draft.comparison
                ? t("重新比较", "Compare again")
                : t("核对与修订", "Review and revise")}
            </button>
            {e.draft.revision > 1 && (
              <button disabled={busy} onClick={() => loadHistory(e.draft)}>
                {t("查看历史版本", "View history")}
              </button>
            )}
            {deleting === e.draft.id ? (
              <>
                <button disabled={busy} onClick={() => forget("")}>
                  {t("取消", "Cancel")}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async (current) => {
                      await invoke("decision_forget", {
                        project,
                        id: e.draft.id,
                        revision: e.draft.revision,
                      });
                      if (current()) await refresh();
                    })
                  }
                >
                  {t("确认删除全部版本", "Delete all versions")}
                </button>
              </>
            ) : (
              <button onClick={() => forget(e.draft.id)}>
                {t("删除", "Delete")}
              </button>
            )}
          </header>
          {history
            .filter(
              (h) =>
                h.draft.id === e.draft.id &&
                h.draft.revision < e.draft.revision,
            )
            .map((h) => (
              <Fold
                key={h.draft.revision}
                label={
                  <>
                    v{h.draft.revision} · {h.draft.decision}
                  </>
                }
              >
                <Review entry={h} open={open} />
              </Fold>
            ))}
          {oldest?.id === e.draft.id && oldest.revision > 1 && (
            <button
              disabled={busy}
              onClick={() => loadHistory(e.draft, oldest.revision)}
            >
              {t("加载更多历史版本", "Load earlier versions")}
            </button>
          )}
        </Fold>
      ))}
      {state && (
        <DecisionDialog
          previous={state === "new" ? undefined : state}
          seed={{
            project,
            answer: "",
            question:
              state === "new"
                ? t("个人记录", "Personal note")
                : state.draft.question,
            hints: [],
            comparison: state !== "new" && state.draft.comparison,
          }}
          close={() => edit(undefined)}
          done={() => {
            edit(undefined);
            void refresh();
          }}
        />
      )}
    </div>
  );
}
