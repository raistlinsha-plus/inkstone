import { Decisions, type DecisionTarget } from "../knowledge/Decisions";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen, BookOpenCheck,
  ChevronRight,
  FlaskConical,
  Layers3,
  LayoutDashboard,
  MessageSquare,
  Network,
  Pencil,
  TableProperties,
  ArrowUpRight,
  FolderSync, Bell, ClipboardCheck,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { useLocale } from "../i18n";
import { imeBoundary, isImeEvent } from "../platform/ime";
import type { Workspace } from "../types";
import { chunkApi, type Change, type Plan } from "./chunkApi";
import {
  cancelUpdate,
  dismissUpdate,
  filters,
  filterOptions,
  running,
  stateLabel,
  submitUpdate,
  useRead,
  useUpdate,
  type Filter,
} from "./state";
import SpaceSheet, { type Sheet, type SpaceLibrary } from "./SpaceSheet";
import SpaceNameDialog from "../library/SpaceNameDialog";
import Overview from "./Overview";
import SpaceProfile from "./SpaceProfile";
import BundleDialog from "../library/BundleDialog";
import SourceImpacts from "./SourceImpacts";
import ChunkBrowser from "./ChunkBrowser";
import Trial from "./Trial";
import ReviewChanges from "./ReviewChanges";
import WikiPanel from "../knowledge/WikiPanel";
import "./manager.css";
import Workbench from "./Workbench";
import Digest, { type DigestPosition } from "./Digest";
import KnowledgeTransfer from "./KnowledgeTransfer";
import Organize from "./Organize";

export type SpaceTab = "overview" | "chunks" | "retrieval" | "answers" | "wiki" | "decisions" | "organize" | "transfer" | "digest" | "work";
type Destination =
  | { sheet: Sheet; reviewId?: string }
  | { action: () => void }
  | { tab: SpaceTab }
  | { sub: "rules" | "trial" }
  | "spaces"
  | "backup"
  | "close"
  | "topics"
  | "review";
