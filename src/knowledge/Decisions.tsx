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
  evidenceRoles?: Anchor["role"][];
  workingDraft?: string;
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
// Keep the preview and the native export on the same translated headings.
export function noteLabels(entry: Entry) {
  const { reason, counter, pending } = sections();
  const { support, against, context } = labels();
  return [
    format(entry.at),
    reason,
    counter,
    pending,
    support,
    against,
    context,
    t("原文一致", "Unchanged"),
  ];
}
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
    reason: seed.workingDraft ?? "",
    pending: "",
    counter: "",
    tracking: false,
    expires: 0,
    comparison: seed.comparison,
    anchors: seed.hints.map((h, i) => ({ ...h, role: seed.evidenceRoles?.[i] ?? "context" })),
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
  const [allRefs, includeStable] = useState(false);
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
  const stable = refs.filter((r) => r.status === "current").length;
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
              "仅此空间 · 保存时不发送给模型",
              "This space only · Saving does not send anything to a model",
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
                {seed.evidenceRoles
                  ? t("逐条核对引用，可修改支持、反对或背景。", "Review each citation and its role.") + " " +
                    t("将保存", "To save") + " " + (refs.length - remove.length) + " / " + refs.length
                  : t("每篇资料只保留首段可用引用。", "Only the first available citation from each document is kept.")}
              </small>
            )
          )}
          {needsReview && stable > 0 && (
            <label className="ink-confirm">
              <input
                type="checkbox"
                checked={!allRefs}
                onChange={(event) => includeStable(!event.target.checked)}
              />
              {t("只看变化", "Changes only")} · {refs.length - stable} /{" "}
              {refs.length}
            </label>
          )}
          {refs.map((r, i) =>
            needsReview && !allRefs && r.status === "current" ? null : (
              <div key={i} className="ink-ref">
                <header>
                  <strong>{r.title || t("来源不可用", "Unavailable")}</strong>
                  {!comparison && (
                    <button
                      onClick={() => {
                        approve(false);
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
            ),
          )}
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
export type DecisionTarget = {
  project: string;
  hash: string;
  endLine: number;
  check: () => Promise<boolean>;
};
type OpenSource = (path: string, line: number, target: DecisionTarget) => void;
function Review({
  project,
  entry,
  open,
  invalidate,
}: {
  project: string;
  entry: Entry;
  invalidate: () => void;
  open?: OpenSource;
}) {
  const d = entry.draft;

  const [checking, setChecking] = useState(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function jump(i: number) {
    const ref = entry.references[i];
    const a = ref.current;
    if (!open || !a || checking || !["current", "moved"].includes(ref.status))
      return;
    // Check the exact historical version, including its immutable document ID.
    // Opening a file may wait on a draft prompt, so check again after reading.
    async function check() {
      try {
        const [record] = await load(project, d.id, d.revision + 1);
        const fresh = record?.references[i];
        return (
          !!fresh &&
          record.draft.id === d.id &&
          record.draft.revision === d.revision &&
          record.at === entry.at &&
          fresh.status === ref.status &&
          fresh.path === ref.path &&
          fresh.quote === ref.quote &&
          !!fresh.current &&
          fresh.current.documentId === a!.documentId &&
          fresh.current.hash === a!.hash &&
          fresh.current.startLine === a!.startLine &&
          fresh.current.endLine === a!.endLine
        );
      } catch {
        return false;
      }
    }
    setChecking(true);
    const valid = await check();
    if (!alive.current) return;
    setChecking(false);
    if (!valid) {
      invalidate();
      return;
    }
    open(ref.path, a.startLine, {
      project,
      hash: a.hash,
      endLine: a.endLine,
      check,
    });
  }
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
      {entry.references
        .map((r, i) => ({ r, i }))
        .sort(
          (x, y) =>
            Number(x.r.status === "current") - Number(y.r.status === "current"),
        )
        .map(({ r, i }) => (
          <div className="ink-ref" data-kind={r.status} key={i}>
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
            {open &&
              r.current &&
              (r.status === "current" || r.status === "moved") && (
                <button disabled={checking} onClick={() => void jump(i)}>
                  {t("查看原文", "Open source")} · L{r.current.startLine}
                  {r.current.endLine !== r.current.startLine
                    ? "–" + r.current.endLine
                    : ""}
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
  initialSource,
  backToDigest,
  project,
  open,
  onCreated,
}: {
  onCreated?: () => Promise<void>;
  initialSource?: string;
  backToDigest?: () => void;
  project: string;
  open?: OpenSource;
}) {
  const [entries, show] = useState<Entry[]>([]),
    [history, past] = useState<Entry[]>([]);
  const [error, fail] = useState(""),
    [query, search] = useState(""),
    [deleting, forget] = useState("");
  const [state, edit] = useState<Entry | "new">();
  const [filter, setFilter] = useState(initialSource ? "digest" : "");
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
      if (current()) {
        show(result);
        setFilter((prior) =>
          result.some((e) => matchesSource(e, prior)) ? prior : "",
        );
      }
    });
  useEffect(() => {
    void refresh();
    return () => {
      serial.current++;
    };
  }, [project]);
  function invalidate() {
    ++serial.current;
    show([]);
    past([]);
    wait(false);
    forget("");
    fail(
      t("无法精确定位，请刷新后核对。", "Refresh to verify the exact passage."),
    );
  }
  const loadHistory = (d: Draft, before = d.revision) =>
    run(async (current) => {
      const rows = await load(project, d.id, before);
      if (current())
        past((old) => (before === d.revision ? rows : [...old, ...rows]));
    });
  const oldest = history.at(-1)?.draft;
  const sources = new Map<string, { title: string; count: number }>();
  const sourceId = (r: Ref) => r.current?.documentId ?? "unavailable";
  function matchesSource(entry: Entry, key: string) {
    if (!key) return true;
    if (key === "digest") return entry.draft.anchors.some((a) => a.documentId === initialSource);
    return entry.references.some(
      (r) =>
        r.status !== "current" && (key === "changed" || sourceId(r) === key),
    );
  }
  const changes = entries.filter(changed);
  for (const entry of changes) {
    const seen = new Set<string>();
    for (const r of entry.references) {
      if (r.status === "current") continue;
      const key = sourceId(r);
      if (seen.has(key)) continue;
      seen.add(key);
      sources.set(key, {
        title: r.current ? r.title : t("来源不可用", "Unavailable"),
        count: (sources.get(key)?.count ?? 0) + 1,
      });
    }
  }
  const filtered = entries
    .filter((e) => {
      const d = e.draft;
      return (
        matchesSource(e, filter) &&
        [
          d.question,
          d.decision,
          d.reason,
          d.counter,
          d.pending,
          ...e.references.map((r) => (r.current ? r.title : "")),
        ]
          .join("\n")
          .toLowerCase()
          .includes(query.trim().toLowerCase())
      );
    })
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
          "固定范围比较可在日后重查。临时评审请到工作台写入工作笔记。打开或刷新时核对来源，不会自动改写结论。",
          "Recheck a fixed set of sources later. Use Workbench to write a one-off review to a note. Opening or refreshing checks their sources.",
        )}
      </small>
      {initialSource && <div className="ink-source-picks">
        <button aria-pressed={filter === "digest"} onClick={() => setFilter(filter === "digest" ? "" : "digest")}>
          {filter === "digest" ? t("仅此来源 · 查看全部决定","This source only · Show all decisions") : t("只看本次简报对应来源","Filter by this briefing source")}
        </button>
        <button onClick={backToDigest}>{t("返回变化简报", "Back to briefing")}</button>
      </div>}
      {changes.length > 0 && (
        <section className="ink-source-review">
          <header>
            <strong>{t("按来源核对", "Review by source")}</strong>
            <div>
              <button aria-pressed={!filter} onClick={() => setFilter("")}>
                {t("全部", "All")} · {entries.length}
              </button>
              <button
                aria-pressed={filter === "changed"}
                onClick={() => setFilter("changed")}
              >
                {t("只看变化", "Changes only")} · {changes.length}
              </button>
            </div>
          </header>
          <div className="ink-source-picks">
            {Array.from(sources)
              .sort((a, b) => b[1].count - a[1].count)
              .map(([id, source]) => (
                <button
                  key={id}
                  aria-pressed={filter === id}
                  onClick={() => setFilter(filter === id ? "" : id)}
                >
                  <span>{source.title}</span>
                  <b>{source.count}</b>
                </button>
              ))}
          </div>
        </section>
      )}
      <input
        type="search"
        aria-label={t("查找决定", "Find decisions")}
        placeholder={t(
          "搜索问题、理由、异议和来源",
          "Search questions, reasons, objections and sources",
        )}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {busy && <p role="status">{t("正在核对…", "Checking…")}</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && !error && !filtered.length && (
        <p>
          {query || filter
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
          <Review
            invalidate={invalidate}
            project={project}
            entry={e}
            open={open}
          />
          {!changed(e) && (
            <DecisionNote entry={e} project={project} onCreated={onCreated} />
          )}
          <header>
            <button
              className={changed(e) ? "primary" : undefined}
              disabled={busy}
              onClick={() => edit(e)}
            >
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
                <Review
                  invalidate={invalidate}
                  project={project}
                  entry={h}
                  open={open}
                />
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
