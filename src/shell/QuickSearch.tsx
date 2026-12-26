import { recentDocuments, openedAt, recentKey } from "./deskActivity";
import PositionPrivacy from "./PositionPrivacy";
import DeskGroups from "./DeskGroups";
import {runStatus} from "../assistant/creationFlow";
import type { CreationRecord } from "../assistant/creationFlow";
import { readLayoutSetting, writeLayoutSetting } from "../platform/layout";
import { scanTrackedTasks } from "../content/tasks";
import type { PersonalRecord } from "../tasks/personal";
import { CircleCheck, Image as Picture, Play } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  searchPassages,
  cancelPassages,
  searchHistory,
  previewAnswer,
  type HistoryPreview,
  searchTasks,
  searchCreations,
  type HistoryHit,
} from "../space/quickSearch";
import {
  ArrowRight,
  FileText,
  MessageSquareText,
  Search,
  TextQuote,
  X,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { useLocale } from "../i18n";
import { isImeEvent } from "../platform/ime";
import { layout } from "../library/Organization";
import type { LibraryView } from "../library";
import type { Workspace, SearchResult, FileEntry } from "../types";
import "./quick-search.css";

export const historyDraftWarning = (t: (zh: string, en: string) => string) => t(
  "这段会话有另一分支的未发送草稿。请先回到原会话处理草稿，再从这里继续。",
  "An unsent draft belongs to another branch. Resolve it in the original chat before continuing here.",
);

export type SearchDestination =
  | { kind: "file"; path: string; passage?: SearchResult; documentId?: string }
  | {
      kind: "history";
      id: string;
      general: boolean;
      turn?: string;
      candidate?: string;
    }
  | { kind: "task"; id: string }
  | { kind: "creation"; record: CreationRecord }
  | { kind: "lookup"; query: string }
  | { kind: "full"; query: string };
type Props = {
  workspace: Workspace;
  library: LibraryView;
  returnFocus?: HTMLElement;
  onClose: () => void;
  onOpen: (
    result: SearchDestination,
    projectId: string | null,
  ) => Promise<boolean>;
};
function flatten(files: FileEntry[]): { path: string; title: string }[] {
  return files.flatMap((f) =>
    f.directory ? flatten(f.children) : [{ path: f.path, title: f.name }],
  );
}
const displayError = (e: unknown) => String(e).replace(/^Error: /, "");
function snippet(text: string, term: string) {
  const offset = text.toLowerCase().indexOf(term.toLowerCase());
  const start = Math.max(0, offset - 35);
  return (
    (start ? "…" : "") +
    text
      .slice(start, start + 120)
      .replace(/\s+/g, " ")
      .trim() +
    (start + 120 < text.length ? "…" : "")
  );
}
export default function QuickSearch({
  workspace,
  library,
  returnFocus,
  onClose,
  onOpen,
}: Props) {
  const { t } = useLocale();
  const [project, setProject] = useState(workspace.managedProjectId || "");
  const [deskOpen, setDeskOpen] = useState(false);
  const [tab, setTab] = useState<"files" | "history" | "tasks" | "works">(
    "files",
  );
  const pref = recentKey;
  const [,privacyChanged]=useState(0);
  const [hideRecent, setHideRecent] = useState(
    () => readLayoutSetting(pref) === "1",
  );
  const [extra, setExtra] = useState<{
    project: string;
    tasks?: PersonalRecord[];
    works?: CreationRecord[];
    failure?: string;
  }>();
  useEffect(() => {
    if (tab !== "tasks" && tab !== "works") return;
    let live = true;
    setExtra(undefined);
    void (async () => {
      if (tab === "tasks") {
        const tasks = await searchTasks();
        if (live) setExtra({ project, tasks: tasks ?? [] });
      } else {
        const works = await searchCreations(project);
        if (live) setExtra({ project, works });
      }
    })().catch((e) => {
      if (live) setExtra({ project, failure: displayError(e) });
    });
    return () => {
      live = false;
    };
  }, [project, tab]);
  const [resumable, resume]=useState<{project:string;tasks:PersonalRecord[];works:CreationRecord[];partial:boolean}>();
  const [value, setValue] = useState("");
  const [selected, setSelected] = useState<string>();
  const [opening, setOpening] = useState(false);
  const [preview, setPreview] = useState<HistoryPreview & {
    target: Extract<SearchDestination, {kind: "history"}>;
    key: string;
  }>();
  const [failure, setFailure] = useState("");
  const [result, setResult] = useState<{
    key: string;
    passages?: SearchResult[];
    warning?: string | null;
    history?: HistoryHit[];
    error?: string;
  }>();
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const term = value.trim(),
    key = JSON.stringify([tab, project, term]);
  const [page, setPage] = useState({key,extra:0});
  const allowance = page.key===key ? page.extra : 0;
  const limit=(tab==="files"?12:100)+allowance;
  const showResume = tab==="files" && !term && !hideRecent;
  useEffect(()=>{
    resume(undefined);
    if(!showResume)return;
    let live=true;
    const timer=window.setTimeout(()=>{
      void Promise.allSettled([searchTasks(),project?searchCreations(project):Promise.resolve([])]).then(([a,b])=>{
        if(live)resume({project,tasks:a.status==="fulfilled"?a.value??[]:[],works:b.status==="fulfilled"?b.value??[]:[],partial:a.status==="rejected"||b.status==="rejected"});
      });
    },170);
    return ()=>{live=false;window.clearTimeout(timer)};
  },[showResume,project]);
  const projects = library.projects.filter((p) => !p.archived);
  const [folders,setFolders] = useState<{space:string; locations:Record<string,string>}>();
  useEffect(() => {
    if (!project || tab !== "files") return;
    let live = true;
    void layout(project).then(result => {
      if (live && result?.locations) setFolders({space:project,locations:result.locations});
    }).catch(() => { /* A readable space label is still available offline. */ });
    return () => { live=false; };
  }, [project,tab]);
  const readablePath = (d:{title:string;path:string}) => {
    if (!project) return d.title === d.path ? "" : d.path;
    const folder = folders?.space === project && "id" in d && typeof d.id === "string" ? folders.locations[d.id] : "";
    return [projects.find(p=>p.id===project)?.title ?? workspace.name,folder].filter(Boolean).join(" / ");
  };
  const titles = useMemo(() => {
    if (tab !== "files" || !term) return [];
    const candidates = project
      ? library.documents.filter(
          (d) => d.projectId === project && d.status === "ready",
        )
      : flatten(workspace.files);
    const lower = term.toLowerCase();
    return candidates
      .filter(
        (d) =>
          d.title.toLowerCase().includes(lower) ||
          (project ? readablePath(d) : d.path).toLowerCase().includes(lower),
      )
      .slice(0, limit+1);
  }, [limit, tab, term, project, folders, library.documents, library.projects, workspace.files]);
  useEffect(() => {
    setSelected(undefined);
    setFailure("");
    if (
      tab === "tasks" ||
      tab === "works" ||
      (tab === "files" && !term && hideRecent)
    )
      return;
    let live = true;
    let requestId: string | undefined;
    const timer = setTimeout(async () => {
      try {
        const args = { projectId: project || null, query: term };
        if (tab === "files" && term) requestId = crypto.randomUUID();
        const next =
          requestId
            ? await searchPassages(args, requestId)
            : { history: await searchHistory(args) };
        if (live) setResult({ key, ...next });
      } catch (e) {
        if (live) setResult({ key, error: displayError(e) });
      } finally {
        requestId = undefined;
      }
    }, 160);
    return () => {
      live = false;
      if (requestId) void cancelPassages(requestId).catch(() => {});
      clearTimeout(timer);
    };
  }, [key, tab, project, term, hideRecent]);
  const current = result?.key === key ? result : undefined;
  type Row = {
    key: string;
    title: string;
    detail: string;
    group: string;
    target: SearchDestination;
  };
  const rows: Row[] = titles.slice(0,limit).map((d) => ({
    key: "file" + d.path,
    title: d.title,
    detail: readablePath(d),
    group: t("文档", "Documents"),
    target: { kind: "file", path: d.path },
  }));
  for (const hit of current?.passages || [])
    rows.push({
      key: "passage" + hit.id,
      title:
        (hit.title || hit.path) + " · " + t("行 ", "line ") + hit.startLine,
      detail: snippet(hit.text, term),
      group: t("正文片段", "Passages"),
      target: { kind: "file", path: hit.path, passage: hit },
    });
  for (const hit of current?.history || [])
    rows.push({
      key: JSON.stringify(["history", hit.id, hit.turn, hit.candidate]),
      title: hit.title,
      detail:
        hit.excerpt ||
        (hit.general ? t("普通问答", "General chat") : hit.scopeLabel),
      group: t("会话", "Conversations"),
      target: {
        kind: "history",
        id: hit.id,
        general: hit.general,
        // A recent item resumes the live conversation, never a cached leaf.
        ...(term && hit.turn ? { turn: hit.turn, candidate: hit.candidate } : {}),
      },
    });
  if (tab === "files" && !term) {
    const recent = rows.map((row, i) => ({
      row,
      at: Date.parse(current?.history?.[i]?.updatedAt ?? "") || 0,
    }));
    for (const d of recentDocuments(library,project)) {
      recent.push({
        row: {
          key: "recent:" + d.id,
          title: d.title,
          detail: readablePath(d),
          target: { kind: "file", path: d.path },
          group: "",
        },
        at: openedAt(d),
      });
    }
    rows.length = 0;
    if (showResume) {
      const sorted=recent.sort((a,b)=>b.at-a.at);
      // Keep each recent activity accessible even after a long reading session.
      const covered=new Map<string,number>();
      for(const {row} of sorted){
        const kind=row.target.kind==="history"?"chat":row.target.kind==="file"&&row.target.path.endsWith(".board.md")?"board":"document";
        const count=covered.get(kind)??0;
        if(count>=(kind==="board"?1:2))continue;
        covered.set(kind,count+1);
        rows.push({...row,group:t("继续上次","Resume")});
      }
      if(resumable?.project===project){
        const tasks:Row[]=[];
        for(const r of resumable.tasks){
          const task=r.content && scanTrackedTasks(r.content)[0];
          if(!task||task.done)continue;
          tasks.push({key:"task:"+r.id,title:task.title,group:t("未完成 · 个人任务","Open · personal tasks"),detail:[task.inProgress?t("进行中","In progress"):t("待开始","Not started"),task.due].filter(Boolean).join(" · "),target:{kind:"task",id:r.id}});
          if(tasks.length===2)break;
        }
        rows.push(...tasks);
        const pending=(v:CreationRecord)=>v.kind==="video"&&["unknown","queued","in_progress","completed"].includes(v.status);
        for(const v of [...resumable.works].sort((a,b)=>Number(pending(b))-Number(pending(a))).slice(0,2)){
          rows.push({key:"media:"+v.id,title:v.prompt,group:t("继续创作","Studio"),detail:v.kind==="video"?runStatus(v)+" · "+v.model:v.model,target:{kind:"creation",record:v}});
        }
      }
    }
  }
  if (tab === "tasks" && extra?.project === project)
    for (const r of extra.tasks ?? []) {
      if (!r.content?.toLowerCase().includes(term.toLowerCase())) continue;
      const task = scanTrackedTasks(r.content)[0];
      if (!task || !task.title.toLowerCase().includes(term.toLowerCase()))
        continue;
      rows.push({
        key: r.id,
        title: task.title,
        detail: [
          task.done
            ? t("已完成", "Done")
            : task.inProgress
              ? t("进行中", "In progress")
              : t("待开始", "Open"),
          task.due,
        ]
          .filter(Boolean)
          .join(" · "),
        group: t("个人任务", "Personal tasks"),
        target: { kind: "task", id: r.id },
      });
      if (rows.length > limit) break;
    }
  if (tab === "works" && extra?.project === project)
    for (const item of extra.works ?? []) {
      if (
        !(item.prompt + " " + item.model)
          .toLowerCase()
          .includes(term.toLowerCase())
      )
        continue;
      rows.push({
        key: item.id,
        title: item.prompt,
        detail: item.model,
        group: t("最近创作", "Recent creations"),
        target: { kind: "creation", record: item },
      });
      if (rows.length > limit) break;
    }
  const more = titles.length>limit || ((tab==="tasks"||tab==="works")&&rows.length>limit);
  if (more && tab!=="files") rows.length=limit;
  // Late history results can move an explicitly selected note down the list.
  // Never let Enter follow its old row number to a different destination.
  const active = selected === undefined ? (rows.length ? 0 : -1) : rows.findIndex(row => row.key === selected);
  useEffect(() => {
    if (active >= 0)
      document
        .getElementById(resultsId + "-" + active)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [active, resultsId]);
  const enter = async (target: SearchDestination, resumeHere = false) => {
    if (opening) return;
    setOpening(true);
    setFailure("");
    try {
      if (!resumeHere && target.kind === "history" && target.turn && target.candidate) {
        const answer = await previewAnswer({
          projectId: project || null, general: target.general,
          conversation: target.id, turn: target.turn, candidate: target.candidate,
        });
        setPreview({ ...answer, target, key });
        return;
      }
      if (await onOpen(target, project || null)) onClose();
      else
        setFailure(
          t(
            "暂时无法打开，请检查当前文档或稍后重试。",
            "Could not open this item. Check the current document and try again.",
          ),
        );
    } catch (error) {
      setFailure(displayError(error));
    } finally {
      setOpening(false);
    }
  };
  const loading =
    tab === "tasks" || tab === "works"
      ? extra?.project !== project
      : !current && (tab === "history" || !!term);
  const extraHint =
    tab === "tasks"
      ? t("查找个人任务", "Find personal tasks")
      : tab === "works"
        ? t("查找图片或视频", "Find images or video")
        : null;
  if (deskOpen && project) {
    return <DeskGroups key={project} library={library} project={project}
      returnFocus={returnFocus} onOpen={onOpen} onClose={onClose}
      onBack={() => setDeskOpen(false)} />;
  }
  if (preview?.key === key) {
    const back = () => { setPreview(undefined); setFailure(""); };
    return (
      <ModalDialog key="preview" label={t("历史回答预览", "Answer preview")}
        className="quick-search" onClose={back} busy={opening} returnFocus={returnFocus}>
        <div className="quick-search-filters">
          <button type="button" onClick={back} disabled={opening}>{t("返回结果", "Back to results")}</button>
          <strong>{preview.historical ? t("历史分支", "Earlier branch") : t("当前分支", "Current branch")}</strong>
          <span>{t("只读预览", "Read-only preview")}</span>
        </div>
        <article className="quick-search-answer" tabIndex={0}>
          <strong>{preview.question}</strong>
          <p>{preview.text}</p>
        </article>
        <div className="quick-search-status" role="status">
          {failure || (preview.draftConflict
            ? historyDraftWarning(t)
            : t("从这里继续后，追问和默认导出将使用此处的分支。", "Continuing here will use this branch for follow-ups and default exports."))}
        </div>
        <button type="button" className="quick-search-full" disabled={opening || preview.draftConflict}
          onClick={() => void enter(preview.target, true)}>
          {t("从这里继续", "Continue from here")} <ArrowRight size={15} />
        </button>
      </ModalDialog>
    );
  }
  return (
    <ModalDialog
      label={t("搜索与继续", "Search & resume")}
      onClose={onClose}
      busy={opening}
      returnFocus={returnFocus}
      className="quick-search"
    >
      <div className="quick-search-head">
        <Search size={19} aria-hidden="true" />
        <input
          ref={input}
          role="combobox"
          data-autofocus
          maxLength={200}
          value={value}
          aria-label={
            extraHint
              ? extraHint
              : tab === "files"
                ? t("查找标题或原文", "Find a title or passage")
                : t("查找会话或提问", "Find a chat or question")
          }
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={resultsId}
          aria-activedescendant={
            active >= 0 ? resultsId + "-" + active : undefined
          }
          placeholder={
            extraHint
              ? extraHint
              : tab === "files"
                ? t("查找标题或原文…", "Find a title or passage…")
                : t(
                    "查找会话标题或以前的提问…",
                    "Find a chat or an earlier question…",
                  )
          }
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (isImeEvent(e.nativeEvent) || isImeEvent(e)) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const next = Math.max(0, Math.min(rows.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
              setSelected(rows[next]?.key);
            } else if (e.key === "Enter" && active >= 0) {
              e.preventDefault();
              void enter(rows[active].target);
            }
          }}
        />
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          disabled={opening}
          aria-label={t("关闭搜索", "Close search")}
        >
          <X size={16} />
        </button>
      </div>
      <div className="quick-search-filters">
        <div role="group" aria-label={t("查找内容", "Search for")}>
          {(["files", "history", "tasks", "works"] as const)
            .filter((k) => k !== "works" || !!project)
            .map((k) => (
              <button
                type="button"
                key={k}
                aria-pressed={tab === k}
                onClick={() => {
                  setTab(k);
                  input.current?.focus();
                }}
              >
                {k === "files"
                  ? t("空间资料", "Space files")
                  : k === "tasks"
                    ? t("个人任务", "Tasks")
                    : k === "works"
                      ? t("作品", "Creations")
                      : t("会话历史", "Chat history")}
              </button>
            ))}
          {project && <button type="button" disabled={opening} aria-haspopup="dialog"
            onClick={() => setDeskOpen(true)}>{t("案头", "Desk groups")}</button>}
        </div>
        <select
          hidden={tab === "tasks"}
          value={project}
          aria-label={t("搜索空间", "Search in space")}
          onChange={(e) => {
            setProject(e.target.value);
            input.current?.focus();
          }}
        >
          {!workspace.managedProjectId && (
            <option value="">{workspace.name}</option>
          )}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </div>
      <div
        className="quick-search-results"
        role="listbox"
        id={resultsId}
        aria-label={t("搜索结果", "Search results")}
        aria-busy={loading}
      >
        {rows.map((row, i) => (
          <div key={row.key} role="presentation">
            {row.group !== rows[i - 1]?.group && (
              <div className="quick-search-group" aria-hidden="true">
                {row.group}
              </div>
            )}
            <button
              type="button"
              role="option"
              id={resultsId + "-" + i}
              aria-selected={i === active}
              tabIndex={-1}
              disabled={opening}
              aria-label={row.group + " · " + row.title}
              aria-description={row.detail || undefined}
              onPointerMove={() => setSelected(row.key)}
              onClick={() => void enter(row.target)}
            >
              {row.target.kind === "task" ? (
                <CircleCheck size={17} />
              ) : row.target.kind === "creation" ? (
                row.target.record.kind === "image" ? (
                  <Picture size={17} />
                ) : (
                  <Play size={17} />
                )
              ) : row.target.kind === "history" ? (
                <MessageSquareText size={17} />
              ) : row.target.kind === "file" && row.target.passage ? (
                <TextQuote size={17} />
              ) : (
                <FileText size={17} />
              )}
              <span>
                <strong>{row.title}</strong>
                {row.detail && <small>{row.detail}</small>}
              </span>
            </button>
          </div>
        ))}
      </div>
      {tab === "files" && !term && (
        <PositionPrivacy onChange={()=>privacyChanged(i=>i+1)} />
      )}
      <div className="quick-search-status" role="status">
        {tab === "files" && !term && (
          <button
            type="button"
            className="text-button"
            style={{ float: "right" }}
            onClick={() => {
              setHideRecent(!hideRecent);
              writeLayoutSetting(pref, hideRecent ? "0" : "1");
            }}
          >
            {hideRecent
              ? t("显示最近", "Show recent")
              : t("隐藏最近", "Hide recent")}
          </button>
        )}
          {tab==="tasks" && <span>{t("个人任务 · 跨空间","Personal tasks · All spaces")}</span>}
        {more && <button type="button" className="text-button" disabled={opening}
          onClick={()=>setPage({key,extra:allowance+50})}>
          {tab==="files"?t("更多文档","More documents"):t("查看更多","Show more")}
        </button>}
        {failure ||
          ((tab === "tasks" || tab === "works") &&
            extra?.project === project &&
            extra.failure) ||
          current?.error ||
          (current?.warning && t("部分结果可能未显示，请缩小范围或更新索引。", "Search limit reached. Results may be incomplete. Narrow the scope or refresh the index.")) ||
          (showResume && resumable?.project===project && resumable.partial && t("部分任务或作品暂时无法读取","Some tasks or creations are unavailable")) ||
          (loading
            ? t("正在本机查找…", "Searching locally…")
            : more ? t("已显示前 "+limit+(tab==="files"?" 篇标题匹配":" 项"),"Showing first "+limit+(tab==="files"?" matching titles":" results"))
            : rows.length
              ? t("找到 " + rows.length + " 项", rows.length + " results")
              : !term && tab === "files"
                ? t(
                    "输入关键词，查找这个空间的文档和已索引正文。",
                    "Enter a term to find documents and indexed passages in this space.",
                  )
                : t("没有找到匹配项", "No matches"))}
      </div>
      {tab === "files" && (
        <div className="quick-search-actions">
        {project && term && <button type="button" className="quick-search-full"
          title={t("在 AI 问答中准备本机精确查找，不调用模型", "Prepare a local search in Chat without calling a model")}
          disabled={opening || Array.from(term).length > 100}
          onClick={() => void enter({kind:"lookup", query:term})}>
          {Array.from(term).length>100 ? t("精确查找限 100 字","Exact search supports 100 characters") : t("去问答准备本机查原文","Prepare local lookup in Chat")} <ArrowRight size={15} />
        </button>}
        <button
          type="button"
          className="quick-search-full"
          disabled={opening}
          onClick={() => void enter({ kind: "full", query: term })}
        >
          {t("进入完整资料检索", "Open detailed search")}
          <ArrowRight size={15} />
        </button>
        </div>
      )}
    </ModalDialog>
  );
}