export interface SpaceManagerProps {
  workspace: Workspace;
  library?: SpaceLibrary;
  initialTab?: SpaceTab;
  initialSheet?: Sheet;
  initialIds?: string[];
  onTryQuestion?: (text: string) => void;
  initialPath?: string | null;
  initialLine?: number;
  hitHash?: string;
  trialQuestion?: string;
  onReturnToTrial?: () => void;
  retrievalRules: ReactNode;
  answerRules: ReactNode;
  onClose: () => void;
  onWiki: (review?: boolean) => void;
  wikiProvider?: { baseUrl: string; model: string };
  onWikiSaved?: () => void;
  onIndex: () => void;
  onChanged?: () => void;
  onOpenDocument?: (path: string, line: number, target?: DecisionTarget) => void;
  busy?: boolean;
  readOnly?: boolean;
}
export default function SpaceManager(props: SpaceManagerProps) {
  return (
    <Manager
      key={JSON.stringify([
        props.workspace.root,
        props.workspace.managedProjectId,
      ])}
      {...props}
    />
  );
}
function Manager({
  workspace,
  library,
  initialTab = "overview",
  initialSheet,
  initialIds,
  onTryQuestion,
  initialPath,
  initialLine,
  hitHash,
  trialQuestion,
  onReturnToTrial,
  retrievalRules,
  answerRules,
  onClose,
  onWiki,
  wikiProvider,
  onWikiSaved,
  onIndex,
  onChanged,
  onOpenDocument,
  busy = false,
  readOnly = false,
}: SpaceManagerProps) {
  const { t } = useLocale();
  const root = workspace.root;
  const project = !readOnly
    ? library?.view.projects.find(
        (p) => p.id === workspace.managedProjectId && !p.archived,
      )
    : undefined;
  const name = project?.title ?? workspace.name;
  const [tool, setTool] = useState<"rename" | Sheet | undefined>(initialSheet);
  const [reviewSource, setReviewSource] = useState<string>();
  const rename = useRef<HTMLButtonElement>(null);
  const active = project && library ? tool : undefined;
  useEffect(() => {
    if (!project) setTool(undefined);
  }, [project?.id]);
  const actions = [
    ["graph", Network, t("知识图谱", "Knowledge graph"), t("图谱", "Graph")],
    [
      "properties",
      TableProperties,
      t("属性表", "Properties"),
      t("属性", "Fields"),
    ],
  ] as const;
  const [digestPosition, setDigestPosition] = useState<DigestPosition>();
  const [decisionSource, setDecisionSource] = useState<string>();
  const [workIds,setWorkIds]=useState<string[]|undefined>(initialTab==="work"?initialIds:undefined);
  const [selectedTab, setTab] = useState<SpaceTab>(initialTab);
  const tab = (readOnly && selectedTab === "answers") || (!project && ["organize", "decisions", "transfer", "digest", "work"].includes(selectedTab)) ? "overview" : selectedTab;
  const [selectedSub, setSub] = useState<"trial" | "rules">("rules");
  const sub = readOnly ? "trial" : selectedSub;
  const [path, setPath] = useState(initialPath ?? "");
  const [batch, setBatch] = useState(false);
  const [line, setLine] = useState(initialLine);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [change, setChange] = useState<Change | null>(null);
  const update = useUpdate(root),
    working = running(update);
  const locks = busy || working;
  const body = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [leave, setLeave] = useState<Destination | null>(null);
  const [profileRevision, resetProfile] = useState(0);
  const [waiting, setWaiting] = useState(false);
  // The rules pane owns its draft. Check synchronously at the actual boundary
  // so a save/blur in the same interaction cannot discard an in-flight edit.
  const busyRules = () =>
    body.current?.querySelector('[data-rules-busy="true"]');
  const navigate = (to: Destination, discard = false) => {
    if (
      typeof to !== "string" &&
      (("tab" in to && tab === to.tab) || ("sub" in to && sub === to.sub))
    )
      return true;
    if (busyRules()) {
      setWaiting(true);
      return false;
    }
    if (!discard && body.current?.querySelector('[data-rules-dirty="true"]')) {
      setLeave(to);
      return false;
    }
    setWaiting(false);
    // Some destinations (e.g. reviewing a graph) leave the overview mounted.
    // After discard, reload the saved profile before returning to it.
    if (discard && tab === "overview") resetProfile(n => n + 1);
    if (to === "close") onClose();
    else if (to === "spaces" || to === "backup") {
      onClose();
      if(to === "spaces") library?.onSpaces?.();
      else library?.onBackup?.();
    }
    else if (to === "topics") onWiki();
    else if (to === "review") onWiki(true);
    else if ("action" in to) to.action();
    else if ("sheet" in to) {
      // Only unmount an edited rules page after explicit discard. Otherwise
      // leave the current filters, selection and scroll position intact.
      if (!project || locks) return false;
      if (discard) setTab("overview");
      setReviewSource(to.reviewId);
      setTool(to.sheet);
    } else if ("tab" in to) {
      if (tab === "decisions") setDecisionSource(undefined);
      setTab(to.tab);
    }
    else {
      setBatch(false);
      setSub(to.sub);
    }
    return true;
  };
  useEffect(() => {
    if (!waiting || !body.current) return;
    if (!busyRules()) {
      setWaiting(false);
      return;
    }
    const monitor = new MutationObserver(() => {
      if (!busyRules()) setWaiting(false);
    });
    monitor.observe(body.current, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-rules-busy"],
    });
    return () => monitor.disconnect();
  }, [waiting]);
  const pages = (
    [
      ["overview", LayoutDashboard, t("概览", "Overview")],
      ["chunks", Layers3, t("文档与切片", "Documents & chunks")],
      [
        "retrieval",
        SlidersHorizontal,
        t("切片与检索", "Splitting & retrieval"),
      ],
      ["answers", MessageSquare, t("问答规则", "Answer rules")],
      ["organize", Sparkles, t("自动整理", "Auto organize")],
      ["transfer", FolderSync, t("知识迁移", "Knowledge transfer")],
      ["work", ClipboardCheck, t("工作台","Workbench")],
      ["digest", Bell, t("自上次以来","Since last check-in")],
      ["wiki", BookOpen, t("知识专题", "Knowledge topics")],
      ["decisions", BookOpenCheck, t("决定与比较","Decisions and comparisons")],
    ] as const
  ).filter(([id]) => id==="work" || id==="digest" || id==="transfer" || id==="decisions" || id==="organize" ? !!project : !readOnly || id !== "answers");
  const settingsLabels: Partial<Record<SpaceTab, string>> = {
    overview: t("常规", "General"),
    chunks: t("资料与索引", "Files & index"),
    retrieval: t("检索", "Retrieval"),
    answers: t("问答", "Answers"),
    organize: t("知识整理", "Organize"),
    transfer: t("备份与迁移", "Backup & transfer"),
    digest: t("变化摘要", "Changes"),
  };
  const labels: Record<SpaceTab, string> = {
    overview: t("概览", "Overview"),
    work: t("工作台","Work"),
    digest: t("变化简报","Briefing"),
    transfer: t("迁移", "Transfer"),
    organize: t("整理", "Organize"),
    chunks: t("文档", "Chunks"),
    retrieval: t("检索", "Search"),
    answers: t("问答", "Answers"),
    wiki: t("专题", "Topics"),
    decisions: t("决定","Decisions"),
  };
  const data = useRead(JSON.stringify([root, version]), chunkApi.status);
  const snapshot = data?.value;
  const docs = snapshot?.documents ?? [];
  const shown = docs.filter(
    (d) =>
      filters[filter](d) &&
      (d.title + " " + d.path)
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  );
  const current =
    (tab === "chunks" ? shown : docs).find((d) => d.path === path) ??
    (tab === "chunks" && path === initialPath && hitHash
      ? undefined
      : (tab === "chunks" ? shown : docs)[0]);
  const checkedSet = new Set(checked);
  const selected = docs
    .filter((d) => d.included && checkedSet.has(d.path))
    .map((d) => d.path);
  const selectedSet = new Set(selected);
  const applied = useRef(update);
  useEffect(() => {
    if (update?.state === "done" && applied.current !== update) {
      setLine(undefined);
      setVersion((v) => v + 1);
      setChecked([]);
    }
    applied.current = update;
  }, [update]);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [tab, sub]);
  const select = (next: string) => {
    setPath(next);
    setLine(undefined);
  };
  const openList = (next: Filter, target = "") => navigate({ action: () => {
    setFilter(next);
    setSearch("");
    select(target);
    setTab("chunks");
  }});
  const trial = (useSelection = false) => navigate({ action: () => {
    setBatch(useSelection);
    if (current) select(current.path);
    setSub("trial");
    setTab("retrieval");
  }});
  const confirm = (plan?: Plan) => {
    if (!change || locks || readOnly) return;
    if (change.kind === "undo")
      void submitUpdate(root, true, () => chunkApi.undo(change), onChanged);
    else if (plan?.token && plan.changed)
      void submitUpdate(
        root,
        false,
        () => chunkApi.apply(change.request, plan.token),
        onChanged,
      );
    else return;
    setChange(null);
  };
  const title = t("管理此空间", "Manage this space");
  const needData =
    tab === "overview" ||
    tab === "chunks" ||
    (tab === "retrieval" && sub === "trial");
  const retry = () => setVersion((v) => v + 1);
  const readOnlyNote = (
    <p className="sm-note">
      {t(
        "该空间为只读状态，可以查看现有索引或在本机试切。",
        "This space is read-only. You can inspect the index or preview local splits.",
      )}
    </p>
  );
  return (
    <ModalDialog
      label={title + " · " + name}
      onClose={() => navigate("close")}
      backdropClassName={
        active && active !== "rename" ? "sm-cover sm-suspended" : "sm-cover"
      }
      className="sm-manager"
    >
      <header className="sm-header">
        <div className="sm-row sm-ident">
          <Layers3 size={21} />
          <div>
            <small>
              {title} ·{" "}
              {workspace.managedProjectId
                ? t("本机空间", "Local space")
                : t("外部目录", "External folder")}
            </small>
            <div className="sm-title-line">
              <h2 title={name}>{name}</h2>
              {library?.view.projects.some(p=>p.id===workspace.managedProjectId && p.archived) &&
                <small>{t("已归档 · 在我的空间中恢复","Archived · Restore in My spaces")}</small>}
              {project && (
                <button
                  type="button"
                  className="sm-link sm-rename"
                  disabled={locks}
                  aria-haspopup="dialog"
                  ref={rename}
                  onClick={() => setTool("rename")}
                  aria-label={t("重命名空间", "Rename space")}
                  title={t("重命名空间", "Rename space")}
                >
                  <Pencil size={14} />
                  <span>{t("重命名", "Rename")}</span>
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="sm-row">
          <button
            className="sm-icon"
            disabled={!data || working}
            onClick={retry}
            aria-label={t("重新核对索引", "Refresh index status")}
            title={t("重新核对索引", "Refresh index status")}
          >
            <RefreshCw size={16} />
          </button>
          <button
            className="sm-icon"
            aria-label={t("关闭空间管理", "Close space manager")}
            onClick={() => navigate("close")}
          >
            <X size={19} />
          </button>
        </div>
      </header>
      <div className="sm-layout" {...imeBoundary}>
        <nav
          className="sm-nav"
          aria-label={title}
          onKeyDown={(e) => {
            if (isImeEvent(e) || e.ctrlKey || e.metaKey || e.altKey) return;
            const items = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                "button:enabled",
              ),
            );
            const i = items.indexOf(e.target as HTMLButtonElement);
            if (i < 0) return;
            const style = getComputedStyle(e.currentTarget);
            const columns = style.display === "grid" ? style.gridTemplateColumns.trim().split(/\s+/).length : 1;
            const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
            if (!vertical && !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            // Native buttons activate on Enter/Space. Browsing must never discard drafts.
            const column = vertical ? items.filter((_, n) => n % columns === i % columns) : items;
            const offset = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
            const next = e.key === "Home" ? 0 : e.key === "End" ? column.length - 1
              : (column.indexOf(items[i]) + offset + column.length) % column.length;
            column[next]?.focus();
          }}
        >
          {pages.map(([id, Icon, label]) => (
            <button
              type="button"
              key={id}
              aria-label={label}
              data-short={labels[id]}
              data-start-group={id==="work" || undefined}
              data-autofocus={tab === id ? "" : undefined}
              aria-current={tab === id ? "page" : undefined}
              onClick={() => navigate({ tab: id })}
            >
              <Icon size={16} />
              <span>{settingsLabels[id] ?? label}</span>
            </button>
          ))}
          {project &&
            actions.map(([id, Icon, label, short]) => (
              <button
                className="sm-tool"
                key={id}
                type="button"
                aria-label={label}
                data-short={short}
                aria-haspopup="dialog"
                disabled={locks}
                onClick={(e) => {
                  e.currentTarget.focus();
                  navigate({ sheet: id });
                }}
              >
                <Icon size={16} />
                <span>{label}</span>
                <ArrowUpRight size={13} aria-hidden className="sm-launch" />
              </button>
            ))}
        </nav>
        <div className="sm-body sm-stack" ref={body}>
          {readOnly && readOnlyNote}
          {!workspace.managedProjectId && tab==="overview" && <p className="sm-note">
            {t("外部目录支持本机索引与切片。工作台、自动整理、知识图谱和属性表需使用本机空间。","External folders support local indexing and splitting. Workbench, auto organize, graph and properties require a local space.")}
          </p>}
          {tab === "chunks" && trialQuestion && onReturnToTrial && (
            <div className="sm-between sm-note">
              <span>{trialQuestion}</span>
              <button
                type="button"
                className="sm-btn"
                disabled={locks}
                onClick={onReturnToTrial}
              >
                {t("返回试查原问题", "Return to test question")}
              </button>
            </div>
          )}
          {waiting && (
            <div role="status" className="sm-note sm-waiting">
              {t(
                "正在处理空间规则，请完成后再离开。",
                "Wait for the current rules operation to finish before leaving.",
              )}
            </div>
          )}
          {update && (
            <div
              className={
                "sm-between " +
                (update.state === "error" ? "sm-warning" : "sm-note")
              }
              role={update.state === "error" ? "alert" : "status"}
            >
              <span>
                {update.state === "running"
                  ? t(
                      "正在更新本机索引，可关闭此窗口。",
                      "Updating locally. You may close this window.",
                    )
                  : update.state === "cancelling"
                    ? t(
                        "正在取消，等待本机事务完成…",
                        "Cancelling, waiting for the local transaction…",
                      )
                    : update.state === "done"
                      ? update.undo
                        ? t("已回退文档索引", "Document index rolled back")
                        : t(
                            "已更新 " + update.count + " 篇文档的索引",
                            "Updated indexes for " +
                              update.count +
                              " document(s)",
                          )
                      : t(
                          "更新未完成，请重新核对后重试。",
                          "Update incomplete. Refresh and retry.",
                        )}{" "}
                {update.error}
              </span>
              {working ? (
                !update.undo && (
                  <button
                    className="sm-btn"
                    disabled={update.state === "cancelling"}
                    onClick={() => void cancelUpdate(root)}
                  >
                    {t("取消更新", "Cancel update")}
                  </button>
                )
              ) : (
                <div className="sm-row">
                  {update.state === "error" && (
                    <button
                      className="sm-btn"
                      onClick={() => {
                        retry();
                        dismissUpdate(root);
                      }}
                    >
                      {t("重新核对", "Refresh")}
                    </button>
                  )}
                  <button
                    className="sm-icon"
                    aria-label={t("关闭通知", "Dismiss notification")}
                    onClick={() => dismissUpdate(root)}
                  >
                    <X size={15} />
                  </button>
                </div>
              )}
            </div>
          )}
          {tab === "retrieval" && !readOnly && (
            <div
              className="sm-sub"
              role="group"
              aria-label={t("切片与检索", "Splitting & retrieval")}
            >
              <button
                aria-pressed={sub === "rules"}
                onClick={() => navigate({ sub: "rules" })}
              >
                <SlidersHorizontal size={15} />
                {t("检索规则与试问", "Retrieval & testing")}
              </button>
              <button
                aria-pressed={sub === "trial"}
                onClick={() => navigate({ sub: "trial" })}
              >
                <FlaskConical size={15} />
                {t("切片策略与试切", "Splitting preview")}
              </button>
            </div>
          )}
          {tab === "retrieval" && !readOnly && sub !== "trial" && <small>
            {t("测试搜索结果 · 对比当前与未保存规则","Test search results · Compare saved and draft rules")}
          </small>}
          {needData &&
            !snapshot &&
            (!data ? (
              <p role="status">
                {t("正在核对文档与索引…", "Checking documents and indexes…")}
              </p>
            ) : (
              <div className="sm-warning" role="alert">
                {data.error}
                <button className="sm-btn" onClick={retry}>
                  {t("重试", "Retry")}
                </button>
              </div>
            ))}
          {project && library && tab==="overview" &&
            <SpaceProfile key={"profile:"+project.id+":"+profileRevision} project={project} root={root} library={library} busy={locks}
              manage={()=>navigate("spaces")} />}
          {project && library && tab==="work" && <Workbench project={project.id} key={project.id}
            documents={library.view.documents} initial={workIds} busy={locks} open={onOpenDocument}
            refresh={()=>{void library.onRefresh();onChanged?.()}}/>}
          {project && library && (tab === "digest" || tab === "overview") &&
            <Digest key={project.id+tab} project={project.id} documents={library.view.documents}
             compact={tab==="overview"} busy={locks}
             open={onOpenDocument && ((path, line) => navigate({action: () => onOpenDocument(path, line)}))}
             initial={tab === "digest" ? digestPosition : undefined} remember={setDigestPosition}
             onSaved={()=>{void library.onRefresh();onChanged?.()}}
             onStart={ids=>navigate({action:()=>{setWorkIds(ids);setTab("work")}})}
             expand={()=>navigate({tab:"digest"})}
             review={id=>navigate({action:()=>{setDecisionSource(id);setTab("decisions")}})} />}
          {tab === "transfer" && project && <>
            <div className="sm-profile">
              <strong>{t("空间备份","Space backup")} · {name}</strong>
              <div className="sm-row">
                <button type="button" className="sm-btn" disabled={locks} onClick={()=>setExporting(true)}>{t("导出此空间","Export this space")}</button>
                {library?.onBackup && <button type="button" className="sm-link" disabled={locks}
                  onClick={()=>navigate("backup")}>{t("整库备份、恢复与诊断","Back up or restore the entire library")}</button>}
              </div>
            </div>
            <KnowledgeTransfer key={project.id} project={project.id} />
            {exporting && <BundleDialog projectId={project.id} documentId={null} title={name} onClose={()=>setExporting(false)}/>}
          </>}
          {tab === "organize" && project && library && (
            <Organize
              key={project.id}
              project={project.id}
              documents={library.view.documents}
              initial={initialIds}
              busy={locks}
              ask={onTryQuestion}
              open={(goal) => {
                if (goal === "wiki") navigate("review");
                else navigate({sheet: goal === "graph" ? "graph" : "properties"});
              }}
              onChanged={onChanged}
            />
          )}
          {tab==="decisions" && project && <Decisions initialSource={decisionSource} backToDigest={() => navigate({tab:"digest"})} key={project.id} project={project.id} open={onOpenDocument} onCreated={library?.onRefresh}/>}
          {tab === "overview" && project && library && (
            <SourceImpacts
              key={project.id}
              projectId={project.id}
              documents={library.view.documents}
              paused={!!active || locks}
              onOpen={(doc) => navigate({ action: () => {
                onClose();
                library.onOpen(doc);
              }})}
              onReview={(id, kind) => navigate(
                kind === "wiki" ? "topics" : { sheet: kind, reviewId: id }
              )}
            />
          )}
          {tab === "overview" && snapshot && (
            <Overview
              snapshot={snapshot}
              onFilter={openList}
              onDoc={(p) => openList("all", p)}
              onIndex={() => navigate({ action: onIndex })}
              onWorkbench={project ? () => navigate({tab:"work"}) : undefined}
              onOrganize={project ? () => navigate({tab:"organize"}) : undefined}
              onTest={() => navigate({ action: () => {
                setSub("rules");
                setTab("retrieval");
              }})}
              onRules={() => trial(false)}
              readOnly={readOnly}
            />
          )}
          {tab === "chunks" && snapshot && (
            <div className="sm-documents">
              <aside
                className="sm-picker sm-stack"
                aria-label={t("空间文档", "Space documents")}
              >
                <input
                  type="search"
                  aria-label={t("查找文档", "Find document")}
                  placeholder={t("查找标题或路径…", "Find title or path…")}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLine(undefined);
                  }}
                />
                <select
                  aria-label={t("筛选文档", "Filter documents")}
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value as Filter);
                    setLine(undefined);
                  }}
                >
                  {Object.entries(filterOptions()).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label} · {docs.filter(filters[key as Filter]).length}
                    </option>
                  ))}
                </select>
                <div className="sm-between">
                  <small>
                    {t("匹配", "Matches")} · {shown.length}
                  </small>
                  {!!selected.length && (
                    <button className="sm-link" onClick={() => setChecked([])}>
                      {t("清空勾选", "Clear")}
                    </button>
                  )}
                </div>
                <div className="sm-doc-list">
                  {shown.map((d) => (
                    <div
                      className="sm-doc"
                      key={d.path}
                      data-selected={current?.path === d.path}
                    >
                      <input
                        type="checkbox"
                        aria-label={t("选择 ", "Select ") + d.title}
                        checked={selectedSet.has(d.path)}
                        disabled={!d.included}
                        title={
                          !d.included && /\.json$/i.test(d.path)
                            ? t(
                                "请先单独纳入此 JSON",
                                "Include this JSON individually first",
                              )
                            : undefined
                        }
                        onChange={(e) =>
                          setChecked(
                            e.target.checked
                              ? [...selected, d.path]
                              : selected.filter((p) => p !== d.path),
                          )
                        }
                      />
                      <button
                        title={d.path}
                        aria-current={
                          current?.path === d.path ? "true" : undefined
                        }
                        onClick={() => select(d.path)}
                      >
                        <span>{d.title}</span>
                        <small>
                          {d.chunkCount} {t("片", "chunks")} ·{" "}
                          {d.keywordState !== "ready"
                            ? stateLabel(d.keywordState)
                            : !filters.searchable(d)
                              ? t("暂无切片", "No chunks")
                              : filters.semantic(d)
                                ? t("向量可用", "Vector ready")
                                : d.vectorCount
                                  ? t("向量待更新", "Refresh vectors")
                                  : t("仅关键词", "Keyword only")}
                        </small>
                      </button>
                    </div>
                  ))}
                </div>
                {!!selected.length && (
                  <button className="sm-btn" onClick={() => trial(true)}>
                    {t("试切已选", "Preview selected")} · {selected.length}
                  </button>
                )}
              </aside>
              {current ? (
                <ChunkBrowser
                  key={JSON.stringify([current.path, version, line])}
                  root={root}
                  doc={current}
                  initialLine={current.path === initialPath ? line : undefined}
                  hitHash={current.path === initialPath ? hitHash : undefined}
                  readOnly={readOnly}
                  busy={locks}
                  onReview={setChange}
                  onTrial={() => trial(false)}
                  onOpen={onOpenDocument}
                />
              ) : (
                <p className="sm-note">
                  {hitHash && path === initialPath
                    ? t(
                        "当前列表中找不到原命中文档。可返回试查以重新定位。",
                        "The matched document is no longer in this list. Test the question again.",
                      )
                    : t("没有符合条件的文档。", "No matching documents.")}
                </p>
              )}
            </div>
          )}
          {tab === "retrieval" && sub === "trial" && snapshot && (
            <Trial
              root={root}
              documents={docs}
              current={current}
              selected={selected}
              initialBatch={batch}
              onReview={setChange}
              onSelect={select}
              busy={locks}
            />
          )}
          {tab === "retrieval" && sub === "rules" && !readOnly && (
            <div className="sm-injected">{retrievalRules}</div>
          )}
          {tab === "answers" && !readOnly && (
            <div className="sm-injected">{answerRules}</div>
          )}
          {tab === "wiki" && (
            <div className="sm-stack wm-settings">
              <div className="sm-between">
                <h3>
                  {t("知识专题 · LLM Wiki", "Knowledge topics · LLM Wiki")}
                </h3>
                {!readOnly && (
                  <button className="sm-btn" onClick={() => navigate("topics")}>
                    <BookOpen size={15} />
                    {t("打开知识专题", "Open knowledge topics")}
                    <ChevronRight size={14} />
                  </button>
                )}
              </div>
              {project && library && !readOnly ? (
                <WikiPanel
                  key={project.id}
                  projectId={project.id}
                  view={library.view}
                  workspaceRoot={workspace.root}
                  settingsOnly
                  onReview={() => navigate("review")}
                  provider={wikiProvider}
                  onSaved={onWikiSaved}
                  onClose={onClose}
                  onOpenSource={() => {}}
                  onImport={() => {}}
                />
              ) : (
                <div className="sm-box sm-stack">
                  <h4>{t("专题资料范围", "Topic scope")}</h4>
                  <p>
                    {t(
                      "专题问答仅使用已发布、仍然有效的核验原句。切片与检索设置不会扩大专题授权。",
                      "Topic answers use only verified, still-valid passages in published topics. Retrieval settings do not expand access.",
                    )}
                  </p>
                  <p>
                    {t(
                      "手动选段和后续整篇自动维护分别授权。更新索引不会自动发布专题。",
                      "Selecting passages and enabling ongoing full-document maintenance are separate permissions. Index updates do not publish topics.",
                    )}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {active &&
        library &&
        project &&
        (active === "rename" ? (
          <SpaceNameDialog
            projects={library.view.projects}
            project={project}
            returnFocus={rename.current ?? undefined}
            backdropClassName="sm-name-cover"
            onClose={() => setTool(undefined)}
            onBeforeAction={library.onBeforeAction}
            onMutationBusy={library.onMutationBusy}
            onRefresh={library.onRefresh}
            onSaved={(id, title) => {
              library.onSpaceRename(id, title);
              setTool(undefined);
            }}
          />
        ) : (
          createPortal(
            <div className="sm-sheet-host">
              <SpaceSheet
                kind={active}
                project={project}
                documents={library.view.documents}
                reviewSource={active === "graph" ? reviewSource : undefined}
                initial={
                  active === "properties" && reviewSource
                    ? [reviewSource]
                    : undefined
                }
                onClose={() => {
                  setReviewSource(undefined);
                  setTool(undefined);
                }}
                onOpen={(d) => {
                  onClose();
                  library.onOpen(d);
                }}
                onGraphSource={
                  library.onGraphSource
                    ? (target) => {
                        onClose();
                        library.onGraphSource?.(target);
                      }
                    : undefined
                }
              />
            </div>,
            document.body,
          )
        ))}
      {leave &&
        createPortal(
          <ModalDialog
            label={
              tab === "wiki"
                ? t("离开专题设置？", "Leave topic settings?")
                : (tab==="digest" || tab==="work" || tab==="overview") ? t("放弃草稿？","Discard draft?") : t("放弃未保存的规则？", "Discard unsaved rules?")
            }
            className="sm-review sm-discard"
            backdropClassName="sm-cover sm-review-cover"
            onClose={() => setLeave(null)}
          >
            <header className="sm-header">
              <h2>
                {tab === "wiki"
                  ? t("离开专题设置？", "Leave topic settings?")
                  : (tab==="digest" || tab==="work" || tab==="overview") ? t("放弃草稿？","Discard draft?") : t("放弃未保存的规则？", "Discard unsaved rules?")}
              </h2>
            </header>
            <div className="sm-body sm-stack">
              <p>
                {tab === "wiki"
                  ? t(
                      "资料范围或维护方式尚未保存。",
                      "Changes to topic access or maintenance are not saved.",
                    )
                  : (tab==="work" || tab==="overview") ? t("离开会丢失未保存的修改。","Leaving discards unsaved changes.") : tab==="digest" ? t("周报草稿尚未保存。可返回编辑，复制或保存到空间。","Return to the draft to copy it or save it in this space.") : t(
                      "离开后，当前规则草稿会丢失，已保存的规则保持不变。",
                      "Leaving will discard this draft. Saved settings will stay unchanged.",
                    )}
              </p>
            </div>
            <footer className="sm-footer">
              <button
                type="button"
                data-autofocus
                className="sm-btn sm-primary"
                onClick={() => setLeave(null)}
              >
                {t("继续编辑", "Keep editing")}
              </button>
              {tab === "wiki" && (
                <button
                  type="button"
                  className="sm-btn"
                  onClick={() => {
                    setLeave(null);
                    requestAnimationFrame(() => {
                      const save =
                        body.current?.querySelector<HTMLButtonElement>(
                          ".wiki-policy-footer .primary",
                        );
                      if (save && !save.disabled) save.click();
                      else
                        body.current
                          ?.querySelector<HTMLElement>(".wm-editor input")
                          ?.focus();
                    });
                  }}
                >
                  {t("返回并保存设置", "Review and save settings")}
                </button>
              )}
              <button
                type="button"
                className="sm-btn sm-destructive"
                onClick={() => {
                  setLeave(null);
                  navigate(leave, true);
                }}
              >
                {t("放弃更改", "Discard changes")}
              </button>
            </footer>
          </ModalDialog>,
          document.body,
        )}
      {change && (
        <ReviewChanges
          change={change}
          name={name}
          documents={docs}
          disabled={readOnly || locks}
          onClose={() => setChange(null)}
          onConfirm={confirm}
        />
      )}
    </ModalDialog>
  );
}
