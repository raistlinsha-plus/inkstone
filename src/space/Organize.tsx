import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CircleCheck,
  Cloud,
  FileText,
  HardDrive,
  Network,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  TableProperties,
  Undo2,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { documentCount, systemMessage, useLocale } from "../i18n";
import type { LibraryDocument } from "../library";
import { eligibleNotes } from "../library";
import {
  defaults,
  refreshedSelection,
  conflicting,
  mappings,
  validColumn,
  type Aliases,
  goals,
  goalNames,
  organize,
  toggle,
  type Action,
  type Goal,
  type Job,
  type Settings,
  type Estimate,
} from "./organizeApi";
import { words } from "./organizeWords";
import { QueuePanel, Workload } from "./OrganizeQueue";
import ReviewBatch from "./ReviewBatch";
import "./organize.css";

type Props = {
  project: string;
  documents: LibraryDocument[];
  initial?: string[];
  busy: boolean;
  open: (goal: Goal) => void;
  ask?: (text: string) => void;
  onChanged?: () => void;
};
type Step = "setup" | "preview" | "review";
const icons = { fields: TableProperties, graph: Network, wiki: BookOpen };

export default function Organize({
  project,
  documents,
  initial,
  busy,
  open,
  ask,
  onChanged,
}: Props) {
  const { t, language } = useLocale();
  const w = words(language);
  const [batch, setBatch] = useState(!!initial && initial.length > 20);
  const [estimate, setEstimate] = useState<{
    settings: Settings;
    data: Estimate;
  }>();
  const [budget, setBudget] = useState(0);
  const [price, setPrice] = useState(0);
  const [shown, setShown] = useState(100);
  const docs = useMemo(
    () => eligibleNotes(documents, project),
    [documents, project],
  );
  const { sameTitle, allowed } = useMemo(() => {
    const titles = new Set<string>(),
      sameTitle = new Set<string>(),
      allowed = new Set<string>();
    for (const doc of docs) {
      if (titles.has(doc.title)) sameTitle.add(doc.title);
      titles.add(doc.title);
      allowed.add(doc.id);
    }
    return { sameTitle, allowed };
  }, [docs]);
  const [ids, choose] = useState<string[]>(
    () => initial?.filter((id) => allowed.has(id)) ?? [],
  );
  useEffect(() => {
    choose((prev) =>
      prev.some((id) => !allowed.has(id))
        ? prev.filter((id) => allowed.has(id))
        : prev,
    );
  }, [allowed]);
  const chosen = useMemo(() => new Set(ids), [ids]);
  const [goalsOn, setGoals] = useState<Goal[]>([...goals]);
  const [remote, useModel] = useState(false),
    [watch, keep] = useState(false);
  const [includeImports, setIncludeImports] = useState(false);
  const importLabel = t(
    "也接收此空间新导入的笔记（本机，整批最多 20 篇）",
    "Include new imports in this space (local only, 20 notes total)",
  );
  const [cap, setCap] = useState<number>();
  const [filter, search] = useState("");
  const [checkedOnly, showChecked] = useState(false);
  const [last, setLast] = useState<Job>();
  const [plan, setPlan] = useState<{ settings: Settings; job: Job }>();
  const [step, move] = useState<Step>("setup");
  const [selected, select] = useState<string[]>([]);
  const [aliases, setAliases] = useState<Aliases>({});
  const columns = mappings(aliases);
  const valid = Object.values(aliases).every(validColumn);
  function rename(field: string, name: string) {
    const next = { ...aliases, [field]: name };
    setAliases(next);
    if (!validColumn(name)) return;
    const duplicates = conflicting(
      last?.result?.facts.filter((f) => selected.includes(f.id)) ?? [],
      next,
    );
    if (duplicates.size) select(selected.filter((id) => !duplicates.has(id)));
  }
  const [working, setWorking] = useState<Action>("status");
  const [waiting, wait] = useState(true);
  const [progress, updateProgress] = useState<Job>();
  const [error, fail] = useState("");
  const [undo, confirmUndo] = useState(false);
  const [notice, say] = useState("");
  const [reload, load] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const seq = useRef(0);
  const lock = useRef(false);
  const model = !!last?.model;
  const limit = Math.min(ids.length, cap ?? ids.length, 20);
  const list = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    return docs.filter(
      (d) =>
        (!checkedOnly || chosen.has(d.id)) &&
        (!query ||
          (d.title + " " + d.path).toLocaleLowerCase().includes(query)),
    );
  }, [docs, filter, checkedOnly, chosen]);
  useEffect(() => setShown(100), [filter, checkedOnly]);
  const running = !!progress?.busy || (waiting && working === "run");
  const locked = waiting || busy || running;
  const settings = {
    ids,
    goals: goalsOn,
    remote,
    watch,
    limit,
    includeImports: watch && !remote && includeImports,
  };
  const job = step === "preview" ? plan?.job : last;
  const labels = goalNames();
  const descriptions = {
    fields: t("对比预算、日期等字段", "Compare budgets, dates and more"),
    graph: t("找出人物与项目的关系", "Link people and projects"),
    wiki: t("汇总要点和原文", "Collect key points and sources"),
  };
  function top() {
    const area = heading.current?.closest(".sm-body");
    if (area) area.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (error || running) top();
  }, [error, running]);
  function go(to: Step, focus = true) {
    move(to);
    confirmUndo(false);
    fail("");
    say("");
    if (focus) requestAnimationFrame(top);
  }
  function review(value: Job, focus = true, updating = false) {
    setLast(value);
    setEstimate(undefined);
    setPlan(undefined);
    const retain =
      updating &&
      last?.watching &&
      !last.applied &&
      last.result &&
      value.watching &&
      !value.applied;
    const mapping = retain ? aliases : (value.aliases ?? {});
    select(
      retain
        ? refreshedSelection(last, value, selected, mapping)
        : defaults(value),
    );
    const fields = new Set(value.result?.facts.map((f) => f.field));
    setAliases(
      Object.fromEntries(
        Object.entries(mapping).filter(([key]) => fields.has(key)),
      ),
    );
    go(
      value.result ||
        value.stale ||
        value.applied ||
        value.watching ||
        value.queue
        ? "review"
        : "setup",
      focus,
    );
  }
  useEffect(() => {
    const id = ++seq.current;
    wait(true);
    fail("");
    setWorking("status");
    organize(project, "status")
      .then((value) => {
        if (id !== seq.current) return;
        setLast(value);
        if (value.busy) updateProgress(value);
        if (!initial?.length || value.busy || reload)
          review(value, false, reload > 0);
      })
      .catch((e) => {
        if (id === seq.current) fail(systemMessage(String(e)));
      })
      .finally(() => {
        if (id === seq.current) wait(false);
      });
    return () => {
      seq.current++;
    };
  }, [project, reload]);
  useEffect(() => {
    if (!last?.queue || locked || step !== "review" || last.queue.paused)
      return;
    let active = true;
    let fetching = false;
    async function poll() {
      if (lock.current || fetching || !active) return;
      fetching = true;
      try {
        const value = await organize(project, "status");
        if (!active || lock.current) return;
        if (value.token !== last?.token) review(value, false, true);
        else
          setLast(
            (prev) =>
              prev && {
                ...prev,
                queue: value.queue,
                stale: value.stale,
                canUndo: value.canUndo,
              },
          );
      } catch (e) {
        if (active) fail(systemMessage(String(e)));
      } finally {
        fetching = false;
      }
    }
    const off = listen<string>("organize-change", (e) => {
      if (e.payload === project) void poll();
    });
    off.catch(() => {});
    const timer = last.queue.scanning
      ? window.setInterval(poll, 1300)
      : undefined;
    return () => {
      active = false;
      clearInterval(timer);
      void off.then((stop) => stop()).catch(() => {});
    };
  }, [
    project,
    last?.token,
    last?.queue?.scanning,
    last?.queue?.paused,
    locked,
    step,
  ]);
  useEffect(() => {
    if (!last?.watching || last.paused || locked) return;
    let active = true;
    const off = listen<string>("organize-change", (e) => {
      if (active && e.payload === project && !lock.current && step === "review")
        load((v) => v + 1);
    });
    off.catch(() => {});
    return () => {
      active = false;
      void off.then((stop) => stop()).catch(() => {});
    };
  }, [project, last?.watching, last?.paused, locked, step]);
  useEffect(() => {
    if (!running) return;
    const current = seq.current;
    let active = true,
      pending = false;
    const interval = window.setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        const value = await organize(project, "status");
        if (
          !active ||
          current !== seq.current ||
          (!lock.current && !progress?.busy)
        )
          return;
        if (value.busy) updateProgress(value);
        else if (!lock.current) {
          updateProgress(undefined);
          review(value);
        }
      } catch (e) {
        if (active && !lock.current) {
          updateProgress(undefined);
          fail(systemMessage(String(e)));
        }
      } finally {
        pending = false;
      }
    }, 850);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [project, running]);
  async function perform(
    action: Exclude<Action, "status" | "cancel">,
    fromQueue = false,
  ) {
    if (locked || lock.current || (action === "apply" && !valid)) return;
    const id = ++seq.current;
    lock.current = true;
    wait(true);
    setWorking(action);
    fail("");
    say("");
    try {
      const options: Settings =
        fromQueue && last?.queue
          ? {
              ids: last.docs.map((d) => d.id),
              goals: last.goals,
              remote: true,
              watch: false,
              limit: Math.min(
                last.docs.length,
                last.queue.budget - last.queue.used,
              ),
              fromQueue: true,
            }
          : settings;
      const queueSettings: Settings = {
        ...settings,
        remote: false,
        limit: model ? Math.min(ids.length, budget) : 0,
        price: budget ? price : 0,
      };
      const value = await organize(
        project,
        action,
        action === "queueEstimate"
          ? queueSettings
          : action === "queueStart" && estimate
            ? { ...estimate.settings, token: estimate.data.token }
            : action === "preview"
              ? options
              : action === "run" && plan
                ? { ...plan.settings, token: plan.job.token }
                : {
                    token: last?.token,
                    ...(action === "apply"
                      ? {
                          selected,
                          ...(Object.keys(columns).length ||
                          Object.keys(last?.aliases ?? {}).length
                            ? { aliases: columns }
                            : {}),
                        }
                      : {}),
                  },
      );
      if (id !== seq.current) return;
      if (action === "queueEstimate") {
        setEstimate({
          settings: queueSettings,
          data: value as unknown as Estimate,
        });
        go("preview");
      } else if (action === "preview") {
        setPlan({ settings: options, job: value });
        go("preview");
      } else {
        const retainSelection =
          (action === "pause" ||
            action === "resume" ||
            action === "refresh" ||
            ["queuePause", "queueResume", "queueRetry", "queueScan"].includes(
              action,
            )) &&
          last?.result &&
          !last.stale &&
          !value.stale &&
          JSON.stringify(last.result) === JSON.stringify(value.result);
        if (retainSelection) setLast(value);
        else review(value, true, action === "resume" || action === "refresh");
        if (value.busy) updateProgress(value);
        if (action === "apply" || action === "undo") {
          say(
            action === "apply"
              ? t("已保存到本空间", "Saved in this space")
              : t("已撤销本批保存", "Batch save undone"),
          );
          onChanged?.();
        }
      }
    } catch (e) {
      if (id !== seq.current) return;
      if (action === "run") {
        setPlan(undefined);
        go("setup");
        try {
          const current = await organize(project, "status");
          if (id !== seq.current) return;
          setLast(current);
        } catch {
          if (id === seq.current) setLast(undefined);
        }
      }
      fail(systemMessage(String(e)));
    } finally {
      if (id === seq.current) {
        lock.current = false;
        wait(false);
        if (action === "run") updateProgress(undefined);
      }
    }
  }
  const [cancelling, cancel] = useState(false);
  const cancelRun = async () => {
    if (cancelling) return;
    cancel(true);
    try {
      await organize(project, "cancel", {
        token: progress?.token ?? plan?.job.token,
      });
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      cancel(false);
    }
  };
  function setup() {
    if (last?.stale) {
      choose(last.docs.filter((d) => allowed.has(d.id)).map((d) => d.id));
      setGoals(last.goals);
    } else {
      choose([]);
      setGoals([...goals]);
    }
    setBatch(false);
    setEstimate(undefined);
    keep(false);
    setIncludeImports(false);
    useModel(false);
    setCap(undefined);
    setPlan(undefined);
    go("setup");
    showChecked(false);
    search("");
  }
  const maximum = batch ? 10000 : 20;
  const controls = last?.watching && (
    <button
      type="button"
      className="sm-btn"
      disabled={locked}
      onClick={() => perform(last.paused ? "resume" : "pause")}
    >
      {last.paused ? <Play size={14} /> : <Pause size={14} />}
      {last.paused
        ? t("恢复维护", "Resume updates")
        : t("暂停维护", "Pause updates")}
    </button>
  );
  const messages: Record<string, string> = {
    sessionUndo: t(
      "本次修改较大，仅本次运行可撤销。",
      "Large edit. Undo is available for this session only.",
    ),
    importLimit: t(
      "本批已达 20 篇。请另起一批整理其余笔记。",
      "This batch has reached 20 notes. Start a new batch for the rest.",
    ),
    contextLimit: t(
      "部分笔记超出模型长度限制，已改用本机整理。",
      "Some notes exceeded the model limit and were processed locally.",
    ),
    invalidModel: t(
      "无法核对的模型建议已丢弃，保留本机结果。",
      "Unverifiable suggestions were discarded. Local results remain.",
    ),
    modelFailed: t(
      "模型请求失败，剩余笔记已改用本机整理。",
      "Model request failed. Remaining notes were processed locally.",
    ),
    fieldsSkipped: t(
      "为保护已有数据，部分字段未写入，请查看属性表。",
      "Some existing values were protected. Check Properties.",
    ),
    graphSkipped: t(
      "部分内容未写入，请查看知识图谱。",
      "Some items were skipped. Check the knowledge graph.",
    ),
    wikiSkipped: t(
      "部分专题未写入，请查看知识专题。",
      "Some topics were skipped. Check Topics.",
    ),
    changed: t(
      "原文有变，草稿已更新，请重新核对。",
      "Sources changed. Review the updated draft.",
    ),
    limited: t(
      "只展示部分结果。可减少笔记数量后重试。",
      "Showing partial results. Try a smaller batch.",
    ),
  };
  const previousScope = last && (last.result || last.watching || last.queue || last.applied) && (
    <details className="org-source">
      <summary>{t("将替换上批范围 ","Replacing previous scope ")}{last.queue?.size ?? last.docs.length}
        {last.canUndo && t(" · 上批撤销机会将失效"," · Previous undo will expire")}</summary>
      <p>{t("当前批次 ","Current batch ")}{last.docs.map(d=>d.title).join(" · ")} </p>
      <p>{t("原草稿建议 ","Prior suggestions ")}{(last.result?.topics.length || 0)+(last.result?.facts.length || 0)}
        {last.watching || last.queue?.watch ? t(" · 已开启维护"," · Updates enabled"):""}</p>
    </details>);
  const notices =
    step === "review"
      ? Array.from(
          new Set([...(last?.notes ?? []), ...(last?.result?.warnings ?? [])]),
        ).filter((n) => n !== "undone")
      : [];
  const excerpts =
    last?.result?.facts.filter(
      (f) => f.risk === "partial" && selected.includes(f.id),
    ).length ?? 0;
  const topics =
    last?.result?.topics.filter((topic) => selected.includes(topic.id))
      .length ?? 0;
  return (
    <div className="org">
      <div className="sm-between">
        <div className="org-name">
          <h3 ref={heading} tabIndex={-1}>
            {t("自动整理", "Auto organize")}
          </h3>
          <small>
            {step === "setup"
              ? t("选择资料", "Choose notes")
              : step === "preview"
                ? t("核对范围", "Check scope")
                : job?.applied
                  ? t("已保存", "Saved")
                  : t("核对结果", "Review results")}
          </small>
        </div>
        {step === "review" && !running && (
          <div className="sm-row">
            {controls}
            <button
              className="sm-btn"
              type="button"
              disabled={locked}
              onClick={setup}
            >
              <Sparkles size={14} />
              {last?.stale
                ? t("调整范围", "Adjust scope")
                : t("整理另一批", "New batch")}
            </button>
          </div>
        )}
      </div>
      {notice && (
        <div className="org-ok" role="status">
          <CircleCheck size={16} />
          {notice}
        </div>
      )}
      {error && (
        <div className="sm-warning" role="alert">
          {error}{" "}
          <button
            type="button"
            className="sm-btn"
            disabled={locked}
            onClick={() => load((v) => v + 1)}
          >
            {t("重新读取", "Reload")}
          </button>
        </div>
      )}
      {!!notices.length && (
        <ul role="status" className="org-warn">
          {notices.map((n) => (
            <li key={n}>{messages[n] ?? systemMessage(n)}</li>
          ))}
        </ul>
      )}
      {running ? (
        <div className="org-box">
          <div className="sm-between">
            <h4 role="status">
              {t("正在整理", "Organizing")} · {progress?.done ?? 0} /{" "}
              {progress?.total || plan?.job.docs.length}
            </h4>
            <button
              className="sm-btn"
              type="button"
              disabled={cancelling}
              onClick={cancelRun}
            >
              <Square size={14} />
              {t("取消", "Cancel")}
            </button>
          </div>
          <progress
            max={progress?.total || plan?.job.docs.length || 1}
            value={progress?.done ?? 0}
          />
          <small>
            {(progress?.remote ?? plan?.job.remote)
              ? t(
                  "可关闭窗口。已发送的请求仍可能计费。",
                  "You can close this window. Sent requests may still incur charges.",
                )
              : t("仅本机", "Local only")}
          </small>
        </div>
      ) : !last ? (
        waiting && <p role="status">{t("正在读取…", "Loading…")}</p>
      ) : step === "setup" ? (
        <>
          {(last.result ||
            last.applied ||
            last.watching ||
            last.stale ||
            last.queue) && (
            <div className="sm-between org-recent">
              <button
                className="sm-link"
                type="button"
                disabled={locked}
                onClick={() => review(last)}
              >
                <ArrowLeft size={14} />
                {t("查看上一批", "View last batch")}
              </button>
              {controls}
            </div>
          )}
          {!!docs.length && (
            <div className="org-scope">
              <label className="org-inline">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={batch}
                  onChange={(e) => {
                    setBatch(e.target.checked);
                    useModel(false);
                    setIncludeImports(false);
                    if (!e.target.checked && ids.length > 20) {
                      choose([]);
                      showChecked(false);
                    }
                    if (e.target.checked && !ids.length)
                      choose(list.map((d) => d.id));
                  }}
                />
                <strong>{w("full")}</strong>
              </label>
              <small>{w("limit")}</small>
              <button
                type="button"
                className="sm-btn"
                disabled={locked}
                onClick={() => {
                  setBatch(true);
                  useModel(false);
                  choose(list.map((d) => d.id));
                }}
              >
                {filter || checkedOnly ? w("filter") : w("all")} · {list.length}
              </button>
            </div>
          )}
          <div className="org-grid">
            <section className="org-box org-docs">
              <div className="sm-between">
                <h4>
                  {t("待整理笔记", "Notes to organize")}{" "}
                  <span>
                    {ids.length} / {batch ? docs.length : 20}
                  </span>
                </h4>
                {ids.length > 0 && (
                  <button
                    type="button"
                    className="sm-link"
                    disabled={locked}
                    onClick={() => {
                      choose([]);
                      showChecked(false);
                    }}
                  >
                    {t("清空选择", "Clear selection")}
                  </button>
                )}
              </div>
              {!docs.length ? (
                <p>
                  {t(
                    "请先添加 Markdown 或 TXT 笔记。",
                    "Add Markdown or TXT notes first.",
                  )}
                </p>
              ) : (
                <>
                  <label className="org-search">
                    <Search size={15} />
                    <input
                      disabled={locked}
                      type="search"
                      value={filter}
                      onChange={(e) => search(e.target.value)}
                      placeholder={t("查找标题或路径…", "Find title or path…")}
                      aria-label={t("查找文档", "Find document")}
                    />
                  </label>
                  <div className="sm-between">
                    <button
                      type="button"
                      className="sm-link"
                      disabled={
                        locked ||
                        (ids.length <= maximum &&
                          (list.every((d) => chosen.has(d.id)) ||
                            ids.length === maximum ||
                            checkedOnly))
                      }
                      onClick={() =>
                        choose(
                          [
                            ...new Set([...ids, ...list.map((d) => d.id)]),
                          ].slice(0, maximum),
                        )
                      }
                    >
                      {batch ||
                      list.length +
                        ids.filter((id) => !list.some((d) => d.id === id))
                          .length <=
                        20
                        ? t("全选", "Select all")
                        : t("选取前 20 篇", "Select first 20")}
                    </button>
                    <label className="org-inline">
                      <input
                        disabled={locked}
                        type="checkbox"
                        checked={checkedOnly}
                        onChange={(e) => showChecked(e.target.checked)}
                      />
                      {t("只看已选", "Selected only")}
                    </label>
                  </div>
                  <div className="org-pick">
                    {!list.length && (
                      <p>
                        {t("没有符合条件的文档。", "No matching documents.")}
                      </p>
                    )}
                    {list.slice(0, shown).map((d) => (
                      <label key={d.id}>
                        <input
                          type="checkbox"
                          checked={chosen.has(d.id)}
                          disabled={
                            locked ||
                            (!chosen.has(d.id) && ids.length >= maximum)
                          }
                          onChange={(e) =>
                            choose(
                              e.target.checked
                                ? [...ids, d.id]
                                : ids.filter((s) => s !== d.id),
                            )
                          }
                        />
                        <span>
                          {d.title}
                          {d.title !== d.path && sameTitle.has(d.title) && (
                            <small>{d.path}</small>
                          )}
                        </span>
                      </label>
                    ))}
                    {list.length > shown && (
                      <button
                        type="button"
                        className="sm-link"
                        onClick={() => setShown((v) => v + 100)}
                      >
                        {w("more")} · {list.length - shown}
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>
            <div className="org-stack">
              <section className="org-box">
                <h4>{t("想得到什么？", "What would you like?")}</h4>
                {goals.map((key) => {
                  const Icon = icons[key];
                  return (
                    <label className="org-goal" key={key}>
                      <Icon size={17} />
                      <span>
                        <strong>{labels[key]}</strong>
                        <small>{descriptions[key]}</small>
                      </span>
                      <input
                        type="checkbox"
                        disabled={locked}
                        checked={goalsOn.includes(key)}
                        onChange={(e) =>
                          setGoals(
                            e.target.checked
                              ? [...goalsOn, key]
                              : goalsOn.filter((k) => k !== key),
                          )
                        }
                      />
                    </label>
                  );
                })}
              </section>
              <section className="org-box">
                {batch ? (
                  <>
                    <small>{w("background")}</small>
                    {model && (
                      <>
                        <label className="org-budget">
                          {w("budget")}
                          <input
                            type="number"
                            min="0"
                            max={ids.length}
                            value={budget || ""}
                            placeholder="0"
                            disabled={locked}
                            onChange={(e) =>
                              setBudget(
                                Math.max(
                                  0,
                                  Math.min(
                                    ids.length,
                                    Math.floor(Number(e.target.value)),
                                  ),
                                ),
                              )
                            }
                          />
                        </label>
                        {budget > 0 && (
                          <label className="org-budget">
                            {w("price")}
                            <input
                              type="number"
                              min="0"
                              step="any"
                              max="1000000"
                              value={price || ""}
                              placeholder="0"
                              disabled={locked}
                              onChange={(e) =>
                                setPrice(
                                  Math.max(
                                    0,
                                    Math.min(1000000, Number(e.target.value)),
                                  ),
                                )
                              }
                            />
                          </label>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <div
                    className="org-method"
                    role="group"
                    aria-label={t("整理方式", "Method")}
                  >
                    <button
                      type="button"
                      className="sm-btn"
                      aria-pressed={!remote}
                      disabled={locked}
                      onClick={() => useModel(false)}
                    >
                      <HardDrive size={14} />
                      {t("仅本机", "Local only")}
                    </button>
                    <button
                      type="button"
                      className="sm-btn"
                      aria-pressed={remote}
                      disabled={!model || locked}
                      onClick={() => {
                        keep(false);
                        setIncludeImports(false);
                        useModel(true);
                      }}
                    >
                      <Cloud size={14} />
                      {t("模型辅助", "Model assisted")}
                    </button>
                  </div>
                )}
                {remote ? (
                  <>
                    <small>
                      {last.model} · {last.host}
                    </small>
                    <label className="sm-between">
                      {t("最多发送请求", "Request limit")}
                      <select
                        disabled={locked}
                        value={cap ?? ""}
                        onChange={(e) =>
                          setCap(Number(e.target.value) || undefined)
                        }
                      >
                        <option value="">
                          {t("每篇一次", "Once per note")}
                        </option>
                        {Array.from({ length: 20 }, (_, i) => (
                          <option key={i + 1} value={i + 1}>
                            {i + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="org-inline">
                      <input
                        disabled={locked}
                        type="checkbox"
                        checked={watch}
                        onChange={(e) => {
                          keep(e.target.checked);
                          setIncludeImports(false);
                        }}
                      />
                      {t("改稿时更新本机草稿", "Refresh local drafts on edits")}
                    </label>
                    {watch && (
                      <label className="org-inline org-import">
                        <input
                          type="checkbox"
                          disabled={locked}
                          checked={includeImports}
                          onChange={(e) => setIncludeImports(e.target.checked)}
                        />
                        {batch ? w("imports") : importLabel}
                      </label>
                    )}
                    {!model && (
                      <small>
                        {t(
                          "启用问答模型后可选模型辅助。",
                          "Enable a chat model for model assistance.",
                        )}
                      </small>
                    )}
                  </>
                )}
              </section>
            </div>
          </div>
          <div className="org-actions">
            <small>
              {ids.length > maximum
                ? batch
                  ? w("max")
                  : t("每次最多 20 篇，请减少选择。", "Choose up to 20 notes.")
                : !goalsOn.length
                  ? t("至少选择一个目标", "Choose at least one goal")
                  : t("预览仅在本机进行。", "Preview stays on this device.")}
            </small>
            <button
              type="button"
              className="sm-btn sm-primary"
              disabled={
                locked ||
                !ids.length ||
                ids.length > maximum ||
                !goalsOn.length ||
                (remote && !model)
              }
              onClick={() => perform(batch ? "queueEstimate" : "preview")}
            >
              {batch ? w("plan") : t("预览整理范围", "Preview scope")}
              <ArrowRight size={15} />
            </button>
          </div>
        </>
      ) : step === "preview" && estimate ? (
        <>{previousScope}<Workload
          data={estimate.data}
          settings={estimate.settings}
          busy={locked}
          replace={
            !!(last.result || last.watching || last.queue || last.applied)
          }
          back={() => {
            setEstimate(undefined);
            go("setup");
          }}
          start={() => perform("queueStart")}
        /></>
      ) : step === "preview" && plan ? (
        <section className="org-stack">
          <div className="org-box">
            <h4>{plan.job.goals.map((k) => labels[k]).join(" · ")}</h4>
            {plan.settings.remote ? (
              <div className="org-warn">
                <strong>
                  {plan.job.model} · {plan.job.host}
                </strong>
                <div>
                  {t(
                    "仅本次发送下方标记的内容，可能计费。",
                    "Send marked content once. Charges may apply.",
                  )}
                </div>
                <div>
                  {t("最多发送请求", "Request limit")} · {plan.settings.limit}
                  {" · "}{t("预计请求 ","Estimated requests ")}{Math.min(plan.settings.limit, plan.job.docs.length)}
                </div>
              </div>
            ) : (
              <p>
                {plan.settings.watch
                  ? t(
                      "仅在本机持续检查已选笔记，更新草稿，不自动保存结果。",
                      "Check selected notes locally and refresh drafts without applying changes.",
                    )
                  : t(
                      "仅整理一次，不向模型发送内容。",
                      "Organize once without sending anything to a model.",
                    )}
              </p>
            )}
            {plan.settings.includeImports && (
              <strong className="org-ok">
                <Check size={15} />
                {importLabel}
              </strong>
            )}
            {!plan.settings.fromQueue && previousScope}
            {!plan.settings.fromQueue &&
              (last.result || last.watching || last.applied || last.queue) && (
                <small>
                  {t(
                    "开始后将替换上一批草稿和维护范围，上一批保存将无法撤销。",
                    "Starting replaces the previous draft and update scope. The previous save can no longer be undone.",
                  )}
                </small>
              )}
          </div>
          <div className="org-box">
            <div className="sm-between">
              <h4>
                {t("原文预览", "Source preview")} · {plan.job.docs.length}
              </h4>
              {!!plan.job.skipped && (
                <span>
                  {t("已跳过", "Skipped")} · {plan.job.skipped}
                </span>
              )}
            </div>
            {plan.job.docs.map((d, i) => (
              <details className="org-source" key={d.id}>
                <summary>
                  <FileText size={15} />
                  {d.title} {d.partial && t("仅节选", "Excerpt only")}
                  {sameTitle.has(d.title) && (
                    <small>
                      {" "}
                      · {docs.find((note) => note.id === d.id)?.path}
                    </small>
                  )}
                  <strong>
                    {plan.settings.remote && i < plan.settings.limit
                      ? t("发送给模型", "Send to model")
                      : t("仅本机", "Local only")}
                  </strong>
                </summary>
                <pre>{d.text}</pre>
              </details>
            ))}
          </div>
          <div className="org-actions">
            <button
              className="sm-btn"
              type="button"
              disabled={locked}
              onClick={() => {
                setPlan(undefined);
                go(plan.settings.fromQueue ? "review" : "setup");
              }}
            >
              <ArrowLeft size={14} />
              {t("调整范围", "Adjust scope")}
            </button>
            <button
              type="button"
              className="sm-btn sm-primary"
              disabled={locked || !plan.job.docs.length || !plan.job.token}
              onClick={() => perform("run")}
            >
              {!plan.settings.fromQueue && previousScope && t("替换上批并","Replace batch and ")}
              {plan.settings.remote
                ? t("确认发送并整理", "Send and organize")
                : t("开始整理", "Start organizing")}
              <ArrowRight size={15} />
            </button>
          </div>
        </section>
      ) : (
        step === "review" && (
          <>
            {last.queue && (
              <QueuePanel
                key={"queue:" + last.token}
                job={last}
                busy={locked}
                run={(a) => perform(a)}
                model={() => perform("preview", true)}
                title={(id) => docs.find((d) => d.id === id)?.title}
              />
            )}
            {last.stale && (
              <div className="org-warn" role="status">
                {t(
                  "这批结果已失效。请调整范围后重新预览，不会自动发送请求。",
                  "This batch is out of date. Review its scope again. No requests are sent automatically.",
                )}
              </div>
            )}
            {(!last.queue || last.queue.active || last.applied) && (
              <div className="sm-between">
                <small>
                  {last.remote
                    ? t("模型请求", "Model requests") +
                      " · " +
                      last.calls +
                      " / " +
                      last.limit
                    : last.watching
                      ? last.paused
                        ? t("已暂停维护", "Updates paused")
                        : t("本机持续维护", "Local updates on")
                      : t("仅本机", "Local only")}{" "}
                  · {documentCount(last.docs.length)}
                </small>
                {!last.queue &&
                  !last.remote &&
                  (!last.applied || last.stale) && (
                    <button
                      type="button"
                      disabled={locked}
                      className="sm-link"
                      onClick={() => perform("refresh")}
                    >
                      <RefreshCw size={14} />
                      {t("重新检查", "Recheck")}
                    </button>
                  )}
              </div>
            )}
            {last.remote && last.docs.length>0 && !last.stale && <details className="org-source">
              <summary>{t("逐篇处理记录 · 实际请求 ","Processing history · Actual requests ")}{last.calls} / {last.limit}</summary>
              <ul>{last.docs.map((doc,index)=>{
                const state=last.requestState?.[doc.id];
                const label=state==="validated" ? t("模型已返回且通过核对","Model reply validated")
                  : state==="unknown" ? t("已计入请求，结果待确认","Request counted, outcome unknown")
                  : state==="modelFailed" ? t("请求失败，已改用本机","Request failed, local fallback")
                  : state==="invalidModel" ? t("回复未通过核对，保留本机结果","Invalid response, local fallback")
                  : state==="contextLimit" ? t("超长未发，仅本机","Context limit, local only")
                  : index>=last.limit ? t("预算范围外，仅本机","Outside budget, local only")
                  : last.notes?.includes("modelFailed") && Object.values(last.requestState??{}).includes("modelFailed") ? t("前序请求失败，未发出，仅本机","Earlier request failed, local only")
                  : t("无逐篇请求记录","No per-document request record");
                return <li key={doc.id}>{doc.title} · {label}</li>
              })}</ul>
            </details>}
            {last.watching && last.includeImports && !last.remote && (
              <small className="org-ok">
                {last.paused ? <Pause size={14} /> : <Check size={14} />}
                {importLabel}
              </small>
            )}
            {last.result && !last.stale && (
              <ReviewBatch
                job={last}
                selected={selected}
                busy={locked}
                onToggle={(id) =>
                  select((prev) => toggle(last, prev, id, aliases))
                }
                aliases={aliases}
                rename={rename}
                open={open}
                ask={ask}
                key={last.token}
              />
            )}
            {last.applied && (!last.result || last.stale) && (
              <div className="sm-row">
                {last.goals.map((goal) => (
                  <button
                    type="button"
                    key={goal}
                    className="sm-btn"
                    disabled={locked}
                    onClick={() => open(goal)}
                  >
                    {labels[goal]}
                    <ArrowRight size={14} />
                  </button>
                ))}
              </div>
            )}
            {last.applied && last.canUndo && (
              <div className="org-actions">
                {undo ? (
                  <>
                    <strong>
                      {t("撤销本批保存？", "Undo this batch save?")}
                    </strong>
                    <button
                      type="button"
                      className="sm-btn"
                      onClick={() => confirmUndo(false)}
                    >
                      {t("取消", "Cancel")}
                    </button>
                    <button
                      className="sm-btn"
                      type="button"
                      disabled={locked}
                      onClick={() => perform("undo")}
                    >
                      {t("确认撤销", "Confirm undo")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="sm-btn"
                    disabled={locked}
                    onClick={() => confirmUndo(true)}
                  >
                    <Undo2 size={15} />
                    {t("撤销本批保存", "Undo batch save")}
                  </button>
                )}
              </div>
            )}
            {!last.applied && last.result && !last.stale && (
              <div className="org-actions">
                <div className="org-summary">
                  <strong>
                    {t("已选", "Selected")} ·{" "}
                    {last.goals
                      .filter((k) => k !== "wiki")
                      .map(
                        (k) =>
                          labels[k] +
                          " " +
                          (selected.length -
                            topics -
                            (k === "graph" ? excerpts : 0)),
                      )
                      .concat(
                        last.goals.includes("wiki")
                          ? [labels.wiki + " " + topics]
                          : [],
                      )
                      .join(" · ")}
                  </strong>
                  <small>
                    {!valid
                      ? t("请检查属性表列名。", "Check property column names.")
                      : topics
                        ? t(
                            "专题仅保存草稿和核验出处，不发布或授权全文取材。",
                            "Topic drafts and source references only. No publishing or full-text access granted.",
                          )
                        : t(
                            "只保存勾选的内容。",
                            "Only checked items will be saved.",
                          )}
                  </small>
                </div>
                <button
                  type="button"
                  className="sm-btn sm-primary"
                  disabled={locked || !selected.length || !valid}
                  onClick={() => perform("apply")}
                >
                  <Check size={15} />
                  {t("确认保存", "Confirm save")}
                </button>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
