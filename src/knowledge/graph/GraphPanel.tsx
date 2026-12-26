import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  BookOpenCheck,
  TableProperties,
  FilePlus2,
  MessagesSquare,
  Network,
  Settings2,
  Undo2,
  X,
} from "lucide-react";
import { translate as t } from "../../i18n";
import ModalDialog from "../../ModalDialog";
import type { AnswerSourceLink } from "../../content/answerSourceLink";
import type { LibraryDocument as Doc } from "../../library";
import { type Snapshot, type Graph, conflicts } from "./model";
import { GraphContext, type Tab } from "./context";
import { matches } from "./identity";
import Explore from "./Explore";
import BatchMapping from "./BatchMapping";
import Sources from "./Sources";
import { Review } from "./Review";
import { Ask, type AskDraft } from "./Ask";
import SchemaEditor from "./SchemaEditor";
import "./graph.css";
import { SourceChanges } from "./SourceChanges";
import { LoadState } from "./LoadState";

type CloseAction = true | { doc: Doc; reference: AnswerSourceLink };
export default function GraphPanel({
  docs,
  title,
  projectId,
  initial,
  startMapping,
  reviewSource,
  onClose,
  onOpen,
  onGraphSource,
}: {
  docs: Doc[];
  title: string;
  projectId: string;
  initial: string[];
  startMapping?: boolean;
  reviewSource?: string;
  onClose: () => void;
  onOpen: (doc: Doc) => void;
  onGraphSource?: (reference: AnswerSourceLink) => void;
}) {
  const prior = useRef<Tab>("explore");
  const [saved, setSaved] = useState<Snapshot>(),
    [draft, setDraft] = useState<Graph>();
  const [past, remember] = useState<Graph[]>([]),
    [tab, setTab] = useState<Tab>("explore");
  const [busy, wait] = useState(true),
    [message, notify] = useState(""),
    [error, warn] = useState("");
  const cache = useRef<AskDraft | undefined>(undefined);
  const trail = useRef<{from:string;to:string;edge:string}[]>([]);
  const [prompt, prefill] = useState("");
  const [autoAsk, setAutoAsk] = useState(false);
  const [allowUndo, setAllowUndo] = useState(false);
  useEffect(() => {
    if (!allowUndo) return;
    const timer = window.setTimeout(() => {
      setAllowUndo(false);
      notify("");
    }, 600000);
    return () => window.clearTimeout(timer);
  }, [allowUndo, saved?.revision]);
  const content = useRef<HTMLFieldSetElement>(null);
  const [focus, select] = useState(""),
    [exit, setExit] = useState<CloseAction>(),
    [selection, choose] = useState(() => new Set(initial));
  const live = useRef(false),
    working = useRef(false);
  function receive(value: Snapshot) {
    setSaved(value);
    setDraft(value.value);
  }
  const [cancel, setCancel] = useState<() => void>();
  function run(task: () => Promise<void>, onCancel?: () => void) {
    if (working.current || !live.current) return;
    wait(true);
    setCancel(() => onCancel);
    working.current = true;
    warn("");
    notify("");
    void task()
      .catch((e) => {
        if (live.current) warn(String(e));
      })
      .finally(() => {
        working.current = false;
        if (live.current) setCancel(undefined);
        if (live.current) wait(false);
      });
  }
  const [attempt, retry] = useState(0);
  const load = () => invoke<Snapshot>("graph_sheet", { projectId });
  useEffect(() => {
    let ignore = false;
    warn("");
    wait(true);
    live.current = true;
    void load()
      .then((result) => {
        if (ignore) return;
        receive(result);
        if (reviewSource && result.stale.includes(reviewSource))
          setTab("changes");
        else if (startMapping) setTab("mapping");
        else if (
          !result.value.entities.length ||
          initial.length ||
          result.resumable
        )
          setTab("sources");
      })
      .catch((e) => {
        if (!ignore) warn(String(e) || t("图谱读取失败", "Graph unavailable"));
      })
      .finally(() => {
        if (!ignore) wait(false);
      });
    return () => {
      ignore = true;
      live.current = false;
    };
  }, [projectId, attempt]);
  const g = draft,
    dirty = g !== saved?.value;
  const stale = useMemo(
    () =>
      new Set(
        g?.sources
          .filter(
            (s) =>
              saved?.stale.includes(s.doc) &&
              saved.value.sources.find((old) => old.doc === s.doc)?.hash ===
                s.hash,
          )
          .map((s) => s.doc),
      ),
    [saved, g],
  );
  const entities = useMemo(
    () => new Map(g?.entities.map((e) => [e.id, e])),
    [g?.entities],
  );
  const fields = useMemo(
    () => new Map(g?.schema.fields.map((f) => [f.id, f])),
    [g?.schema],
  );
  const issues = useMemo(() => (g ? conflicts(g) : new Set<string>()), [g]);
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const count = g?.facts.filter((f) => f.status === "pending").length ?? 0;
  const identities = useMemo(()=>g ? matches(g).length : 0,[g]);
  const mapped = useMemo(()=>{
    if(!g?.mappedRevision || !saved) return [];
    const existing=new Set(saved.value.facts.map(f=>f.id));
    return g.facts.filter(f=>f.method==="sheet"&&!existing.has(f.id));
  },[g,saved]);
  const tabs = [
    ["explore", t("主体与关系", "Explore"), Network],
    ["sources", t("提取资料", "Sources"), FilePlus2],
    ["mapping", t("属性映射", "Map properties"), TableProperties],
    [
      "review",
      t("核对", "Review") + (count ? " · " + count : ""),
      BookOpenCheck,
    ],
    ["schema", t("本体定义", "Schema"), Settings2],
    ["ask", t("问图谱", "Ask graph"), MessagesSquare],
  ] as const;
  function go(next: Tab) {
    if (g?.refresh && next !== "review") {
      notify(t("请先保存或撤销本批更新。", "Save or undo this batch first."));
      return;
    }
    navigate(next);
  }
  function navigate(next: Tab) {
    if (next === "changes") prior.current = tab;
    warn("");
    notify("");
    prefill("");
    setAutoAsk(false);
    if (content.current) content.current.scrollTop = 0;
    if(next!=="explore") trail.current=[];
    // A detour to Review may return to the same query. Other destinations
    // start a new context, so old answers must not reappear.
    if(next!=="review" && next!=="ask") cache.current=undefined;
    setTab(next);
  }
  function jump(id: string) {
    select(id);
    go("explore");
  }
  function change(next: Graph, info = "") {
    if (!g || next === g) return;
    remember((all) => [...all.slice(-11), g]);
    setDraft(next);
    notify(info);
    warn("");
  }
  const close = (target: CloseAction) => {
    onClose();
    if (target !== true) {
      if (onGraphSource) onGraphSource(target.reference);
      else onOpen(target.doc);
    }
  };
  function leave(target: CloseAction) {
    if (working.current) return;
    if (dirty) setExit(target);
    else close(target);
  }
  function askNow(question: string) {
    if (dirty) save(question);
    else launch(question);
  }
  function launch(question: string) {
    // A successful save still closes over the earlier refresh draft.
    navigate("ask");
    prefill(question);
    setAutoAsk(true);
  }
  const accepted = useMemo(
    () =>
      new Set(
        g?.refresh?.sync?.length || g?.reused?.length
          ? g?.facts.filter((f) => f.status === "accepted").map((f) => f.id)
          : [],
      ),
    [g],
  );
  const sync = g?.refresh?.sync?.filter((id) => accepted.has(id)) ?? [];
  function undoUpdate() {
    if (!saved || dirty) return;
    run(async () => {
      const result = await invoke<Snapshot>("graph_sheet", {
        projectId,
        expected: saved.revision,
        undoLinked: true,
      });
      if (!live.current) return;
      setAllowUndo(false);
      receive(result);
      remember([]);
      navigate("changes");
      notify(
        t(
          "已撤销整批联动，过期依据仍不可用于问答。",
          "Batch undone. Outdated evidence remains excluded.",
        ),
      );
    });
  }
  function save(question?: string) {
    if (!g || !saved || !dirty) return;
    run(async () => {
      const {
        mappedRevision,
        mappedLocal: _local,
        reused,
        refresh,
        ...value
      } = g;
      const retained = reused?.filter((id) => accepted.has(id));
      const result = await invoke<Snapshot>("graph_sheet", {
        projectId,
        expected: saved.revision,
        value,
        ...(mappedRevision ? { mappedRevision } : {}),
        ...(refresh ? { refreshIds: refresh.ids } : {}),
        ...(retained?.length ? { reused: retained } : {}),
        ...(sync.length && refresh?.linkable
          ? { linkedUpdate: { revision: refresh.linkable.revision, ids: sync } }
          : {}),
      });
      if (!live.current) return;
      receive(result);
      remember([]);
      setAllowUndo(sync.length > 0);
      const manual = result.value.facts.filter(
        (f) => f.status === "note",
      ).length;
      notify(
        sync.length
          ? t(
              "已更新图谱和属性表 · 10 分钟内可撤销整批更改",
              "Both updated · Undo this batch within 10 min",
            )
          : manual
            ? t(
                "已保存 · " +
                  manual +
                  " 条仅为人工判断，可到核对页查看，不计入图谱答案。",
                "Saved · " +
                  manual +
                  " personal judgments excluded from graph answers. See Review.",
              )
            : t("已保存到当前空间", "Saved to this space"),
      );
      if (exit) close(exit);
      else if (question) launch(question);
    });
  }
  const label = t("知识图谱", "Knowledge graph");
  return (
    <ModalDialog
      label={label}
      onClose={() => (exit ? setExit(undefined) : leave(true))}
      dismissOnBackdrop={false}
      className="ink-graph"
      busy={busy && !!saved}
    >
      <header
        className="kg-head"
        data-workspace-dirty={dirty || undefined}
        data-workspace-busy={(busy && !!saved) || undefined}
      >
        <Network size={22} />
        <div>
          <h2>{label}</h2>
          <small>{title}</small>
        </div>
        {g && (
          <div
            className="kg-meta kg-metrics"
            aria-label={t("图谱概览", "Graph summary")}
          >
            <span>
              {t("主体", "Entities")} <b>{g.entities.length}</b>
            </span>
            <span>
              {t("来源", "Sources")} <b>{g.sources.length}</b>
            </span>
            <span>
              {t("已确认", "Confirmed")}{" "}
              <b>{g.facts.filter((f) => f.status === "accepted").length}</b>
            </span>
            <span>{t("同名与关联待核","Identity checks")} <b>{identities}{identities>=1000?"+":""}</b></span>
            {!!issues.size && (
              <span className="kg-caution">
                {t("冲突事实", "Conflicting facts")} <b>{issues.size}</b>
              </span>
            )}
          </div>
        )}
        <button
          type="button"
          aria-label={t("关闭图谱", "Close graph")}
          className="kg-right kg-icon"
          disabled={busy && !!saved}
          onClick={() => leave(true)}
        >
          <X />
        </button>
      </header>
      {g && saved ? (
        <GraphContext.Provider
          value={{
            projectId,
            g,
            entities,
            fields,
            dirty,
            busy,
            stale,
            docs: byId,
            conflicts: issues,
            revision: saved.revision,
            notify,
            run,
            change,
            go,
            jump,
            askNow,
            askAbout: (value) => {
              go("ask");
              prefill(value);
            },
            open: (doc, f) =>
              leave({
                doc,
                reference: {
                  documentId: f.doc,
                  hash: f.hash,
                  startLine: f.line,
                  endLine: f.line,
                },
              }),
            alive: () => live.current,
          }}
        >
          <nav
            aria-label={t("图谱视图", "Graph views")}
            className="kg-nav"
            onKeyDown={(event) => {
              const nav = event.currentTarget;
              const buttons = Array.from(
                nav.querySelectorAll<HTMLButtonElement>("button:enabled"),
              );
              const i = buttons.indexOf(event.target as HTMLButtonElement);
              if (i < 0 || event.ctrlKey || event.altKey || event.metaKey)
                return;
              const next =
                event.key === "ArrowRight"
                  ? i + 1
                  : event.key === "ArrowLeft"
                    ? i - 1
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? buttons.length - 1
                        : null;
              if (next === null) return;
              event.preventDefault();
              const button = buttons[(next + buttons.length) % buttons.length];
              button.focus();
              button.click();
            }}
          >
            {tabs.map(([key, text, Icon]) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                disabled={busy || !!exit || (!!g.refresh && key !== "review")}
                onClick={() => go(key)}
              >
                <Icon />
                {text}
              </button>
            ))}
          </nav>
          {stale.size > 0 && !g.refresh && tab !== "changes" && (
            <div className="kg-line kg-update-banner">
              <span>
                {t(
                  "来源变动 · " + stale.size + " 篇，旧依据已隐藏。",
                  "Changed sources · " +
                    stale.size +
                    ". Old evidence is hidden.",
                )}{" "}
                {dirty
                  ? t("保存或撤销草稿后可核对。", "Save or undo first.")
                  : null}
              </span>
              {Array.from(stale).some((id) => byId.has(id)) ? (
                <>
                  <button
                    className="kg-link"
                    type="button"
                    disabled={busy || !!exit}
                    onClick={() => {
                      choose(new Set([...stale].filter((id) => byId.has(id))));
                      go("sources");
                    }}
                  >
                    {t("只选变动的笔记", "Select changed notes")}
                  </button>
                  <button
                    className="kg-primary"
                    type="button"
                    disabled={busy || !!exit || dirty}
                    onClick={() => go("changes")}
                  >
                    {t("核对更新", "Review changes")}
                  </button>
                </>
              ) : (
                <small>
                  {t(
                    "请先恢复笔记或检查读取权限。",
                    "Restore the notes or check access.",
                  )}
                </small>
              )}
            </div>
          )}
          <fieldset
            ref={content}
            disabled={busy || !!exit}
            className="kg-content"
            aria-label={label}
          >
            {tab === "explore" && <Explore key={focus} focus={focus} trail={trail} />}
            {tab==="review" && !!mapped.length && <small role="status" className="kg-paper">
              {t("本次映射 ","New mappings ")}{mapped.length}
              {" · "}{t("待核对 ","Pending ")}{mapped.filter(f=>f.status==="pending").length}
              {" · "}{t("已确认 ","Confirmed ")}{mapped.filter(f=>f.status==="accepted").length}
              {" · "}{t("保存后可答 ","Answerable after saving ")}{mapped.filter(f=>f.status==="accepted"&&!issues.has(f.id)&&!stale.has(f.doc)).length}
              {" → "}{t("保存图谱","Save graph")}
            </small>}
            {tab === "review" && (
              <Review
                key={g.refresh ? "batch" : "ordinary"}
                cancelBatch={() => {
                  setDraft(saved.value);
                  remember([]);
                  navigate("changes");
                  notify(t("已撤销本批更改", "Batch discarded"));
                }}
              />
            )}
            {tab === "changes" && (
              <SourceChanges
                back={prior.current}
                initialSource={reviewSource}
              />
            )}
            {tab === "sources" && (
              <Sources
                resumable={!!saved.resumable}
                selection={selection}
                choose={choose}
              />
            )}
            {tab === "mapping" && <BatchMapping selection={selection} />}
            {tab === "schema" && <SchemaEditor />}
            {tab === "ask" && <Ask initial={prompt} autoAsk={autoAsk} cache={cache} />}
          </fieldset>
        </GraphContext.Provider>
      ) : (
        <LoadState
          loading={t("正在加载知识图谱…", "Loading knowledge graph…")}
          error={error}
          retry={() => retry((n) => n + 1)}
        />
      )}
      {saved && error && (
        <div role="alert" className="kg-alert">
          {error}
        </div>
      )}
      {!saved ? null : exit ? (
        <div
          className="kg-foot"
          role="group"
          aria-label={t("保留更改", "Keep changes")}
        >
          <strong>{t("图谱尚未保存", "Unsaved graph changes")}</strong>
          <button
            type="button"
            disabled={busy}
            onClick={() => setExit(undefined)}
          >
            {t("返回编辑", "Go back")}
          </button>
          <button type="button" disabled={busy} onClick={() => close(exit)}>
            {t("放弃更改", "Discard changes")}
          </button>
          <button
            type="button"
            disabled={busy}
            className="kg-primary"
            onClick={() => save()}
          >
            {t("保存并继续", "Save and continue")}
          </button>
        </div>
      ) : (
        <footer className="kg-foot">
          <div className="kg-grow" role="status">
            {message ||
              (busy
                ? t("处理中…", "Working…")
                : dirty
                  ? t("尚未保存", "Unsaved changes")
                  : t("仅此空间 · 本地保存", "Local to this space"))}
          </div>
          {busy && cancel && (
            <button
              type="button"
              onClick={() => {
                cancel();
                setCancel(undefined);
                notify(t("正在停止…", "Stopping…"));
              }}
            >
              {tab === "changes"
                ? t("停止预览", "Stop preview")
                : t("停止提取", "Stop extraction")}
            </button>
          )}
          {g && (
            <div className="kg-permit">
              <label className="kg-check">
                <input
                  type="checkbox"
                  checked={g.enabled}
                  disabled={busy || tab === "changes"}
                  onChange={(e) =>
                    change(
                      { ...g, enabled: e.target.checked },
                      t(
                        "保存后生效。空间问答可使用已核对的原文。",
                        "Save to apply. Space answers can use verified sources.",
                      ),
                    )
                  }
                />
                {t("用于空间问答", "Use in space Q&A")}
              </label>
              {g.enabled && (
                <small>
                  {t(
                    "常规问答可能将召回的获准原文发送给所选模型服务。",
                    "Space Q&A may send retrieved, authorized text to your chosen service.",
                  )}
                </small>
              )}
            </div>
          )}
          {allowUndo && !dirty && (
            <button type="button" disabled={busy} onClick={undoUpdate} title={t("撤销已保存的整批联动","Undo the saved linked batch")}>
              <Undo2 />
              {t("撤销联动", "Undo batch")}
            </button>
          )}
          {!!past.length && (
            <button
              type="button"
              disabled={busy}
              title={t("撤销上一步未保存的修改","Undo one unsaved change")}
              onClick={() => {
                setDraft(past[past.length - 1]);
                remember(past.slice(0, -1));
                warn("");
                notify("");
              }}
            >
              <Undo2 />
              {t("撤销", "Undo")}
            </button>
          )}
          {g && (
            <button
              type="button"
              disabled={busy || !dirty}
              className="kg-primary"
              onClick={() => save()}
            >
              {sync.length
                ? t("保存图谱和属性表", "Save both")
                : t("保存图谱", "Save graph")}
            </button>
          )}
        </footer>
      )}
    </ModalDialog>
  );
}
