import { useEffect, useRef, useState } from "react";
import {
  History,
  ListChecks,
  X,
  Minimize2,
  Sparkles,
  Check,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t } from "../i18n";
import { taskRetrievalText } from "../content/tasks";
import { Item, StudySource } from "./StudyReview";
import type { LibraryDocument, LibraryView } from "../library";
import { isTaskNote } from "../library/mediaTypes";
import type { Settings } from "../types";
import { invoke } from "../platform/ipc";
import {
  charCount,
  recipient,
  type EditorAccess,
  type Passage,
} from "./scopedWriting";
import {
  contains,
  extract,
  propose,
  proposals,
  renderPlan,
  type Evidence,
  type Proposal,
  type Receipt,
  type StudyPlan,
} from "./studyPlan";
import "./scoped-writing.css";
import "./study.css";

type Props = {
  projectId: string;
  settings: Settings | null;
  library: LibraryView;
  initialIds: string[];
  initialInstruction: string;
  selection?: string;
  access: EditorAccess;
  onWriting: (active: boolean) => void;
  onRefresh: () => Promise<void>;
  onClose: () => void;
  onOpen: (doc: LibraryDocument) => void;
};
export default function StudyAssistant({
  projectId,
  settings,
  library,
  initialIds,
  initialInstruction,
  selection,
  access,
  onWriting,
  onRefresh,
  onClose,
  onOpen,
}: Props) {
  const docs = library.documents.filter(
    (d) =>
      d.projectId === projectId &&
      d.status === "ready" &&
      (isTaskNote(d.path) || /\.txt$/i.test(d.path)),
  );
  const [ids, setIds] = useState(() =>
    docs
      .filter((d) => initialIds.includes(d.id))
      .slice(0, 5)
      .map((d) => d.id),
  );
  const [instruction, setInstruction] = useState(
    initialInstruction.slice(0, 1500),
  );
  const [sources, setSources] = useState<Passage[]>([]);
  const [lines, setLines] = useState<Evidence[]>([]);
  const [items, setItems] = useState<Proposal[]>([]);
  const [title, setTitle] = useState(t("整理记录", "Study notes"));
  const [targetId, setTargetId] = useState("");
  const [dest, setDest] = useState<Passage>();
  const [history, setHistory] = useState<Receipt[]>();
  const [confirm, setConfirm] = useState("");
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const [retained, retain] = useState("");
  const [busy, setBusy] = useState("");
  const [calls, setCalls] = useState(0);
  const [runId] = useState(() => crypto.randomUUID());
  const [minimized, setMinimized] = useState(false);
  const [tools, setTools] = useState<{ name: string; hits: number }[]>([]);
  const [used, setUsed] = useState(0);
  const [approved, setApproval] = useState<{
    ticket: string;
    plan: StudyPlan;
  }>();
  const [discard, setDiscard] = useState(false);
  const [model] = useState(selection ?? "");
  const [service, setService] = useState(() => recipient(settings, model));
  const request = useRef("");
  const pending = useRef<{ key: string; operation: string } | undefined>(
    undefined,
  );
  const active = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const stage = history
    ? "history"
    : items.length
      ? "plan"
      : sources.length
        ? "review"
        : "start";
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    setFilter("");
    setConfirm("");
  }, [stage]);
  useEffect(
    () => () => {
      if (request.current) stop();
    },
    [],
  );
  useEffect(() => {
    const resume = (event: Event) => {
      const id = (event as CustomEvent<{ runId?: string }>).detail?.runId;
      if (!id || id === runId) setMinimized(false);
    };
    window.addEventListener("inkstone:study-resume", resume);
    return () => {
      window.removeEventListener("inkstone:study-resume", resume);
      window.dispatchEvent(
        new CustomEvent("inkstone:study-state", {
          detail: { runId, status: "idle" },
        }),
      );
    };
  }, [runId]);
  const status = busy
    ? "working"
    : stage === "plan" || stage === "review"
      ? "review"
      : history?.[0]?.status === "applied"
        ? "saved"
        : "idle";
  useEffect(() => {
    const publish = () => window.dispatchEvent(
      new CustomEvent("inkstone:study-state", { detail: { runId, status } }),
    );
    publish();
    window.addEventListener("inkstone:study-query", publish);
    return () => window.removeEventListener("inkstone:study-query", publish);
  }, [runId, status]);
  const destinationOptions = docs.filter(
    (d) => !ids.includes(d.id) && /\.md$/i.test(d.path) && isTaskNote(d.path),
  );
  const ready = !!service && calls < 4;
  const scanSpace =
    (service?.target.contextChars ?? 0) -
    1500 -
    charCount(instruction) -
    sources.reduce((n, s) => n + charCount(s.text), 0);
  const targetReady =
    !targetId ||
    targetId === "card" ||
    (dest?.id === targetId &&
      destinationOptions.some((d) => d.id === targetId));
  const name = t("帮我做", "Take action");
  const labels = {
    start: t("1 选择资料", "1 Sources"),
    review: t("2 核对原文", "2 Evidence"),
    plan: t("3 确认写入", "3 Preview"),
    history: t("写入记录", "History"),
  };
  const search = (
    <input
      type="search"
      aria-label={t("筛选", "Filter")}
      value={filter}
      onChange={(e) => setFilter(e.target.value)}
      placeholder={
        sources.length
          ? t("筛选原文", "Filter text")
          : t("查找资料", "Find documents")
      }
    />
  );
  const matches = (s: string) =>
    s.toLowerCase().includes(filter.trim().toLowerCase());
  const manual = t(
    "可直接勾选原文，手动整理。",
    "Select source lines to continue manually.",
  );
  let preview: ReturnType<typeof renderPlan> | undefined,
    validation = "";
  if (items.some((i) => i.checked))
    try {
      preview = renderPlan(title, sources, items, !!dest);
    } catch (e) {
      validation = String((e as Error).message);
    }
  function close() {
    if (!active.current) {
      if ((items.length || retained) && !discard) setDiscard(true);
      else onClose();
    }
  }
  function check(paths: string[]) {
    const live = access.live();
    if (
      access.saving() ||
      access.workspace()?.managedProjectId !== projectId ||
      (live &&
        paths.includes(live.path) &&
        (live.content !== live.saved || live.conflict || live.missing))
    )
      throw Error(
        t(
          "请先保存相关文档并处理冲突，再重新核对。",
          "Save related documents and resolve conflicts first.",
        ),
      );
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setNotice("");
    setIssue("");
    setBusy(label);
    setDiscard(false);
    try {
      await fn();
    } catch (e) {
      if (stage === "plan") {
        setApproval(undefined);
        setItems((prev) => prev.map((i) => ({ ...i, checked: false })));
      }
      setIssue(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
      active.current = false;
    }
  }
  function inspect() {
    return run(t("正在读取本地资料…", "Reading local sources…"), async () => {
      const selected = recipient(settings, model);
      const count = Math.min(
        6000,
        Math.max(
          250,
          Math.floor(
            ((selected?.target.contextChars ?? 36000) -
              1500 -
              charCount(instruction)) /
              ids.length,
          ),
        ),
      );
      check(docs.filter((d) => ids.includes(d.id)).map((d) => d.path));
      const next = await invoke("scoped_sources", {
        projectId,
        ranges: ids.map((id) => ({ id, start: 0, count })),
      });
      setService(selected);
      setTargetId("");
      setSources(next);
      setLines([]);
      setDest(undefined);
    });
  }
  function extend(source: Passage) {
    return run(t("正在本机补读…", "Reading more locally…"), async () => {
      check([source.path]);
      const more = Math.min(6000, scanSpace > 0 ? scanSpace : 6000);
      const [next] = await invoke("scoped_sources", {
        projectId,
        ranges: [
          {
            id: source.id,
            start: 0,
            count: Math.min(100000, charCount(source.text) + more),
          },
        ],
      });
      if (
        next.hash !== source.hash ||
        next.path !== source.path ||
        next.title !== source.title
      )
        throw Error(
          t("原文已变，请重选资料。", "Source changed. Select it again."),
        );
      setSources(sources.map((s) => (s.id === source.id ? next : s)));
      // The last line may have been truncated. Never silently enlarge an approved excerpt.
      const index = sources.indexOf(source) + 1;
      setLines(
        lines.filter(
          ([d, n]) => d !== index || n < source.text.split("\n").length,
        ),
      );
      setNotice(
        t(
          "已补读，请重新检查截断行。",
          "More text loaded. Recheck the previously truncated line.",
        ),
      );
    });
  }
  function stop() {
    const requestId = request.current;
    request.current = "";
    if (requestId) void invoke("cancel_chat", { requestId }).catch(() => {});
  }
  function generate(scan: boolean, planTools = false) {
    return run(
      scan
        ? t("正在查找依据…", "Finding evidence…")
        : t("正在生成计划…", "Drafting plan…"),
      async () => {
        if (!ready || !service) return;
        check(sources.map((s) => s.path));
        const requestId = (request.current = "scoped-" + crypto.randomUUID());
        setCalls((c) => c + 1);
        try {
          const { text } = await invoke("scoped_generate", {
            requestId,
            scope: {
              kind: "study",
              runId,
              planTools,
              projectId,
              sources,
              lines: scan ? undefined : lines,
            },
            target: service.target,
            instruction,
          });
          if (request.current !== requestId) return;
          if (planTools) {
            // A typed host response, never direct model output.
            const result = JSON.parse(text) as {
              used: number;
              lines: Evidence[];
              steps: { name: string; hits: number }[];
            };
            setTools((prev) => [...prev, ...result.steps]);
            setUsed(result.used);
            const next = [
              ...lines,
              ...result.lines.filter(([d, n]) => !contains(lines, d, n)),
            ].slice(0, 16);
            setLines(next);
            setFilter("");
            setNotice(
              next.length
                ? t(
                    "已在本机标出候选行。核对后再生成，未发送原文。",
                    "Review candidate lines. No source text sent.",
                  )
                : t(
                    "工具没有找到匹配内容，可直接勾选原文。",
                    "No matches. Select evidence manually.",
                  ),
            );
          } else if (scan) {
            const suggested = extract(text, sources);
            if (!suggested.length)
              throw Error(
                t("没找到可核实的原句。", "No verifiable evidence. ") + manual,
              );
            const next = [
              ...lines,
              ...suggested.filter(([d, n]) => !contains(lines, d, n)),
            ].slice(0, 16);
            setLines(next);
            setNotice(
              t(
                "已标出可核实的原文，请复核后再生成。",
                "Check the highlighted passages before generating.",
              ),
            );
            setFilter("");
          } else {
            const { valid, rejected } = proposals(text, sources);
            const verified = valid.filter((i) =>
              contains(lines, i.source, i.line),
            );
            if (!verified.length)
              throw Error(
                t("没有可核对的计划。", "No verifiable plan. ") + manual,
              );
            setItems(verified);
            if (rejected || valid.length !== verified.length)
              setNotice(
                t(
                  `已排除 ${rejected + valid.length - verified.length} 条建议。无法核实或重复 ${rejected} 条，超出勾选范围 ${valid.length - verified.length} 条。`,
                  `Excluded ${rejected + valid.length - verified.length} suggestions. Unverified or duplicate · ${rejected}. Outside selected lines · ${valid.length - verified.length}.`,
                ),
              );
          }
          if (body.current) body.current.scrollTop = 0;
        } catch (e) {
          if (request.current === requestId) throw e;
        } finally {
          if (request.current !== requestId)
            setNotice(t("已停止，未写入。", "Stopped without writing."));
          request.current = "";
        }
      },
    );
  }
  async function loadHistory() {
    const entries = await invoke("study_action", {
      projectId,
      action: { kind: "history" },
    });
    setHistory(entries);
  }
  function choose(id: string) {
    setTargetId(id);
    setDest(undefined);
    if (id && id !== "card")
      void run(t("核对目标…", "Checking destination…"), async () => {
        const [d] = await invoke("scoped_sources", {
          projectId,
          ranges: [{ id, start: 0, count: 100000 }],
        });
        check([d.path]);
        setDest(d);
      });
  }
  function reviewAgain() {
    return run(t("正在核对版本…", "Checking versions…"), async () => {
      check(sources.map((s) => s.path));
      const latest = await invoke("scoped_sources", {
        projectId,
        ranges: sources.map((s) => ({
          id: s.id,
          start: 0,
          count: Math.max(6000, charCount(s.text)),
        })),
      });
      check(latest.map((s) => s.path));
      const moved = items.map((i) => {
        const old = sources[i.source - 1].text.split("\n")[i.line - 1];
        const rows = latest[i.source - 1].text.split("\n");
        const n = rows.indexOf(old);
        return {
          ...i,
          checked: false,
          line: n >= 0 && n === rows.lastIndexOf(old) ? n + 1 : 0,
        };
      });
      setSources(latest);
      setTools([]);
      setApproval(undefined);
      setDest(undefined);
      setTargetId("");
      if (moved.some((i) => !i.line)) {
        retain(items.map((i) => i.text).join("\n\n"));
        setItems([]);
        setLines([]);
        setNotice(
          t(
            "原句已变化，请重选依据。上次的文字保留在此处。",
            "Source lines changed. Select evidence again. Your previous text is below.",
          ),
        );
      } else {
        setItems(moved);
        setLines(
          moved
            .map((i) => [i.source, i.line] as Evidence)
            .filter(([s, n], idx, all) => !contains(all.slice(0, idx), s, n)),
        );
        setNotice(
          t(
            "已核对原句，请重新选择写入位置和内容。",
            "Original lines checked. Reselect a destination and items.",
          ),
        );
      }
    });
  }
  function prepare() {
    return run(t("正在核对来源和目标…", "Checking versions…"), async () => {
      if (!preview || !targetReady) return;
      const draft = {
        ...preview,
        runId,
        sources,
        selected: lines,
        title:
          dest?.title ??
          title.trim().replace(/(?:\.card)?\.md$/i, "") +
            (targetId === "card" ? ".card.md" : ".md"),
        destination: dest && { id: dest.id, hash: dest.hash },
      };
      check([...sources.map((s) => s.path), dest?.path ?? ""]);
      const key = JSON.stringify(draft);
      if (pending.current?.key !== key)
        pending.current = { key, operation: crypto.randomUUID() };
      const plan: StudyPlan = {
        ...draft,
        operation: pending.current.operation,
      };
      const ticket = await invoke("study_preview", { projectId, plan });
      check([...sources.map((s) => s.path), dest?.path ?? ""]);
      setApproval({ ticket, plan });
      if (body.current) body.current.scrollTop = 0;
    });
  }
  function commit(undo?: Receipt) {
    return run(t("正在核对并写入…", "Checking and writing…"), async () => {
      const undoDoc = undo && docs.find((d) => d.id === undo.document);
      check(
        undo
          ? [undoDoc?.path ?? ""]
          : [...sources.map((s) => s.path), dest?.path ?? ""],
      );
      if (
        undo &&
        !undo.before &&
        undoDoc &&
        undoDoc.path === access.live()?.path
      )
        throw Error(
          t(
            "请先切换到另一篇文档，再撤销新建。",
            "Switch to another document before undoing creation.",
          ),
        );
      if (!undo && !approved) return;
      const operation = undo?.operation ?? approved!.plan.operation;
      setApproval(undefined);
      onWriting(true);
      try {
        const expected = undo ? "undone" : "applied";
        const h = await invoke("study_action", {
          projectId,
          action: undo
            ? { kind: "undo", operation }
            : { kind: "apply", plan: approved!.plan, ticket: approved!.ticket },
        }).catch(async (error) => {
          // A lost IPC response can follow a successful write. Read, never resend.
          const receipts = await invoke("study_action", {
            projectId,
            action: { kind: "history" },
          }).catch(() => undefined);
          if (
            !receipts?.some(
              (r) => r.operation === operation && r.status === expected,
            )
          )
            throw error;
          return receipts;
        });
        setHistory(h);
        setConfirm("");
        const result = h.find((r) => r.operation === operation);
        if (result?.status !== (undo ? "undone" : "applied"))
          throw Error(
            t("记录已变化，请核对写入记录。", "Check the updated receipt."),
          );
        if (!undo) {
          setItems([]);
          retain("");
          setSources([]);
          setLines([]);
          setDest(undefined);
          pending.current = undefined;
        }
        setNotice(
          undo
            ? t("已撤销。", "Undone.")
            : t("已写入 ", "Saved to ") + result.title,
        );
        await onRefresh().catch(() =>
          setIssue(
            t(
              "已记录变更，请手动刷新。",
              "Change recorded. Refresh to reload.",
            ),
          ),
        );
      } finally {
        onWriting(false);
      }
    });
  }

  const labelsByTool: Record<string, string> = {
    search: t("检索关键词", "Search"),
    changes: t("比对更正与变动", "Review changes"),
    tasks: t("核对待办和完成状态", "Check tasks"),
    terms: t("检查日期和条件", "Check terms"),
    cards: t("查找卡片引用", "Find references"),
    read: t("读取开头", "Read opening"),
  };
  if (minimized)
    return (
      <button
        type="button"
        className="study-resume button"
        onClick={() => setMinimized(false)}
      >
        <Sparkles size={15} /> {name} · {busy || labels[stage]}
      </button>
    );
  const caption = library.projects.find((p) => p.id === projectId)?.title;
  return (
    <ModalDialog
      className="scoped-writing study-assistant"
      label={name}
      busy={!!busy}
      dismissOnBackdrop={false}
      onClose={close}
    >
      <header className="modal-heading">
        <h2>
          <ListChecks size={18} />
          {name}
        </h2>
        {stage !== "history" && !approved && (
          <button
            className="button small"
            disabled={!!busy}
            onClick={() =>
              void run(t("核对记录…", "Checking history…"), loadHistory)
            }
          >
            <History size={14} />
            {labels.history}
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={t("收起并保留进度", "Minimize")}
          title={t("收起并保留进度", "Minimize")}
          disabled={!!discard || !!approved}
          onClick={() => setMinimized(true)}
        >
          <Minimize2 size={16} />
        </button>
        <button
          className="icon-button"
          disabled={!!busy}
          aria-label={t("关闭", "Close")}
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      <div className="sw-body" ref={body}>
        <div className="study-row">
          <h3>{labels[stage]}</h3>
          <small>{caption}</small>
        </div>
        <fieldset disabled={!!busy || discard}>
          {retained && (stage === "review" || stage === "plan") && (
            <details>
              <summary>{t("保留的上次草稿", "Previous draft")}</summary>
              <pre>{retained}</pre>
            </details>
          )}
          {stage === "start" && (
            <>
              <label className="sw-field">
                {t("想完成什么？", "What do you want to do?")}
                <textarea
                  rows={3}
                  maxLength={1500}
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder={t(
                    "把三份会议记录整理成周报，列出待确认的问题和行动项。",
                    "Turn meeting notes into a weekly report with open questions and tasks.",
                  )}
                />
              </label>
              <div className="study-row study-presets">
                {[
                  t(
                    "整理周报，提炼成果、分歧和下周任务。",
                    "Draft a weekly report with findings, disagreements and next steps.",
                  ),
                  t(
                    "对比不同方案，按原文列出价格、条件与尚待核实的差异。",
                    "Compare offers, costs, conditions and unresolved terms.",
                  ),
                  t(
                    "按会议纪要整理决定草稿、疑问和待办。",
                    "Extract draft decisions, questions and tasks from meeting notes.",
                  ),
                ].map((txt, k) => (
                  <button
                    key={txt}
                    className="button small"
                    onClick={() => setInstruction(txt)}
                  >
                    {
                      [
                        t("周报", "Report"),
                        t("方案比较", "Compare"),
                        t("会议跟进", "Follow up"),
                      ][k]
                    }
                  </button>
                ))}
              </div>
              <h3>
                {t("选择本空间的文档", "Documents in this space")} ·{" "}
                {ids.length}/5
              </h3>
              {search}
              <div className="study-lines">
                {!docs.some((d) => matches(d.title)) && (
                  <small>
                    {t(
                      "没有匹配的 Markdown 或文本资料。",
                      "No matching Markdown or text documents.",
                    )}
                  </small>
                )}
                {docs
                  .filter((d) => matches(d.title))
                  .map((d) => (
                    <label key={d.id} data-picked={ids.includes(d.id)}>
                      <input
                        type="checkbox"
                        checked={ids.includes(d.id)}
                        disabled={!ids.includes(d.id) && ids.length === 5}
                        onChange={(e) =>
                          setIds(
                            e.target.checked
                              ? [...ids, d.id]
                              : ids.filter((id) => id !== d.id),
                          )
                        }
                      />
                      <span>{d.title}</span>
                    </label>
                  ))}
              </div>
              {initialInstruction.length > 1500 && (
                <small>
                  {t(
                    "要求已截取前 1500 字，请核对。",
                    "Only the first 1,500 characters were included.",
                  )}
                </small>
              )}
              <small>
                {t(
                  "先在本机核对已保存的原文。不会读取网页、其他对话或个人任务。写入前可逐项取舍。",
                  "Review saved passages locally first. No web, chat history or personal tasks. Approve individual items before saving.",
                )}
              </small>
            </>
          )}
          {stage === "review" && (
            <>
              {instruction && <p>{instruction}</p>}
              <small>
                {service
                  ? t(
                      "查找依据会发送下方全部片段，生成计划仅发送勾选行。两次均含上述要求，筛选不改变发送范围。",
                      "Find evidence sends all excerpts. Draft plan sends checked lines only. Both include your instructions. Filtering does not change scope.",
                    )
                  : t("未启用模型。", "No model enabled. ")}
                {manual}
              </small>
              {service && (
                <div className="study-tools">
                  <div className="study-row">
                    <button
                      className="button small"
                      disabled={!ready || used >= 6 || !instruction.trim()}
                      onClick={() => generate(true, true)}
                    >
                      <Sparkles size={15} />
                      {t("让助手选工具", "Choose tools")}
                    </button>
                    <small>
                      {t(
                        "只发送要求和篇数。工具在本机查找，不发送正文。",
                        "Sends only the goal and source count. Tools run locally.",
                      )}
                    </small>
                  </div>
                  {tools.length > 0 && (
                    <details open>
                      <summary>
                        {t("只读工具", "Read tools")} · {used}/6
                      </summary>
                      {tools.map((x, j) => (
                        <small key={j}>
                          <Check size={13} /> {labelsByTool[x.name]} · {x.hits}{" "}
                          {t("行", "lines")}
                        </small>
                      ))}
                    </details>
                  )}
                </div>
              )}
              {search}
              {sources.map((s, d) => (
                <StudySource
                  key={s.id}
                  {...{ s, d, lines, setLines, extend, matches }}
                />
              ))}
              {service && scanSpace < 0 && (
                <small>
                  {t(
                    "资料超过上下文，请手动选行后生成计划。",
                    "Context exceeded. Select individual lines to generate a plan.",
                  )}
                </small>
              )}
              {lines.length > 8 && (
                <small>
                  {t(
                    "手动整理一次最多选择 8 行。",
                    "Manual review accepts at most eight lines.",
                  )}
                </small>
              )}
              {calls >= 4 && (
                <small>
                  {t(
                    "本次模型请求已达上限，仍可手动整理。",
                    "Request limit reached. Continue manually.",
                  )}
                </small>
              )}
              <details open={!!lines.length}>
                <summary>
                  {t("已选原文", "Selected passages")} · {lines.length}/16
                </summary>
                {lines.map(([d, n]) => (
                  <p key={d + ":" + n}>
                    <small>
                      [{d}] L{n}　
                      {sources[d - 1].text.split("\n")[n - 1].trim()}
                    </small>
                  </p>
                ))}
              </details>
            </>
          )}
          {stage === "plan" && !approved && (
            <>
              <label className="sw-field">
                {t("写入位置", "Save to")}
                <select
                  value={targetId}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">
                    {t("新建 Markdown 笔记", "New Markdown note")}
                  </option>
                  <option value="card">
                    {t("新建知识卡片", "New knowledge card")}
                  </option>
                  {destinationOptions.map((d) => (
                    <option value={d.id} key={d.id}>
                      {t("追加至 ", "Append to ")}
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
              {dest && (
                <details>
                  <summary>
                    {t("目标文档末尾", "End of destination note")}
                  </summary>
                  <pre>
                    {charCount(dest.text) < dest.total
                      ? t(
                          "文档过长，请先单独核对。",
                          "Check long document separately.",
                        )
                      : dest.text.slice(-400)}
                  </pre>
                </details>
              )}
              <label className="sw-field">
                {dest
                  ? t("小节标题", "Section title")
                  : t("笔记标题", "Note title")}
                <input
                  value={title}
                  maxLength={100}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <div role="status" className="study-review-count">
                {t(`已采纳 ${items.filter(item=>item.checked).length} / ${items.length} 条`,`Selected ${items.filter(item=>item.checked).length} of ${items.length}`)}
              </div>
              <small>
                {t(
                  "请对照完整原句逐项勾选。修改内容或排期后需要重新勾选。",
                  "Review each original line. Reselect after editing content or dates.",
                )}
              </small>
              {items.map((i) => (
                <Item
                  key={i.id}
                  sources={sources}
                  value={i}
                  onUpdate={(changes) =>
                    setItems((prev) =>
                      prev.map((j) =>
                        i.id === j.id
                          ? { ...j, checked: false, ...changes }
                          : j,
                      ),
                    )
                  }
                />
              ))}
              {preview && (
                <details>
                  <summary>{t("查看 Markdown", "Review Markdown")}</summary>
                  <pre>{preview.body}</pre>
                </details>
              )}
            </>
          )}
          {approved && (
            <div className="study-confirm">
              <h3>
                {approved.plan.destination
                  ? t("追加到", "Append to")
                  : t("新建", "Create")}{" "}
                · {approved.plan.title}
              </h3>
              <small>
                {approved.plan.tasks.length} {t("项任务", "tasks")} ·{" "}
                {t(
                  "仅写入此文档。以下是完整新增内容。",
                  "Only this document will change. All additions are shown below.",
                )}
              </small>
              <pre>{approved.plan.body}</pre>
              <small>
                {t(
                  "五分钟内有效。资料或目标变化后需重新核对。",
                  "Valid for five minutes. Changes invalidate this preview.",
                )}
              </small>
            </div>
          )}
          {history && (
            <>
              <small>
                {t(
                  "最近 25 次写入。仅原样保留的笔记可以撤销。撤销新建会把笔记连同任务移到回收站。",
                  "Last 25 writes. Only unchanged notes can be undone. Undoing creation moves the note and tasks to Trash.",
                )}
              </small>
              {!history.length && (
                <p>{t("暂无写入记录。", "No writes yet.")}</p>
              )}
              {history.map((r) => {
                const doc = docs.find((d) => d.id === r.document);
                return (
                  <article key={r.operation}>
                    <div className="study-row">
                      <strong>{r.title}</strong>
                      <small>
                        {r.before ? t("追加", "Append") : t("新建", "Create")} ·{" "}
                        {r.tasks} {t("项任务", "tasks")} ·{" "}
                        {r.status === "applied"
                          ? t("已写入", "Saved")
                          : r.status === "undone"
                            ? t("已撤销", "Undone")
                            : r.status === "pending"
                              ? t("未确认写入", "Unconfirmed")
                              : t("文档已变化", "Changed")}
                      </small>
                    </div>
                    <div className="study-row">
                      {doc && !items.length && (
                        <button
                          className="button small"
                          onClick={() => onOpen(doc)}
                        >
                          {t("打开", "Open")}
                        </button>
                      )}
                      {r.status === "applied" &&
                        (confirm === r.operation ? (
                          <>
                            <button
                              className="button small"
                              onClick={() => setConfirm("")}
                            >
                              {t("取消", "Cancel")}
                            </button>
                            <button
                              className="button small danger"
                              onClick={() => void commit(r)}
                            >
                              {r.before
                                ? t("确认撤销追加", "Undo append")
                                : t("确认移至回收站", "Move to Trash")}
                            </button>
                          </>
                        ) : (
                          <button
                            className="button small"
                            onClick={() => setConfirm(r.operation)}
                          >
                            {t("撤销", "Undo")}
                          </button>
                        ))}
                    </div>
                  </article>
                );
              })}
            </>
          )}
        </fieldset>
      </div>
      <div className="sw-feedback">
        {stage === "review" && service && (
          <small>
            {service.name} · {service.target.model} · {service.target.address} ·{" "}
            {t("请求", "Requests")} {calls}/4
          </small>
        )}
        {discard ? (
          <p role="alert">
            {t(
              "关闭会丢弃未写入的计划。",
              "Closing discards the unsaved plan.",
            )}
          </p>
        ) : (
          <>
            <p role="status">{busy || notice}</p>
            {!!busy && request.current && (
              <small>
                {t(
                  "已发送的请求可能计费。",
                  "Sent requests may incur charges.",
                )}
              </small>
            )}
            {issue && stage === "plan" && !approved && (
              <button className="button small" onClick={reviewAgain}>
                {t("重新核对版本", "Recheck versions")}
              </button>
            )}
            {(issue || (stage === "plan" && validation)) && (
              <p role="alert">{issue || validation}</p>
            )}
          </>
        )}
      </div>
      <footer className="modal-actions">
        {busy ? (
          request.current && (
            <button className="button" onClick={stop}>
              {t("停止", "Stop")}
            </button>
          )
        ) : discard ? (
          <>
            <button className="button" onClick={() => setDiscard(false)}>
              {t("继续编辑", "Keep editing")}
            </button>
            <button className="button danger" onClick={onClose}>
              {t("放弃计划", "Discard")}
            </button>
          </>
        ) : (
          <>
            {stage === "start" && (
              <>
                <button className="button" onClick={close}>
                  {t("取消", "Cancel")}
                </button>
                <button
                  className="button primary"
                  disabled={!ids.length}
                  onClick={inspect}
                >
                  {t("核对原文", "Review sources")}
                </button>
              </>
            )}
            {stage === "review" && (
              <>
                <button
                  className="button"
                  onClick={() => {
                    setSources([]);
                    setTools([]);
                    setIssue("");
                    setNotice("");
                  }}
                >
                  {t("重选资料", "Sources")}
                </button>
                {service && (
                  <button
                    className="button"
                    disabled={!ready || scanSpace < 0 || !instruction.trim()}
                    onClick={() => generate(true)}
                  >
                    {t("查找依据", "Find evidence")}
                  </button>
                )}
                <button
                  className={"button" + (!ready ? " primary" : "")}
                  disabled={!lines.length || lines.length > 8}
                  onClick={() => {
                    setItems(
                      lines.map(([d, n]) =>
                        propose(
                          sources,
                          d,
                          n,
                          "note",
                          sources[d - 1].text
                            .split("\n")
                            [n - 1].trim()
                            .slice(0, 500),
                        ),
                      ),
                    );
                    setIssue("");
                    setNotice("");
                  }}
                >
                  {t("手动整理", "Manual")}
                </button>
                {service && (
                  <button
                    className="button primary"
                    disabled={!ready || !lines.length || !instruction.trim()}
                    onClick={() => generate(false)}
                  >
                    {t("生成计划", "Draft plan")}
                  </button>
                )}
              </>
            )}
            {approved && (
              <>
                <button
                  className="button"
                  onClick={() => setApproval(undefined)}
                >
                  {t("返回核对", "Back to review")}
                </button>
                <button className="button primary" onClick={() => commit()}>
                  {t("确认写入", "Save selected")} ·{" "}
                  {approved.plan.bindings.length}
                </button>
              </>
            )}
            {stage === "plan" && !approved && (
              <>
                <button
                  className="button"
                  onClick={() => {
                    retain(items.map((i) => i.text).join("\n\n"));
                    setItems([]);
                    setIssue("");
                    setNotice("");
                  }}
                >
                  {t("重做计划", "Start over")}
                </button>
                <button
                  className="button"
                  disabled={!preview}
                  onClick={() =>
                    void Promise.resolve()
                      .then(() =>
                        navigator.clipboard.writeText(
                          taskRetrievalText(preview!.body),
                        ),
                      )
                      .then(() => {
                        setIssue("");
                        setNotice(t("已复制草稿。", "Draft copied."));
                      })
                      .catch(() =>
                        setIssue(
                          t(
                            "请在 Markdown 预览中手动复制。",
                            "Copy manually from the Markdown preview.",
                          ),
                        ),
                      )
                  }
                >
                  {t("复制草稿", "Copy draft")}
                </button>
                <button
                  className="button primary"
                  disabled={!preview || !targetReady}
                  onClick={() => prepare()}
                >
                  {t("预览写入", "Preview changes")} ·{" "}
                  {items.filter((i) => i.checked).length}
                </button>
              </>
            )}
            {stage === "history" && (
              <>
                <button
                  className="button"
                  onClick={() => {
                    setHistory(undefined);
                    setIssue("");
                    setNotice("");
                  }}
                >
                  {t("返回", "Back")}
                </button>
                <button className="button primary" onClick={close}>
                  {t("完成", "Done")}
                </button>
              </>
            )}
          </>
        )}
      </footer>
    </ModalDialog>
  );
}
