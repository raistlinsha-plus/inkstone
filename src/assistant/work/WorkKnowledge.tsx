import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { knowledgeFollowups } from "./skills";
import { threadId } from "./workThreads";
import {
  ProgressStrip,
  ExcerptReview,
  separateSources,
  remember,
  recall,
  type Position,
} from "./knowledgeReview";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  FileText,
  FolderOpen,
  Layers,
  Network,
  RefreshCw,
  Search,
  ShieldCheck,
  TableProperties,
  Undo2,
} from "lucide-react";
import { translate as t } from "../../i18n";
import {
  blocked,
  conflicting,
  defaults,
  goals,
  organize,
  toggle,
  type Job,
  type Settings,
  type QueueControl,
} from "../../space/organizeApi";
import { errorMessage, type WorkController } from "./useWork";
import type { Sources } from "./WorkComposer";
import type { WorkAttachment } from "./api";
import "./knowledge.css";

type Anchor = { doc: string; line: number; quote: string };
type Props = {
  work: WorkController;
  sources?: Sources;
  request: NonNullable<WorkController["knowledge"]>;
};
type Tab = "wiki" | "graph" | "review";
const maxReferences = 12;
function managedElsewhere(job: Job) {
  return !!(
    job.watching ||
    (job.queue && (!job.queue.work || job.queue.budget)) ||
    job.remote ||
    job.busy ||
    (job.token && !goals.every((g) => job.goals?.includes(g)))
  );
}
export function selectable(job: Job) {
  const partial = new Set(job.docs.filter((d) => d.partial).map((d) => d.id));
  const unsafe = new Set(
    job.result?.topics
      .filter((x) => x.sections.some((a) => partial.has(a.doc)))
      .map((x) => x.id),
  );
  for (const f of job.result?.facts ?? [])
    if (blocked(f) || partial.has(f.doc)) unsafe.add(f.id);
  return { unsafe, checked: defaults(job).filter((id) => !unsafe.has(id)) };
}
function anchors(job: Job, keys: string[]) {
  const unique = new Map<string, Anchor>();
  const include = (a: Anchor) => {
    if (a.quote.trim()) unique.set(JSON.stringify([a.doc, a.line, a.quote]), a);
  };
  for (const x of job.result?.topics ?? [])
    if (keys.includes(x.id)) x.sections.forEach(include);
  for (const x of job.result?.facts ?? []) if (keys.includes(x.id)) include(x);
  return separateSources(Array.from(unique.values()));
}
export default function WorkKnowledge({ work, sources, request }: Props) {
  const project = sources?.project;
  const available =
    !!project && (!request.project || request.project === project);
  const docs = available
    ? sources!.documents().flatMap((path) => {
        const doc = sources!.describe?.(path);
        return doc && /\.(md|markdown|txt)$/i.test(path)
          ? [{ ...doc, path, dirty: path === sources!.dirtyPath }]
          : [];
      })
    : [];
  const byId = new Map(docs.map((d) => [d.id, d]));
  const [ids, setIds] = useState<string[]>(request.ids ?? []);
  const [job, setJob] = useState<Job>();
  const [selecting, choose] = useState(!request.ids?.length);
  const batchLimit = job?.batchLimit ?? 20;
  const scopeLimit = job?.scopeLimit ?? 10_000;
  const [watch, setWatch] = useState(false),
    [imports, setImports] = useState(false);
  const [page, setPage] = useState(0);
  const position = useRef<Position | undefined>(undefined);
  const [checked, check] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("wiki");
  const [search, find] = useState("");
  const [busy, setBusy] = useState("");
  const [info, say] = useState("");
  const [error, fail] = useState("");
  const [confirm, ask] = useState(false);
  const active = useRef(false),
    pending = useRef(false),
    viewport = useRef<HTMLDivElement>(null);
  const [running, setRunning] = useState("");
  const alive = () => active.current && sources?.sameSpace() && available;
  const managed = job && managedElsewhere(job);
  const queue = job?.queue?.work && !managed ? job.queue : undefined;
  const queueOnly = !!queue && !queue.active && !job?.applied;
  const usable = ids.filter((id) => byId.has(id) && !byId.get(id)?.dirty);
  const dirty = job?.docs.some((d) => !byId.has(d.id) || byId.get(d.id)?.dirty);
  const filtered = docs.filter((d) =>
    (d.title + " " + d.path)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const useQueue = usable.length > batchLimit || watch;
  const pageSize = 80;
  const currentPage = Math.max(
    0,
    Math.min(page, Math.ceil(filtered.length / pageSize) - 1),
  );
  const idSet = new Set(ids);
  const guard = async (label: string, action: () => Promise<void>) => {
    if (pending.current) return;
    if (!alive()) {
      fail(
        t(
          "空间已切换，请返回工作重新选择。",
          "Space changed. Return to Work and select again.",
        ),
      );
      return;
    }
    pending.current = true;
    setBusy(label);
    fail("");
    say("");
    try {
      await action();
    } catch (e) {
      if (alive()) fail(errorMessage(e));
    } finally {
      if (active.current) setRunning("");
      pending.current = false;
      if (active.current) setBusy("");
    }
  };
  function show(next: Job, resume = false) {
    if (!alive()) return;
    const draft =
      resume && !next.stale && next.result ? recall(project!, next) : undefined;
    setJob(next);
    ask(false);
    const defaults = selectable(next);
    check(
      ((!next.applied && draft?.checked) || defaults.checked).filter(
        (id) => !defaults.unsafe.has(id),
      ),
    );
    setTab(draft?.tab ?? (next.result?.topics.length ? "wiki" : "graph"));
    choose(false);
    requestAnimationFrame(() => {
      if (viewport.current) viewport.current.scrollTop = draft?.scroll ?? 0;
    });
  }
  async function generate(old: Job) {
    if (!usable.length || usable.length > scopeLimit || !alive()) return;
    const options: Settings = {
      ids: usable,
      goals: [...goals],
      watch,
      includeImports: watch && imports,
      limit: 0,
      remote: false,
    };
    if (useQueue) {
      const scope = { ...options, previousToken: old.token };
      const estimate = await organize(project!, "queueEstimate", scope);
      if (!alive()) return;
      const started = await organize(project!, "queueStart", {
        ...scope,
        token: estimate.token,
      });
      show(started);
      return;
    }
    const preview = await organize(project!, "preview", options);
    if (!alive()) return;
    if (!preview.docs.length)
      throw Error(
        t(
          "没有可读的正文，请选择其他文档。",
          "No readable text. Choose other notes.",
        ),
      );
    setRunning(preview.token);
    const next = await organize(project!, "run", {
      ...options,
      token: preview.token,
      previousToken: old.token,
    });
    show(next);
  }
  function load(start = false) {
    return guard(t("正在检查资料…", "Checking sources…"), async () => {
      const last = await organize(project!, "status");
      if (!alive()) return;
      setJob(last);
      if (managedElsewhere(last)) {
        choose(true);
        return;
      }
      if (
        start &&
        request.ids?.length &&
        !last.token &&
        usable.length === ids.length &&
        usable.length <= scopeLimit
      ) {
        await generate(last);
        return;
      }
      if (last.token) {
        if (
          start &&
          request.ids?.length &&
          (ids.length !== last.docs.length ||
            last.docs.some((d) => !ids.includes(d.id)))
        ) {
          choose(true);
          return;
        }
        setIds(last.docs.map((d) => d.id));
        show(last, true);
        if (request.update && !last.stale)
          say(
            t(
              "已检查来源，当前批次没有新变化。",
              "Sources checked. This batch is up to date.",
            ),
          );
      } else choose(true);
    });
  }
  useEffect(() => {
    active.current = true;
    const handle = window.setTimeout(() => void load(true), 0);
    return () => {
      active.current = false;
      window.clearTimeout(handle);
    };
  }, [project, request]);
  useEffect(() => {
    if (
      !selecting &&
      job?.token &&
      !job.stale &&
      job.result &&
      project &&
      !managed
    ) {
      const snapshot = {
        token: job.token,
        tab,
        checked,
        scroll: viewport.current?.scrollTop ?? 0,
      };
      position.current = snapshot;
      const save = () => remember(project, snapshot);
      save();
      let timer: number | undefined;
      const delayed = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(save, 300);
      };
      const area = viewport.current;
      area?.addEventListener("scroll", delayed, { passive: true });
      window.addEventListener("pagehide", save);
      return () => {
        area?.removeEventListener("scroll", delayed);
        window.removeEventListener("pagehide", save);
        window.clearTimeout(timer);
        save();
        position.current = undefined;
      };
    }
  }, [project, selecting, job, tab, checked, managed]);
  useEffect(() => {
    if (!queue || !project || selecting || !job) return;
    let observing = true,
      reading = false;
    const inspect = async () => {
      if (!observing || reading || pending.current || !alive()) return;
      reading = true;
      try {
        const next = await organize(project, "status");
        if (!observing || pending.current || !alive()) return;
        if (next.token !== job.token) {
          fail(
            t(
              "整理进度已在其他窗口更新，请重新检查。",
              "Review changed elsewhere. Recheck the batch.",
            ),
          );
          return;
        }
        if (
          JSON.stringify(next.queue) !== JSON.stringify(job.queue) ||
          next.stale !== job.stale
        )
          setJob(next);
      } catch (e) {
        if (observing && alive()) fail(errorMessage(e));
      } finally {
        reading = false;
      }
    };
    const unlisten = listen<string>("organize-change", (e) => {
      if (e.payload === project) void inspect();
    }).catch(() => undefined);
    const poll = queue.scanning
      ? window.setInterval(() => void inspect(), 1200)
      : undefined;
    return () => {
      observing = false;
      window.clearInterval(poll);
      void unlisten.then((off) => off?.());
    };
  }, [project, job, selecting, request]);
  function control(action: QueueControl) {
    if (!job || !queue || managed) return;
    void guard(t("正在检查批次…", "Checking batch…"), async () => {
      const next = await organize(project!, action, { token: job.token });
      if (!alive()) return;
      if (
        ["queuePause", "queueResume", "queueScan", "queueRetry"].includes(
          action,
        )
      ) {
        setJob(next);
        if (
          !next.stale &&
          next.result &&
          next.token !== job.token &&
          position.current
        )
          position.current.token = next.token;
      } else {
        show(next);
        setIds(next.docs.map((d) => d.id));
      }
    });
  }
  function mutate(action: "apply" | "undo" | "refresh") {
    if (!job || managed || (dirty && action !== "refresh")) return;
    void guard(t("正在核对原文…", "Verifying sources…"), async () => {
      const next = await organize(project!, action, {
        token: job.token,
        ...(action === "apply"
          ? { selected: checked, aliases: job.aliases ?? {} }
          : {}),
      });
      show(next);
      if (action === "undo") say(t("已撤销这批写入。", "Batch undone."));
      if (action === "refresh")
        say(
          next.token === job.token
            ? t("资料没有变化。", "Up to date.")
            : t(
                "已重新核对。请查看变化后再保存。",
                "Updated. Review the changes before saving.",
              ),
        );
    });
  }
  const facts = job?.result?.facts ?? [],
    topics = job?.result?.topics ?? [];
  const overlaps = conflicting(facts, job?.aliases ?? {});
  const review = facts.filter((f) => f.risk || overlaps.has(f.id));
  const unsafe = job ? selectable(job).unsafe : new Set<string>();
  const locked =
    !!queue?.paused || !!busy || !!job?.applied || !!dirty || !!job?.stale;
  const selected = job ? anchors(job, checked) : [];
  const draft =
    work.current && !work.current.external
      ? work.drafts?.current.get(threadId(work.current))
      : work.draft?.current;
  const excerpts = [
    draft?.contextSource,
    ...(draft?.references ?? [])
      .filter((r) => r.checked)
      .map((r) => r.attachment),
  ].filter(
    (a): a is WorkAttachment =>
      !!a &&
      !!a.text.trim() &&
      (!a.root || a.root === sources?.root) &&
      !!(a.page || (a.bookId && a.chapter && a.paragraph)),
  );
  const capacity = Math.max(
    0,
    maxReferences -
      (draft?.contextSource ? 1 : 0) -
      (draft?.references?.filter((r) => r.checked).length ?? 0),
  );
  const passages = selected.slice(0, capacity);
  function continueWith(key: string) {
    if (!job || !alive() || job.stale || dirty || !selected.length) return;
    const refs: WorkAttachment[] = [];
    for (const a of passages) {
      const d = job.docs.find((d) => d.id === a.doc),
        source = byId.get(a.doc);
      if (!d || !source || !d.text.split("\n")[a.line - 1]?.includes(a.quote)) {
        fail(t("来源已变化，请重新核对。", "Source changed. Check again."));
        return;
      }
      refs.push({
        documentId: a.doc,
        root: sources!.root,
        path: source.path,
        version: d.hash,
        line: a.line,
        text: a.quote,
        label: d.title,
      });
    }
    work.pickSkill(key, refs);
  }
  const source = (a: Anchor) => (
    <details className="wk-cite" key={a.doc + ":" + a.line + ":" + a.quote}>
      <summary>
        <FileText size={13} />
        {byId.get(a.doc)?.title} · {t("第 " + a.line + " 行", "Line " + a.line)}
      </summary>
      <blockquote>{a.quote}</blockquote>
      {job?.docs.find((d) => d.id === a.doc)?.hash && (
        <small>
          {t("来源版本", "Source revision")} ·{" "}
          {job.docs.find((d) => d.id === a.doc)?.hash?.slice(0, 8)}
        </small>
      )}
      {sources?.openDocument && byId.has(a.doc) && (
        <button
          type="button"
          onClick={() => sources.openDocument!(byId.get(a.doc)!.path, a.line)}
        >
          {t("查看原文", "Open source")} <ChevronRight size={13} />
        </button>
      )}
    </details>
  );
  const pick = (id: string, title: string) => (
    <input
      type="checkbox"
      aria-label={title}
      disabled={locked || unsafe.has(id)}
      checked={checked.includes(id)}
      onChange={() => job && check(toggle(job, checked, id))}
    />
  );
  const advanced = (
    <button
      type="button"
      onClick={() => sources?.advanced?.(usable)}
      disabled={!!busy}
    >
      {t("高级整理", "Advanced")} <ChevronRight size={14} />
    </button>
  );
  return (
    <section
      className="wk-stage"
      aria-label={t("整理知识库", "Organize knowledge")}
    >
      <div className="wk-bar">
        <button onClick={work.closeKnowledge} disabled={!!busy}>
          <ArrowLeft size={15} />
          {t("返回工作", "Back to work")}
        </button>
        {available && (
          <>
            <span>{sources?.name}</span>
            {advanced}
          </>
        )}
      </div>
      <div
        ref={viewport}
        className="wk-scroll"
        onScroll={(e) => {
          if (position.current && !selecting)
            position.current.scroll = e.currentTarget.scrollTop;
        }}
      >
        <div className="wk-inner">
          {!available ? (
            <div className="wk-intro">
              <FolderOpen size={26} />
              <h2>{t("先打开一个文档空间", "Open a document space first")}</h2>
              <p>
                {t(
                  "在文档中选择已保存的笔记，再点「整理知识库」。工作草稿和摘录会保留。",
                  "Select saved notes in Documents and choose Organize knowledge. Your draft and excerpts are kept.",
                )}
              </p>
            </div>
          ) : (
            <>
              {error && (
                <div role="alert">
                  {error}{" "}
                  <button disabled={!!busy} onClick={() => void load()}>
                    {t("重新检查", "Check again")}
                  </button>
                </div>
              )}
              {info && <p role="status">{info}</p>}
              {busy && (
                <p role="status">
                  {busy}{" "}
                  {running && (
                    <button
                      onClick={() =>
                        void organize(project!, "cancel", {
                          token: running,
                        }).catch((e) => fail(errorMessage(e)))
                      }
                    >
                      {t("停止", "Stop")}
                    </button>
                  )}
                </p>
              )}
              {selecting && (
                <ExcerptReview
                  project={project!}
                  items={excerpts}
                  check={() => work.pickSkill("check", [])}
                  disabled={!!busy}
                />
              )}
              {queue && !selecting && job && (
                <ProgressStrip
                  job={job}
                  queue={queue}
                  busy={!!busy}
                  run={control}
                  edit={() => {
                    setIds([]);
                    choose(true);
                    ask(false);
                  }}
                />
              )}
              {managed ? (
                <div className="wk-intro">
                  <Layers size={26} />
                  <h2>{t("继续已有的整理", "Continue the existing batch")}</h2>
                  <p>
                    {t(
                      "当前空间已有专项整理、队列或模型任务。已保留原进度和权限，前往高级整理继续。",
                      "An existing custom batch, queue or model job is protected. Continue in Advanced.",
                    )}
                  </p>
                  {advanced}
                  <button disabled={!!busy} onClick={() => void load()}>
                    {t("刷新", "Refresh")}
                  </button>
                </div>
              ) : queueOnly && !selecting ? null : selecting ? (
                <>
                  <div className="wk-intro">
                    <h2>
                      {t(
                        "把笔记整理成专题和图谱",
                        "Turn notes into topics and a graph",
                      )}
                    </h2>
                    <p>
                      <ShieldCheck size={15} />
                      {t(
                        "只在本机读取你选中的已保存文档。先查看结果，再决定保存哪些内容。",
                        "Only selected, saved notes are read locally. Preview and choose what to save.",
                      )}
                    </p>
                  </div>
                  {job?.token && (
                    <div className="wk-notice">
                      <button onClick={() => show(job, true)}>
                        {t("查看上一批", "Last batch")} · {job.docs.length}{" "}
                        <ChevronRight size={14} />
                      </button>
                      {confirm && (
                        <p>
                          {job.canUndo
                            ? t(
                                "开始新批次后，将无法在这里撤销上一批写入。",
                                "Starting over ends undo for the last batch.",
                              )
                            : t(
                                "新批次将替换上次整理预览，已保存的资料不变。",
                                "Replace the last preview. Saved data stays intact.",
                              )}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="wk-policy">
                    <label>
                      <input
                        type="checkbox"
                        checked={watch}
                        disabled={!!busy}
                        onChange={(e) => {
                          setWatch(e.target.checked);
                          setImports(false);
                          ask(false);
                        }}
                      />
                      {t("跟踪所选文档的变化", "Watch selected notes")}
                    </label>
                    {watch && (
                      <label>
                        <input
                          type="checkbox"
                          checked={imports}
                          disabled={!!busy}
                          onChange={(e) => {
                            setImports(e.target.checked);
                            ask(false);
                          }}
                        />
                        {t(
                          "包含此空间以后导入的文本笔记",
                          "Include future text imports in this space",
                        )}
                      </label>
                    )}
                    {useQueue && (
                      <small>
                        {t("本机分批核对，每批最多", "Local review, up to")}{" "}
                        {batchLimit}{" "}
                        {t(
                          "篇。仅扫描变化，保存仍需确认。",
                          "notes per batch. Scanning never saves changes.",
                        )}
                      </small>
                    )}
                  </div>
                  <div className="wk-filter">
                    <Search size={15} />
                    <input
                      type="search"
                      value={search}
                      aria-label={t("查找文档", "Find notes")}
                      placeholder={t("查找文档", "Find notes")}
                      onChange={(e) => {
                        setPage(0);
                        find(e.target.value);
                      }}
                    />
                    <button
                      disabled={!!busy}
                      onClick={() => {
                        setIds([
                          ...new Set([
                            ...ids,
                            ...filtered
                              .filter((d) => !d.dirty)
                              .map((d) => d.id),
                          ]),
                        ]);
                        ask(false);
                      }}
                    >
                      {search
                        ? t("全选匹配项", "Add matches")
                        : t("选择全部", "Select all")}{" "}
                      · {filtered.filter((d) => !d.dirty).length}
                    </button>
                    <button
                      disabled={!!busy}
                      onClick={() => {
                        setIds([]);
                        ask(false);
                      }}
                    >
                      {t("清空", "Clear")}
                    </button>
                  </div>
                  {!docs.length && (
                    <p>
                      {t(
                        "这个空间没有已保存的 Markdown 或文本笔记。PDF 和书摘可留在工作草稿中查证。",
                        "No saved Markdown or text notes. Check PDF and book excerpts in your work draft.",
                      )}
                    </p>
                  )}
                  {filtered
                    .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                    .map((d) => (
                      <label className="wk-row" key={d.id} title={d.path}>
                        <input
                          type="checkbox"
                          checked={idSet.has(d.id)}
                          disabled={d.dirty || !!busy}
                          onChange={() => {
                            ask(false);
                            setIds(
                              ids.includes(d.id)
                                ? ids.filter((k) => k !== d.id)
                                : [...ids, d.id],
                            );
                          }}
                        />
                        <FileText size={16} />
                        <span>{d.title}</span>
                        <small>
                          {d.dirty
                            ? t("请先保存", "Save first")
                            : d.path.includes("/")
                              ? d.path.slice(0, d.path.lastIndexOf("/"))
                              : ""}
                        </small>
                      </label>
                    ))}
                  {docs.length > 0 && !filtered.length && (
                    <p>{t("没有匹配的文档。", "No matching notes.")}</p>
                  )}
                  {filtered.length > pageSize && (
                    <div className="wk-pages">
                      <button
                        disabled={currentPage === 0}
                        onClick={() => {
                          setPage(currentPage - 1);
                          viewport.current?.scrollTo(0, 0);
                        }}
                      >
                        {t("上一页", "Previous")}
                      </button>
                      <span>
                        {currentPage + 1} /{" "}
                        {Math.ceil(filtered.length / pageSize)}
                      </span>
                      <button
                        disabled={
                          (currentPage + 1) * pageSize >= filtered.length
                        }
                        onClick={() => {
                          setPage(currentPage + 1);
                          viewport.current?.scrollTo(0, 0);
                        }}
                      >
                        {t("下一页", "Next")}
                      </button>
                    </div>
                  )}
                </>
              ) : (
                job && (
                  <>
                    <header className="wk-intro">
                      <h2>
                        {job.applied
                          ? t("已保存所选内容", "Selection saved")
                          : t("核对整理结果", "Review your collection")}
                      </h2>
                      <p>
                        {job.docs.length} {t("篇文档", "notes")} ·{" "}
                        {t("本机整理", "On device")}{" "}
                        {job.changed?.length
                          ? " · " +
                            job.changed.length +
                            t(" 篇有变化", " changed")
                          : ""}
                        {!queue && (
                          <button
                            onClick={() => {
                              setIds(job.docs.map((d) => d.id));
                              choose(true);
                            }}
                            disabled={!!busy}
                          >
                            {t("更换资料", "Change sources")}
                          </button>
                        )}
                      </p>
                      {!job.applied && !job.stale && !dirty && (
                        <p>
                          {t(
                            "所选专题将存为待审草稿，所选事实会写入图谱和属性表。",
                            "Topics become drafts. Selected facts update the graph and fields.",
                          )}
                        </p>
                      )}
                      {job.result?.warnings?.includes("limited") && (
                        <p>
                          {t(
                            "当前仅显示部分结果。缩小范围可查看更多原句。",
                            "Partial results. Select fewer sources to see more passages.",
                          )}
                        </p>
                      )}
                      {job.applied && job.notes.includes("sessionUndo") && (
                        <p>
                          {t(
                            "本次修改较大，仅本次运行可撤销。",
                            "Large edit. Undo is available for this session only.",
                          )}
                        </p>
                      )}
                      {job.applied && (
                        <div className="wk-receipt" role="status">
                          {job.saved?.includes("wiki") && (
                            <span>
                              {t("Wiki 草稿待审核", "Wiki drafts pending")}
                            </span>
                          )}
                          {job.saved?.includes("graph") && (
                            <span>{t("图谱已更新", "Graph updated")}</span>
                          )}
                          {job.saved?.includes("fields") && (
                            <span>{t("属性已更新", "Properties updated")}</span>
                          )}
                          {job.notes.includes("wikiSkipped") && (
                            <span>
                              {t("部分专题未写入", "Some topics skipped")}
                            </span>
                          )}
                          {job.notes.includes("graphSkipped") && (
                            <span>
                              {t("部分关系未写入", "Some links skipped")}
                            </span>
                          )}
                          {job.notes.includes("fieldsSkipped") && (
                            <span>
                              {t("部分属性未写入", "Some fields skipped")}
                            </span>
                          )}
                          {job.saved?.includes("graph") && sources?.graph && (
                            <button onClick={sources.graph}>
                              {t("打开图谱", "Open graph")}{" "}
                              <ChevronRight size={14} />
                            </button>
                          )}
                          {sources?.topics && (
                            <button onClick={sources.topics}>
                              {t("打开专题", "Open topics")}{" "}
                              <ChevronRight size={14} />
                            </button>
                          )}
                        </div>
                      )}
                    </header>
                    {(job.skipped > 0 || job.docs.some((d) => d.partial)) && (
                      <p>
                        {t("未读取", "Skipped")} {job.skipped} ·{" "}
                        {t(
                          "仅节选，需在高级整理中核对",
                          "Excerpts only, review in Advanced",
                        )}{" "}
                        {job.docs.filter((d) => d.partial).length}
                      </p>
                    )}
                    {job.stale || dirty ? (
                      <p role="status">
                        {t(
                          "部分来源已更改或不可用。请保存文档并重新检查。",
                          "Sources changed or unavailable. Save changes and recheck.",
                        )}
                      </p>
                    ) : (
                      <>
                        <div className="wk-tabs">
                          {(
                            [
                              [
                                "wiki",
                                BookOpen,
                                t("Wiki 专题", "Wiki"),
                                topics.length,
                              ],
                              [
                                "graph",
                                Network,
                                t("图谱与属性", "Graph & fields"),
                                facts.length,
                              ],
                              [
                                "review",
                                TableProperties,
                                t("待核对", "To review"),
                                review.length,
                              ],
                            ] as const
                          ).map(([key, Icon, name, n]) => (
                            <button
                              key={key}
                              aria-pressed={tab === key}
                              onClick={() => setTab(key)}
                            >
                              <Icon size={15} />
                              {name} <small>{n}</small>
                            </button>
                          ))}
                        </div>
                        {tab === "wiki" ? (
                          topics.length ? (
                            topics.map((x) => (
                              <article key={x.id} className="wk-item">
                                <label>
                                  {pick(x.id, x.title)}
                                  <strong>{x.title}</strong>
                                </label>
                                <p>{x.summary}</p>
                                {x.sections.map(source)}
                              </article>
                            ))
                          ) : (
                            <p>
                              {t(
                                "没有可生成的专题。试试包含标题和段落的笔记。",
                                "No topics found. Try notes with headings and paragraphs.",
                              )}
                            </p>
                          )
                        ) : (tab === "review" ? review : facts).length ? (
                          (tab === "review" ? review : facts).map((f) => (
                            <article key={f.id} className="wk-item">
                              <label>
                                {pick(
                                  f.id,
                                  f.subject + " " + f.field + " " + f.value,
                                )}
                                <span className="wk-node">{f.subject}</span>
                                <span>{f.field} →</span>
                                <strong className="wk-node">
                                  {f.value} {f.unit}
                                </strong>
                              </label>
                              {(f.risk || overlaps.has(f.id)) && (
                                <p>
                                  {unsafe.has(f.id)
                                    ? t(
                                        "原文不完整或指向不明，请先核对。",
                                        "Incomplete or ambiguous source. Check first.",
                                      )
                                    : t(
                                        "请对照原文核实，不自动合并。",
                                        "Check the source before choosing.",
                                      )}
                                </p>
                              )}
                              {source(f)}
                            </article>
                          ))
                        ) : (
                          <p>
                            {tab === "review"
                              ? t(
                                  "没有需要额外核对的属性。",
                                  "No fields need extra review.",
                                )
                              : t(
                                  "未找到明确关系。可在笔记中补充负责人、日期等字段。",
                                  "No explicit links. Add fields such as owner and date.",
                                )}
                          </p>
                        )}
                        {!!selected.length && (
                          <div className="wk-next">
                            <strong>
                              {t(
                                "带着原文继续工作",
                                "Work with source passages",
                              )}
                            </strong>
                            <p>
                              {capacity
                                ? t(
                                    "优先覆盖不同文档，带入草稿",
                                    "Different sources first. Add to draft",
                                  )
                                : t(
                                    "草稿已满，先取消部分引用。",
                                    "Draft full. Uncheck some references.",
                                  )}{" "}
                              {passages.length} / {selected.length}{" "}
                              {t(
                                "段。发送前可核对。",
                                "passages. Review before sending.",
                              )}
                            </p>
                            {knowledgeFollowups().map(
                              ({ id, title: label }) => (
                                <button
                                  key={id}
                                  disabled={!!busy || !passages.length}
                                  onClick={() => continueWith(id)}
                                >
                                  {label}
                                  <ChevronRight size={13} />
                                </button>
                              ),
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )
              )}
            </>
          )}
        </div>
      </div>
      {available && !managed && (selecting || !queueOnly) && (
        <footer className="wk-bar">
          {selecting ? (
            <>
              <span>
                {t("已选", "Selected")} {usable.length}
                {usable.length !== ids.length
                  ? " · " +
                    t("已跳过", "Skipped") +
                    " " +
                    (ids.length - usable.length)
                  : ""}{" "}
                {usable.length > scopeLimit
                  ? t(
                      "请缩小至 " + scopeLimit + " 篇以内",
                      "Select up to " + scopeLimit,
                    )
                  : ""}
              </span>
              <button
                className="work-primary"
                disabled={
                  !job || !usable.length || usable.length > scopeLimit || !!busy
                }
                onClick={() =>
                  job &&
                  (job.token && !confirm
                    ? ask(true)
                    : void guard(
                        t("正在本机整理…", "Organizing locally…"),
                        () => generate(job),
                      ))
                }
              >
                <Layers size={15} />
                {confirm
                  ? t("确认新建批次", "Replace preview")
                  : useQueue
                    ? t("分批整理", "Batch queue")
                    : t("一键整理", "Organize now")}
              </button>
            </>
          ) : (
            job && (
              <>
                {!queue && (
                  <button disabled={!!busy} onClick={() => mutate("refresh")}>
                    <RefreshCw size={14} />
                    {t("检查更新", "Check changes")}
                  </button>
                )}
                {job.applied ? (
                  job.canUndo && (
                    <button
                      disabled={!!busy || !!dirty || job.stale}
                      onClick={() => mutate("undo")}
                    >
                      <Undo2 size={14} />
                      {t("撤销本批", "Undo batch")}
                    </button>
                  )
                ) : (
                  <button
                    className="work-primary"
                    disabled={locked || !checked.length}
                    onClick={() => mutate("apply")}
                  >
                    <Check size={15} />
                    {t("保存所选", "Save selection")} · {checked.length}
                  </button>
                )}
              </>
            )
          )}
        </footer>
      )}
    </section>
  );
}
