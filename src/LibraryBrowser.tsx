import type { SpaceTab } from "./space/SpaceManager";
import { Plus } from "lucide-react";
import { invoke as callNative } from "./platform/ipc";
import { FileCollection, type Collection } from "./library/FileCollection";
import { QuickViews, shortTitle, SpaceDirectory } from "./library/SpaceDirectory";
import "./library/directory.css";
import type { AnswerSourceLink } from "./content/answerSourceLink";
import SpaceSheet, {eligibleNotes, type Sheet} from "./space/SpaceSheet";
import { Sparkles, TableProperties, RotateCcw } from "lucide-react";
import TopicSpaceTabs from "./knowledge/TopicSpaceTabs";
import ImageGeneration from "./assistant/ImageGeneration";
import DirectImagePreview from "./library/DirectImagePreview";
import { open as chooseFile } from "@tauri-apps/plugin-dialog";
import {
  FolderPath,
  childFolders,
  folderParent,
  folderName,
} from "./library/FolderPath";
import { CreateEntry, type NewDocumentRequest, type NewEntry } from "./library/CreateEntry";
import { LibraryMenu, NewMenu, SpacePicker } from "./library/LibraryMenus";
import { imageName, boardName, mindName, label } from "./library/mediaTypes";
import { layout, empty, FolderTree } from "./library/Organization";

import { Image as Photo, PanelsTopLeft, Network, Folder, Settings2, X } from "lucide-react";
import ModalDialog from "./ModalDialog";
import SpaceNameDialog from "./library/SpaceNameDialog";
import { translate as t, msg, documentCount } from "./i18n";
import {
  dismissOnOutside,
  focusMenuButton,
} from "./platform/menu";
import { imeBoundary, isImeEvent } from "./platform/ime";
import {
  Fragment,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  selectDocuments,
  type LibraryTab,
  type DocumentSort,
} from "./library/selectors";
import { useViewPreferences } from "./library/useViewPreferences";
import BundleDialog from "./library/BundleDialog";
import TrashDialog from "./library/TrashDialog";
import { invoke } from "@tauri-apps/api/core";
import {
  FileText,
  Trash2,
  Download,
  MoreHorizontal,
  Pencil,
  History,
  RefreshCw,
  Pin,
  Database,
  Archive,
  Link2,
  Search,
} from "lucide-react";
import SourceReviewDialog from "./SourceReviewDialog";
import RelinkDialog from "./RelinkDialog";
import type { LibraryView, LibraryDocument, ImportTask } from "./library";
interface Props {
  view: LibraryView;
  projectId: string;
  compact?: boolean;
  collection?: Collection;
  onBrowseCollection?: (value: Collection) => void;
  onSettingsTab?: (tab: SpaceTab) => void;
  sidebarVisible?: boolean;
  browseFolder?: string;
  onBrowseFolder?: (path: string) => void;
  onOpenBook?: () => void;
  onOpenDirectory?: () => void;
  onRecovery?: () => void;
  onSpaces?: () => void;
  folderNavigation?: Map<string, { top: number; focus: string }>;
  busy: boolean;
  selected?: string;
  onProject: (id: string, committed?: boolean) => void;
  onOpenBeside?: (doc: LibraryDocument) => void;
  onOpen: (doc: LibraryDocument) => void;
  onGraphSource?: (reference: AnswerSourceLink) => void;
  onNew: (folder?: string, request?: NewDocumentRequest) => void;
  onImport: (task?: ImportTask, folder?: string) => void;
  onSearch?: () => void;
  onRefresh: () => Promise<void>;
  onTrash: (doc: LibraryDocument, restore: boolean) => Promise<void>;
  onBeforeAction: () => Promise<boolean>;
  onArchiveImport?: (task: ImportTask) => Promise<void>;
  onError: (e: unknown) => void;
  onDocumentChanged?: (doc: LibraryDocument) => Promise<void>;
  onMutationBusy?: (busy: boolean) => void;
  pins?: string[];
  onPin?: (id: string, pinned: boolean) => Promise<void>;
  onIndex?: () => void;
  onBackup?: () => void;
  onManage?: () => void;
  onKnowledge?: (ids:string[])=>void;
  onOrganize?: (ids: string[]) => void;
  onChunks?: (path:string) => void;
  onTopics?: (ids?: string[]) => void;
  onCompose?: (id:string, ids:string[]) => void;
  firstUseGuide?: ReactNode;
}
export default function LibraryBrowser(props: Props) {
  if (!props.compact && props.collection && props.collection !== "trash")
    return <FileCollection key={props.collection} busy={props.busy} view={props.view}
      collection={props.collection} selectedProject={props.projectId} navigation={props.folderNavigation}
      open={props.onOpen} back={() => props.onBrowseFolder?.("")} />;
  return <LibraryBrowserView {...props} key={!props.compact && props.collection==="trash" ? "trash":"library"}/>;
}

function LibraryBrowserView({
  collection,
  onBrowseCollection,
  onSettingsTab,
  onOpenBook,
  onOpenDirectory,
  onRecovery,
  view,
  projectId,
  compact,
  sidebarVisible,
  browseFolder,
  onBrowseFolder,
  onSpaces,
  folderNavigation,
  busy,
  selected,
  onProject,
  onOpen, onOpenBeside,
  onGraphSource,
  onNew,
  onImport,
  onSearch,
  onRefresh,
  onTrash,
  onBeforeAction,
  onArchiveImport,
  onError,
  onDocumentChanged,
  onMutationBusy,
  pins = [],
  onPin,
  onIndex,
  onBackup,
  onTopics, onManage, onOrganize, onKnowledge, onChunks, onCompose,
  firstUseGuide,
}: Props) {
  const [sheet, setSheet] = useState<{id:string; kind:Sheet}>();
  const [topicDocs,setTopicDocs]=useState<string[]>([]);
  useEffect(()=>{setTopicDocs([]);setSheet(undefined)},[projectId]);
  const [query, setQuery] = useState(""),
    [localTab, setTab] = useState<LibraryTab>("all"),
    [menu, setMenu] = useState(""),
    [rename, setRename] = useState<LibraryDocument | null>(null),
    [title, setTitle] = useState("");
  const [searching, setSearching] = useState(false);
  const findButton = useRef<HTMLButtonElement>(null);
  const inTrash = !compact && collection === "trash";
  const tab = inTrash ? "trash" : localTab;
  function browse(value: Collection) {
    setSearching(false);
    setQuery("");
    if (onBrowseCollection) onBrowseCollection(value);
    else setTab(value === "files" ? "all" : value);
  }
  const [review, setReview] = useState<{
    document: LibraryDocument;
    tab: "source" | "history";
  } | null>(null);
  const [naming, setNaming] = useState(false);
  const spaceSelector = useRef<HTMLButtonElement>(null);
  const {
    preferences,
    update: updateView,
    warning: viewWarning,
  } = useViewPreferences(projectId);
  const sortBy = preferences.sort;
  const pinnedIds = useMemo(() => new Set(pins), [pins]);
  const listRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  function rememberAnchor() {
    const list = listRef.current;
    if (!list) return;
    const top = list.getBoundingClientRect().top;
    const row = Array.from(
      list.querySelectorAll<HTMLElement>("[data-document-id]"),
    ).find((el) => el.getBoundingClientRect().bottom > top);
    anchor.current = row
      ? {
          id: row.dataset.documentId!,
          offset: row.getBoundingClientRect().top - top,
        }
      : null;
  }
  useEffect(() => {
    setTab("all");
    setSearching(false);
    setMenu("");
    setQuery("");
    anchor.current = null;
  }, [projectId]);
  const [typeFilter, setTypeFilter] = useState("all");
  const [relink, setRelink] = useState<LibraryDocument | null>(null);
  const [trashDetail, setTrashDetail] = useState<LibraryDocument | null>(null);
  const [pinSaving, setPinSaving] = useState("");
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const entryKey = useRef("Home");
  useLayoutEffect(() => {
    if (!menu || !popup.current || !menuTrigger.current) return;
    const panel = popup.current;
    const trigger = menuTrigger.current;
    const anchor = trigger.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const above = anchor.top - gap - margin;
    const below = window.innerHeight - anchor.bottom - gap - margin;
    const placeAbove = below < panel.offsetHeight && above > below;
    panel.style.left =
      Math.max(
        margin,
        Math.min(
          window.innerWidth - panel.offsetWidth - margin,
          anchor.right - panel.offsetWidth,
        ),
      ) + "px";
    if (placeAbove)
      panel.style.bottom = window.innerHeight - anchor.top + gap + "px";
    else panel.style.top = anchor.bottom + gap + "px";
    panel.style.maxHeight = Math.max(0, placeAbove ? above : below) + "px";
    focusMenuButton(panel, entryKey.current);
    const close = () => setMenu("");
    const unwatch = dismissOnOutside(
      (event) =>
        event.composedPath().includes(panel) ||
        event.composedPath().includes(trigger),
      close,
    );
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(trigger))
        close();
    };
    window.addEventListener("resize", close);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      unwatch();
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [menu]);
  const pendingImports = view.pendingImports.filter(
    (t) => t.projectId === projectId,
  );
  const project = view.projects.find((p) => p.id === projectId);
  const [organ, setOrgan] = useState(empty),
    [localFolder, setLocalFolder] = useState("");
  const folder = browseFolder ?? localFolder;
  const destination = folder;
  const navigate = (path: string) => {
    setTab("all");
    setQuery("");
    setTypeFilter("all");
    if (onBrowseFolder) onBrowseFolder(path);
    else setLocalFolder(path);
  };
  const pageRef = useRef<HTMLElement>(null);
  const [loadedProject, setLoadedProject] = useState("");
  const navigationKey = projectId + "/" + folder;
  function rememberEntry(key: string) {
    if (!compact && pageRef.current)
      folderNavigation?.set(navigationKey, {
        top: pageRef.current.scrollTop,
        focus: key,
      });
  }
  useLayoutEffect(() => {
    if (
      compact ||
      !folderNavigation ||
      !pageRef.current ||
      loadedProject !== projectId
    )
      return;
    const page = pageRef.current;
    const saved = folderNavigation.get(navigationKey);
    page.scrollTop = saved?.top ?? 0;
    const frame = requestAnimationFrame(() => {
      const target = [
        ...page.querySelectorAll<HTMLButtonElement>("[data-nav-key]"),
      ].find((b) => b.dataset.navKey === saved?.focus);
      if (
        target &&
        (!window.document.activeElement ||
          window.document.activeElement === window.document.body ||
          page.contains(window.document.activeElement))
      )
        target.focus({ preventScroll: true });
      page.scrollTop = saved?.top ?? 0;
    });
    const capture = (e: FocusEvent) => {
      const key = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-nav-key]",
      )?.dataset.navKey;
      if (key) rememberEntry(key);
    };
    const scroll = () =>
      folderNavigation.set(navigationKey, {
        top: page.scrollTop,
        focus: folderNavigation.get(navigationKey)?.focus ?? "",
      });
    page.addEventListener("focusin", capture);
    page.addEventListener("scroll", scroll);
    return () => {
      cancelAnimationFrame(frame);
      page.removeEventListener("focusin", capture);
      page.removeEventListener("scroll", scroll);
    };
  }, [compact, loadedProject, navigationKey, projectId, folderNavigation]);
  useEffect(() => {
    if (!compact) {
      setTab("all");
      setQuery("");
      setTypeFilter("all");
    }
  }, [folder, compact]);
  const treeVisible =
    compact && tab === "all" && !query && organ.folders.length > 0;

  const [action, setAction] = useState(""),
    [value, setValue] = useState(""),
    [actionError, setActionError] = useState(""),
    [working, setWorking] = useState(false);
  const [moveDoc, setMoveDoc] = useState("");
  useEffect(() => {
    setLocalFolder("");
    setOrgan(empty);
    let live = true;
    function reload() {
      if ("__TAURI_INTERNALS__" in window)
        void layout(projectId)
          .then((v) => {
            if (live) {
              setOrgan(v);
              setLoadedProject(projectId);
            }
          })
          .catch(onError);
    }
    reload();
    window.addEventListener("inkstone-folders", reload);
    return () => {
      live = false;
      window.removeEventListener("inkstone-folders", reload);
    };
  }, [projectId]);
  const [previewFiles, setPreviewFiles] = useState<string[]>([]);
  async function pickImages() {
    try {
      const files = await chooseFile({
        multiple: true,
        filters: [
          {
            name: t("图片", "Images"),
            extensions: ["heic", "heif", "jpg", "jpeg", "png", "webp", "gif"],
          },
        ],
      });
      if (files) setPreviewFiles(Array.isArray(files) ? files : [files]);
    } catch (e) {
      onError(e);
    }
  }
  function startAction(kind: string) {
    setValue(
      kind === "renameFolder"
        ? folderName(folder)
        : kind === "moveFolder"
          ? folderParent(folder)
          : "",
    );
    setActionError("");
    setMenu("");
    setAction(kind);
  }
  const actionPending = useRef(false);
  async function applyAction(entry?: NewEntry) {
    if (actionPending.current || busy) return;
    actionPending.current = true;
    setWorking(true);
    setActionError("");
    let committed = false;
    try {
      if (action === "folder" && entry) {
        const path = [entry.folder, entry.title].filter(Boolean).join("/");
        setOrgan(await layout(projectId, "folder", path));
        committed = true;
        navigate(path);
      } else if (action === "renameFolder" || action === "moveFolder") {
        const name =
          action === "renameFolder" ? value.trim() : folderName(folder);
        if (!name || name.includes("/"))
          throw Error(t("请输入单个文件夹名称", "Enter a single folder name"));
        const parent = action === "renameFolder" ? folderParent(folder) : value;
        const target = parent ? parent + "/" + name : name;
        if (target !== folder) {
          setOrgan(await layout(projectId, "relocateFolder", target, folder));
          navigate(target);
        }
      } else if (action === "deleteFolder") {
        setOrgan(await layout(projectId, "deleteFolder", "", folder));
        navigate(folderParent(folder));
      } else if (action === "move") {
        await layout(projectId, "move", value, moveDoc);
      }
      window.dispatchEvent(new Event("inkstone-folders"));
      setAction("");
      await onRefresh();
    } catch (e) {
      if (action === "folder" && !committed)
        setActionError(String(e).replace(/^Error: /, ""));
      else onError(e);
    } finally {
      actionPending.current = false;
      setWorking(false);
    }
  }
  const allDocs = useMemo(() => selectDocuments(
    view.documents,
    projectId,
    tab,
    sortBy,
    query,
    pins,
    compact ? "all" : typeFilter,
  ), [view.documents, projectId, tab, sortBy, query, pins, compact, typeFilter]);
  const inDirectory = !compact && tab === "all";
  const docs = useMemo(() => inDirectory
    ? allDocs.filter((doc) => (organ.locations[doc.id] ?? "") === folder)
    : allDocs, [allDocs, inDirectory, organ.locations, folder]);
  const directories =
    inDirectory && typeFilter === "all"
      ? childFolders(organ.folders, folder).filter((f) =>
          folderName(f)
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase()),
        )
      : [];
  const readyDocuments = useMemo(() => compact
    ? []
    : view.documents.filter(
        (doc) => doc.projectId === projectId && doc.status === "ready",
      ), [compact, view.documents, projectId]);
  const resume = useMemo(() => !folder && tab === "all" && typeFilter === "all" && !query
    ? readyDocuments.filter(d => d.opened > 0).sort((a, b) => b.opened - a.opened).slice(0, 2)
    : [], [folder, tab, typeFilter, query, readyDocuments]);
  const showingFirstUse =
    !compact && !folder && !!firstUseGuide && readyDocuments.length === 0;
  const filtered = Boolean(query || (!compact && typeFilter !== "all"));
  const order = useMemo(() => docs.map((d) => d.id).join("|"), [docs]) + preferences.pinnedCollapsed;
  useLayoutEffect(() => {
    const list = listRef.current,
      old = anchor.current;
    if (list && old) {
      const row = Array.from(
        list.querySelectorAll<HTMLElement>("[data-document-id]"),
      ).find((el) => el.dataset.documentId === old.id);
      if (row)
        list.scrollTop +=
          row.getBoundingClientRect().top -
          list.getBoundingClientRect().top -
          old.offset;
    }
    rememberAnchor();
  }, [order]);
  const selectedNotes = useMemo(() => {
    if (!topicDocs.length || !projectId) return [];
    const eligible = new Set(eligibleNotes(view.documents, projectId).map(d => d.id));
    return topicDocs.filter(id => eligible.has(id));
  },[view.documents, topicDocs, projectId]);
  const [bundle,setBundle] = useState<{projectId: string; documentId: string|null; title: string}|null>(null);
  const [pages, setPages] = useState<Record<string, {start:number;limit:number}>>({});
  useEffect(() => {
    setPages(prev => Object.keys(prev).length ? {} : prev);
  }, [projectId,tab,folder,query,sortBy,typeFilter]);
  const exportDoc = async (
    d?: LibraryDocument,
    format: "bundle" | "document" | "original" | "office-original" = "bundle",
  ) => {
    try {
      if (!(await onBeforeAction())) return;
      if (d && format === "original") {
        await invoke("media_export_original", { documentId: d.id });
        return;
      }
      if(format==="bundle"){
        setMenu("");
        setBundle({projectId:d?.projectId??projectId,documentId:d?.id??null,title:d?.title??project?.title??""});
        return;
      }
      await invoke("library_export", {
        projectId: d?.projectId ?? projectId,
        documentId: d?.id ?? null,
        bundle: false,
        ...(format === "office-original" ? {original: true} : {}),
      });
    } catch (e) {
      onError(e);
    }
  };
  const renameExt=rename?.path.match(/\.[^.\/]+$/)?.[0] ?? "";
  const renamePreview=title.trim()+(/\.[^.\/]+$/.test(title.trim())?"":renameExt);
  const cancelRename=()=>{
    setRename(null);
    menuTrigger.current?.focus({preventScroll:true});
  };
  const renderRows = (scopedDocs: LibraryDocument[], key="") => {
    const step = tab === "recent" ? 50 : 60;
    const focus = selected ? scopedDocs.findIndex(d=>d.path===selected) : -1;
    const first = Math.max(0, Math.floor(focus / step) * step);
    const page = Object.hasOwn(pages,key) ? pages[key] : null;
    const start = page && page.start < scopedDocs.length ? page.start : first;
    const limit = Math.max(page?.limit ?? 0, start + step);
    return <>
    {start > 0 && <button type="button" className="library-more"
      onClick={()=>setPages(prev=>({...prev,[key]:{start:Math.max(0,start-step),limit}}))}>
      {t("加载前面的文档", "Load previous notes")} · {start}
    </button>}
    {scopedDocs.slice(start,limit).map((d, i) => (

      <Fragment key={d.id}>
        {tab === "all" && pinnedIds.has(d.id) && i === 0 && (
          <button
            className="library-pin-heading"
            aria-expanded={!preferences.pinnedCollapsed}
            onClick={() =>
              updateView({
                ...preferences,
                pinnedCollapsed: !preferences.pinnedCollapsed,
              })
            }
          >
            {msg("置顶 ·")}{" "}
            {preferences.pinnedCollapsed ? msg("展开") : msg("收起")}
          </button>
        )}
        {tab === "all" &&
          !pinnedIds.has(d.id) &&
          i > 0 &&
          pinnedIds.has(scopedDocs[start + i - 1].id) && (
            <div className="library-pin-heading">{msg("空间文档")}</div>
          )}
        {!(
          tab === "all" &&
          pinnedIds.has(d.id) &&
          preferences.pinnedCollapsed
        ) && (
          <div
            key={d.id}
            data-document-id={d.id}
            onContextMenu={event=>{
              if((event.target as Element).closest('[role="menu"]'))return;
              const more=event.currentTarget.querySelector<HTMLButtonElement>(".library-row-more");
              if(more && !more.disabled){
                event.preventDefault();
                more.click();
              }
            }}
            className={`library-document ${selected === d.path && d.projectId === projectId ? "selected" : ""}`}
          >
            {onTopics && !compact && d.projectId===projectId && d.status==="ready" && !imageName(d.path) && <input type="checkbox" className="topic-select-document" aria-label={t(`选择 ${d.title}`,`Select ${d.title}`)} checked={topicDocs.includes(d.id)} onChange={e=>setTopicDocs(ids=>e.target.checked?[...ids,d.id]:ids.filter(id=>id!==d.id))}/>}
            <button
              className="library-open"
              data-nav-key={d.id}
              aria-label={compact ? d.title : undefined}
              draggable={d.status==="ready" && !busy}
              onDragStart={event=>{
                event.dataTransfer.setData("application/x-inkstone-document", d.id);
                event.dataTransfer.effectAllowed = "copy";
              }}
              title={d.title}
              aria-current={
                selected === d.path && d.projectId === projectId
                  ? "page"
                  : undefined
              }
              disabled={busy}
              onClick={() => {
                setMenu("");
                rememberEntry(d.id);
                if (d.status !== "ready") {
                  if (!project?.archived) setTrashDetail(d);
                } else onOpen(d);
              }}
            >
              {pinnedIds.has(d.id) ? (
                <Pin size={compact ? 14 : 20} aria-label={msg("已置顶")} />
              ) : imageName(d.path) ? (
                <Photo size={compact ? 14 : 20} />
              ) : boardName(d.path) ? (
                <PanelsTopLeft size={compact ? 14 : 20} />
              ) : mindName(d.path) ? (
                <Network size={compact ? 14 : 20} />
              ) : (
                <FileText size={compact ? 14 : 20} />
              )}
              <span>
                <strong>{compact && !query ? shortTitle(d) : label(d.title)}</strong>
                {(!compact || tab === "recent") && (
                  <small>
                    {view.projects.find((p) => p.id === d.projectId)?.title} ·{" "}
                    {d.opened
                      ? "最近打开 " +
                        new Date(d.opened * 1000).toLocaleDateString(undefined)
                      : msg("本地文档")}
                    {d.source ? msg(" · 已导入副本") : ""}
                  </small>
                )}
              </span>
            </button>
            {d.status !== "ready" ? (
              <>
                <button
                  disabled={busy || project?.archived || d.status === "purging"}
                  className="library-restore"
                  title={msg("恢复")+" · "+d.title}
                  aria-label={msg("恢复")+" " + d.title}
                  onClick={() => void onTrash(d, true).catch(onError)}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  <span>{msg("恢复")}</span>
                </button>
                <button
                  className={d.status==="purging"?"library-purge-pending":"library-row-more"}
                  title={t("回收站操作","Trash actions")}
                  aria-label={t("回收站操作","Trash actions")+" " + d.title}
                  disabled={busy || project?.archived}
                  onClick={() => setTrashDetail(d)}
                >
                  {d.status === "purging" ? (
                    msg("删除未完成")
                  ) : (
                    <MoreHorizontal size={15} />
                  )}
                </button>
              </>
            ) : (
              <button
                className="library-row-more"
                title={t("文档操作","Document actions")}
                aria-label={t("文档操作","Document actions")+" " + d.title}
                aria-expanded={menu === d.id}
                aria-haspopup="menu"
                onKeyDown={(e) => {
                  if (
                    isImeEvent(e.nativeEvent) ||
                    !["ArrowDown", "ArrowUp"].includes(e.key)
                  )
                    return;
                  e.preventDefault();
                  entryKey.current = e.key;
                  menuTrigger.current = e.currentTarget;
                  setMenu(d.id);
                }}
                onClick={(e) => {
                  entryKey.current = "Home";
                  menuTrigger.current = e.currentTarget;
                  setMenu(menu === d.id ? "" : d.id);
                }}
              >
                <MoreHorizontal size={15} />
              </button>
            )}
            {menu === d.id && (
              <div
                className="library-doc-menu"
                ref={popup}
                role="menu"
                onKeyDown={(e) => {
                  if (
                    isImeEvent(e.nativeEvent) ||
                    !["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)
                  )
                    return;
                  e.preventDefault();
                  e.stopPropagation();
                  focusMenuButton(e.currentTarget, e.key);
                }}
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest("button")) return;
                  menuTrigger.current?.focus({ preventScroll: true });
                  setMenu("");
                }}
                aria-label={d.title + "的操作"}
              >
                {onOpenBeside && d.projectId===projectId && d.status==="ready" && /\.(md|markdown|txt|json|mmd)$/i.test(d.path) && !/\.(board|mind)\.md$/i.test(d.path) && (
                  <button role="menuitem" tabIndex={-1} disabled={busy} onClick={()=>onOpenBeside(d)}>
                    <FileText size={14}/>{t("在另一栏打开","Open beside")}
                  </button>
                )}
                {onChunks && d.projectId === projectId && d.status === "ready" && !imageName(d.path) && (
                  <button role="menuitem" tabIndex={-1} disabled={busy} onClick={() => onChunks(d.path)}>
                    <Database size={14} />{t("查看切片", "View chunks")}
                  </button>
                )}
                {onPin && (
                  <button
                    role="menuitem"
                    tabIndex={-1}
                    disabled={busy || !!pinSaving}
                    onClick={() =>
                      void (async () => {
                        setPinSaving(d.id);
                        try {
                          await onPin(d.id, !pinnedIds.has(d.id));
                        } catch (e) {
                          onError(e);
                        } finally {
                          setPinSaving("");
                        }
                      })()
                    }
                  >
                    <Pin size={14} />
                    {pinnedIds.has(d.id) ? msg("取消置顶") : msg("置顶文档")}
                  </button>
                )}
                {d.source && (
                  <button
                    role="menuitem"
                    tabIndex={-1}
                    disabled={busy || project?.archived}
                    onClick={() =>
                      void (async () => {
                        if (!(await onBeforeAction())) return;
                        setRelink(d);
                      })().catch(onError)
                    }
                  >
                    <Link2 size={14} />
                    {msg("重新关联链接")}
                  </button>
                )}
                <button
                  role="menuitem"
                  tabIndex={-1}
                  disabled={busy || project?.archived}
                  onClick={() => {
                    setMenu("");
                    setRename(d);
                    setTitle(d.title);
                  }}
                >
                  {msg("重命名标题")}
                </button>
                <button
                  role="menuitem"
                  tabIndex={-1}
                  disabled={busy || project?.archived}
                  onClick={() => {
                    setMoveDoc(d.id);
                    startAction("move");
                    setValue(organ.locations[d.id] || "");
                  }}
                >
                  <Folder size={14} />
                  {t("移动到文件夹", "Move to folder")}
                </button>
                {d.source && (
                  <button
                    role="menuitem"
                    tabIndex={-1}
                    disabled={busy || project?.archived}
                    onClick={() =>
                      void (async () => {
                        if (!(await onBeforeAction())) return;
                        setReview({ document: d, tab: "source" });
                      })().catch(onError)
                    }
                  >
                    <RefreshCw size={14} />
                    {msg("检查来源更新")}
                  </button>
                )}
                <button
                  role="menuitem"
                  tabIndex={-1}
                  disabled={busy || project?.archived}
                  onClick={() =>
                    void (async () => {
                      if (!(await onBeforeAction())) return;
                      setReview({ document: d, tab: "history" });
                    })().catch(onError)
                  }
                >
                  <History size={14} />
                  {msg("历史版本")}
                </button>
                {(/\.(pdf|docx)$/i.test(d.source) || /\.(pdf|docx)(?: 副本\d+)?\.md$/i.test(d.title)) && (
                  <button role="menuitem" tabIndex={-1} onClick={() => void exportDoc(d, "office-original")}>
                    {t("导出来源原件", "Export retained original")}
                  </button>
                )}
                {imageName(d.path) && (
                  <button
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => void exportDoc(d, "original")}
                  >
                    {t("导出原图", "Export original")}
                  </button>
                )}
                <button
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => void exportDoc(d, "document")}
                >
                  {imageName(d.path)
                    ? t("导出 Markdown 说明", "Export Markdown description")
                    : msg("导出文件")}
                </button>
                <button
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => void exportDoc(d)}
                >
                  {msg("导出含附件包")}
                </button>
                <button
                  role="menuitem"
                  tabIndex={-1}
                  disabled={busy || project?.archived}
                  onClick={() => void onTrash(d, false).catch(onError)}
                >
                  <Trash2 size={12} />
                  {msg("移到回收站")}
                </button>
                {/\.m(?:d|arkdown)$/i.test(d.path) && !imageName(d.path) && !mindName(d.path) && !boardName(d.path) &&
                  <small className="reading-trash-hint">{t("另存的摘录仍会保留，可搜索原文标题查看。", "Saved quotes remain. Search for the source title to find them.")}</small>}
              </div>
            )}
          </div>
        )}
      </Fragment>
    ))}
    {scopedDocs.length>limit && <button type="button" className="library-more"
      onClick={()=>setPages(prev=>({...prev,[key]:{start,limit:limit+step}}))}>
      {t("加载更多", "Load more")} · {limit} / {scopedDocs.length}
    </button>}
    {scopedDocs.length>limit && <button type="button" className="library-more"
      onClick={()=>{
        const id=scopedDocs.at(-1)!.id;
        const lastPage=Math.floor((scopedDocs.length-1)/step)*step;
        setPages(prev=>({...prev,[key]:{start:lastPage,limit:scopedDocs.length}}));
        if(tab==="all" && preferences.pinnedCollapsed && pinnedIds.has(id)) updateView({...preferences,pinnedCollapsed:false});
        requestAnimationFrame(()=>Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-nav-key]")??[]).find(b=>b.dataset.navKey===id)?.focus());
      }}>
      {t("定位末项","Jump to last")}
    </button>}
    </>;
  };
  const space = project?.title ?? msg("我的文档");
  const creation = (
    <NewMenu
      compact={compact}
      openBook={onOpenBook}
      openDirectory={onOpenDirectory}
      disabled={busy || working || !!project?.archived}
      space={space}
      folder={destination}
      start={(kind) => {
        if (kind === "folder" || kind === "generate") startAction(kind);
        else onNew(destination, { kind, folders: organ.folders });
      }}
      importDoc={() => onImport(undefined, destination)}
      openImages={() => void pickImages()}
      compose={onCompose && projectId ? () => onCompose(projectId, selectedNotes) : undefined}
      topics={compact && onTopics ? () => onTopics() : undefined}
    />
  );
  const filesByFolder = useMemo(() => {
    const groups = new Map<string, LibraryDocument[]>();
    if (treeVisible) for(const doc of docs) {
      const folder = organ.locations[doc.id] ?? "";
      const items = groups.get(folder);
      if (items) items.push(doc);
      else groups.set(folder, [doc]);
    }
    return groups;
  }, [docs, organ.locations, treeVisible]);
  const contents = <>
        {directories.map((path) => (
          <div className="library-document directory-row" key={path}>
            <button
              className="library-open"
              data-library-drop-folder={path}
              data-nav-key={"folder:" + path}
              onClick={() => {
                rememberEntry("folder:" + path);
                navigate(path);
              }}
            >
              <Folder size={20} />
              <strong>{folderName(path)}</strong>
            </button>
          </div>
        ))}
        {treeVisible ? (
          <FolderTree
            folders={organ.folders}
            selected={folder}
            onSelect={navigate}
            key={projectId}
            addNote={busy || working || project?.archived ? undefined : path=>
              onNew(path, {kind:"note",folders:organ.folders})}
            renderFiles={(path) => renderRows(filesByFolder.get(path) ?? [], path)}
          />
        ) : docs.length ? (
          renderRows(docs)
        ) : directories.length ? null : (
          <div className="library-empty">
            <FileText size={25} />
            <p>
              {filtered
                ? msg("没有匹配的文档")
                : tab === "trash"
                  ? msg("回收站为空")
                  : tab === "recent"
                    ? msg("还没有最近打开的文档")
                    : tab === "pinned"
                      ? msg("还没有置顶文档")
                      : folder
                        ? t("此目录为空", "This folder is empty")
                        : msg("空间里还没有文档")}
            </p>
            {filtered ? (
              <button
                onClick={() => {
                  setQuery("");
                  setTypeFilter("all");
                }}
              >
                {msg("清除筛选")}
              </button>
            ) : (
              !compact && tab === "all" &&
              !showingFirstUse && (
                <button
                  disabled={busy}
                  onClick={() => onImport(undefined, destination)}
                >
                  {msg("导入本地文件")}
                </button>
              )
            )}
          </div>
        )}
  </>;
  return (
    <section
      ref={pageRef}
      data-library-drop-folder={compact ? undefined : folder}
      onPaste={(e) => {
        if (
          compact ||
          busy ||
          working ||
          project?.archived ||
          action ||
          (e.target as HTMLElement).closest(
            "input, textarea, [contenteditable=true]",
          )
        )
          return;
        const text = e.clipboardData.getData("text/plain");
        if (!text.trim()) return;
        e.preventDefault();
        onNew(destination, { kind: "paste", folders: organ.folders, text });
      }}
      className={`library-browser ${compact ? "compact" : ""}`}
      aria-label={compact ? msg("文档库侧栏") : msg("我的文档")}
      onKeyDown={(e) => {
        if (isImeEvent(e.nativeEvent)) return;
        if (menu && (e.key === "Escape" || e.key === "Tab")) {
          if (e.key === "Escape") e.preventDefault();
          e.stopPropagation();
          menuTrigger.current?.focus({ preventScroll: true });
          setMenu("");
        } else if (e.key === "Escape" && rename) {
          e.stopPropagation();
          setRename(null);
          menuTrigger.current?.focus();
        }
      }}
    >
      {previewFiles.length > 0 && (
        <DirectImagePreview
          files={previewFiles}
          projectId={projectId}
          projectTitle={project?.title ?? projectId}
          onClose={() => setPreviewFiles([])}
          folder={destination}
          locations={organ.locations}
          onOpen={(doc) => {
            setPreviewFiles([]);
            onOpen(doc);
          }}
          onImport={async () => {
            window.dispatchEvent(new Event("inkstone-folders"));
            await onRefresh();
          }}
        />
      )}
      {sheet && project && sheet.id === project.id && !project.archived && (
        <SpaceSheet kind={sheet.kind} project={project} documents={view.documents} initial={selectedNotes}
          onOpen={onOpen} onGraphSource={onGraphSource} onClose={() => setSheet(undefined)} />
      )}
      {action === "generate" && (
        <ImageGeneration projects={view.projects} projectId={projectId} initialFolder={destination}
          onRefresh={onRefresh} onOpen={onOpen} onClose={() => setAction("")} />
      )}
      {action === "folder" && (
        <CreateEntry
          kind="folder"
          space={space}
          folder={destination}
          folders={organ.folders}
          busy={busy || working}
          error={actionError}
          close={() => setAction("")}
          submit={(entry) => void applyAction(entry)}
        />
      )}
      {action && action !== "generate" && action !== "folder" && (
        <ModalDialog
          label={t("空间操作", "Space action")}
          busy={working}
          onClose={() => setAction("")}
        >
          <form
            className="space-form"
            {...imeBoundary}
            onSubmit={(e) => {
              e.preventDefault();
              void applyAction();
            }}
          >
            <h2>
              {action === "renameFolder"
                ? t("重命名文件夹", "Rename folder")
                : action === "moveFolder"
                  ? t("移动文件夹", "Move folder")
                  : action === "deleteFolder"
                    ? t("删除空文件夹", "Delete empty folder")
                    : t("移动到文件夹", "Move to folder")}
            </h2>
            {action === "deleteFolder" ? (
              <p>
                {t("删除文件夹", "Delete folder")}「{folder}」？
              </p>
            ) : action === "move" || action === "moveFolder" ? (
              <select
                aria-label="Destination"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              >
                <option value="">{t("空间根目录", "Space root")}</option>
                {organ.folders
                  .filter(
                    (f) =>
                      action !== "moveFolder" ||
                      (f !== folder && !f.startsWith(folder + "/")),
                  )
                  .map((f) => (
                    <option key={f}>{f}</option>
                  ))}
              </select>
            ) : (
              <input
                aria-label="Name"
                autoFocus
                placeholder={t("名称", "Name")}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
            <div>
              <button
                type="button"
                disabled={working}
                onClick={() => setAction("")}
              >
                {msg("取消")}
              </button>
              <button
                disabled={
                  working ||
                  busy ||
                  (!["move", "moveFolder", "deleteFolder"].includes(action) &&
                    !value.trim())
                }
              >
                {working ? t("处理中…", "Working…") : msg("确定")}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
      {!compact && (
        <FolderPath
          space={project?.title ?? msg("我的文档")}
          path={folder}
          onFolder={navigate}
          onSpaces={() => onSpaces?.()}
        />
      )}
      {inTrash && <header className="library-heading"><h1>{msg("回收站")}</h1>
        <button type="button" disabled={busy} onClick={()=>navigate("")}>{t("返回空间","Back to space")}</button>
      </header>}
      {!compact && !inTrash && (
        <header className="library-heading">
          <div>
            <h1>{folderName(folder) || project?.title || msg("我的文档")}</h1>
            <p>
              {folder
                ? documentCount(
                    view.documents.filter(
                      (d) =>
                        d.projectId === projectId &&
                        d.status === "ready" &&
                        organ.locations[d.id] === folder,
                    ).length,
                  )
                : documentCount(readyDocuments.length)}
              {" · "}
              {
                readyDocuments.filter(
                  (doc) =>
                    pinnedIds.has(doc.id) &&
                    (!folder || organ.locations[doc.id] === folder),
                ).length
              }{" "}
              {msg("篇置顶")}
            </p>
          </div>
          <div className="library-heading-actions">
            {!sidebarVisible && creation}
            {onManage && !folder && (
              <button type="button" className="attr-entry" disabled={busy} onClick={onManage}>
                <Settings2 size={15}/>{t("管理此空间","Manage this space")}
              </button>
            )}
            {onManage && folder && !sidebarVisible && (
              <button type="button" className="space-picker-settings" disabled={busy}
                title={t("空间管理", "Manage space")} aria-label={t("空间管理", "Manage space")} onClick={onManage}>
                <Settings2 size={16} />
              </button>
            )}
            <LibraryMenu
              className="library-more-tools"
              label={folder ? t("文件夹操作", "Folder actions") : msg("空间工具")}
              trigger={<MoreHorizontal size={17} />}
              disabled={busy}
            >
              {folder && (
                <>
                  <button type="button" role="menuitem" tabIndex={-1}
                    disabled={busy}
                    onClick={() => startAction("renameFolder")}
                  >
                    <Pencil size={15} />
                    {t("重命名文件夹", "Rename folder")}
                  </button>
                  <button type="button" role="menuitem" tabIndex={-1} disabled={busy} onClick={() => startAction("moveFolder")}>
                    <Folder size={15} />
                    {t("移动文件夹", "Move folder")}
                  </button>
                  <button type="button" role="menuitem" tabIndex={-1}
                    disabled={
                      busy ||
                      childFolders(organ.folders, folder).length > 0 ||
                      Object.values(organ.locations).includes(folder)
                    }
                    onClick={() => startAction("deleteFolder")}
                  >
                    <Trash2 size={15} />
                    {t("删除空文件夹", "Delete empty folder")}
                  </button>
                </>
              )}
              {!folder && (
                <>
                  {onSearch && readyDocuments.length > 0 && (
                    <button type="button" role="menuitem" tabIndex={-1} disabled={busy} onClick={onSearch}>
                      <Search size={15} /> {msg("搜索这些资料")}
                    </button>
                  )}
                  <button type="button" role="menuitem" tabIndex={-1} disabled={busy || !onIndex} onClick={onIndex}>
                    <Database size={15} /> {msg("查看逐文档索引")}
                  </button>
                  <button type="button" role="menuitem" tabIndex={-1} disabled={busy} onClick={() => void exportDoc()}>
                    <Download size={15} /> {msg("导出空间")}
                  </button>
                  <button type="button" role="menuitem" tabIndex={-1} disabled={busy || !onBackup} onClick={onBackup}>
                    <Archive size={15} /> {msg("我的数据与备份")}
                  </button>
                </>
              )}
            </LibraryMenu>
          </div>
        </header>
      )}
      {!compact && !inTrash && !folder && firstUseGuide}
      {resume.length > 0 && (
        <div className="space-resume">
          <strong>{t("继续阅读", "Resume")}</strong>
          {resume.map(d => (
            <button disabled={busy} key={d.id}
              aria-label={t("继续阅读 ", "Resume ") + d.title} onClick={() => onOpen(d)}>
              <FileText size={14} /><span>{d.title}</span>
            </button>
          ))}
        </div>
      )}
      <div className="library-controls">
        {compact && <div className="dc-heading">
          <strong>{t("文档","Documents")}</strong>
          <button type="button" ref={findButton} title={msg("查找文档")} aria-label={msg("查找文档")}
            aria-expanded={searching} onClick={()=>{setSearching(!searching);setQuery("")}}>
            <Search size={16}/>
          </button>
          {creation}
        </div>}
        {naming && (
          <SpaceNameDialog
            projects={view.projects}
            returnFocus={spaceSelector.current ?? undefined}
            onClose={() => setNaming(false)}
            onBeforeAction={onBeforeAction}
            onMutationBusy={onMutationBusy}
            onRefresh={onRefresh}
            onSaved={(id) => {
              setNaming(false);
              onProject(id, true);
            }}
          />
        )}
        <span aria-live="polite" style={{position:"absolute",width:1,height:1,overflow:"hidden",clipPath:"inset(50%)"}}>{t("当前空间 ","Current space ")}{project?.title}</span>
        {project?.archived && <small>{t("已归档 · 只读","Archived · read only")}{onSpaces && <button type="button" onClick={onSpaces}>{t("前往我的空间恢复","Restore in My spaces")}</button>}</small>}
          {(!compact || searching) && <div className="library-title-search">
            <Search size={15} aria-hidden />
            <input
              className="library-search"
              autoFocus={compact}
              onKeyDown={e=>{
                if(compact && !isImeEvent(e.nativeEvent) && e.key==="Escape"){
                  e.stopPropagation(); setSearching(false); setQuery(""); findButton.current?.focus();
                }
              }}
              aria-label={compact?msg("查找文档"):t("筛选当前列表","Filter current list")}
              placeholder={compact?t("查找此空间的文档…","Find in this space…"):t("按标题筛选当前列表…","Filter this list by title…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && <button type="button" aria-label={msg("清除筛选")}
              onClick={(e) => {
                e.currentTarget.parentElement?.querySelector("input")?.focus();
                setQuery("");
              }}>
              <X size={14} />
            </button>}
          </div>}
        {compact && <QuickViews active={collection} open={browse} busy={busy}/>}
        {compact && <div className="dc-pickers">
          <SpacePicker
            project={project}
            projects={view.projects}
            busy={busy}
            anchor={spaceSelector}
            choose={(id) => {
              setTab("all");
              onProject(id);
            }}
            name={() => setNaming(true)}
            spaces={onSpaces}
          />
          <button type="button" disabled={busy} title={msg("新建空间")} aria-label={msg("新建空间")} onClick={() => setNaming(true)}><Plus size={15}/></button>
          {onSpaces && <button type="button" disabled={busy} title={t("管理所有空间","Manage spaces")} aria-label={t("管理所有空间","Manage spaces")} onClick={onSpaces}><MoreHorizontal size={16}/></button>}
        </div>}
        {!compact && !inTrash && onTopics && projectId && <TopicSpaceTabs projectId={projectId} count={topicDocs.length}
          open={create=>onTopics(create?topicDocs:undefined)} />}
        {!compact && !inTrash && <div className="library-tabs">
          {[
              ["all",msg("全部资料")],
              ["recent",msg("最近")],
              ["pinned",msg("置顶")],
              ["trash",msg("回收站")],
          ].map(([id,label]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              aria-pressed={tab === id}
              onClick={() => {
                anchor.current = null;
                setTab(id as LibraryTab);
              }}
            >
              {label}
            </button>
          ))}
        </div>}
        {!compact && <div className="library-list-meta">
          <span>
            {documentCount(docs.length, tab === "trash")}
            {filtered && <> · {msg("匹配")}</>}
            {!compact && typeFilter!=="all" && <button type="button" onClick={()=>setTypeFilter("all")}>{t("清除类型","Clear type")}</button>}
          </span>
          {!compact && <label className="library-format-filter">
            {t("筛选", "Filter")}
            <select aria-label={msg("文档类型筛选")} value={typeFilter}
              onChange={e => { anchor.current=null; setTypeFilter(e.target.value); }}>
            {[
              ["all", msg("全部类型")],
              ["md", "Markdown"],
              ["image", t("图片", "Images")],
              ["mindmap", t("脑图", "Mind maps")],
              ["board", t("白板", "Whiteboards")],
              ["txt", msg("纯文本")],
              ["json", "JSON"],
              ["mmd", "Mermaid"],
            ].map(([id,label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>}
          {tab !== "recent" && tab !== "trash" && (
            <label>
              {msg("排序")}
              <select
                aria-label={msg("文档排序")}
                value={sortBy}
                onChange={(e) =>
                  updateView({
                    ...preferences,
                    sort: e.target.value as DocumentSort,
                  })
                }
              >
                <option value="nameAsc">{msg("名称 A–Z")}</option>
                <option value="nameDesc">{msg("名称 Z–A")}</option>
                <option value="updatedDesc">{msg("修改时间")}</option>
              </select>
            </label>
          )}
        </div>}
      </div>
      {!compact && project && !project.archived && selectedNotes.length > 0 && (
        <div
          className="library-heading-actions library-batch-actions"
          role="group"
          aria-label={t("处理已选笔记", "Selected note actions")}
        >
          {onCompose && project.id === projectId && (
            <button className="attr-entry" disabled={busy} type="button" onClick={() => onCompose(projectId, selectedNotes)}>
              <FileText size={15} /> {t("选资料写笔记","Write from sources")} · {selectedNotes.length}
            </button>
          )}
          {onKnowledge && project.id===projectId && selectedNotes.length>0 && (
            <button className="attr-entry" disabled={busy} type="button" onClick={()=>onKnowledge(selectedNotes)}>
              <Network size={15}/>{t("整理知识库","Organize knowledge")} · {selectedNotes.length}
            </button>)}
          {onOrganize && project.id === projectId && (
            <button className="attr-entry" disabled={busy} type="button" onClick={() => onOrganize(selectedNotes)}>
              <Sparkles size={15} />
              {t("帮我整理", "Organize notes")} · {selectedNotes.length}
            </button>
          )}
          <button
            type="button"
            className="attr-entry"
            disabled={busy}
            onClick={() => setSheet({ id: project.id, kind: "properties" })}
          >
            <TableProperties size={15} />
            {t("提取属性", "Extract properties")} · {selectedNotes.length}
          </button>
          <button
            type="button"
            className="attr-entry"
            disabled={busy}
            onClick={() => setSheet({ id: project.id, kind: "graph" })}
          >
            <Network size={15} />
            {t("提取到图谱", "Extract to graph")} · {selectedNotes.length}
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t("清除全部选择", "Clear all selections")}
            title={t("清除全部选择", "Clear all selections")}
            onClick={(event) => {
              const first = event.currentTarget
                .closest(".library-browser")
                ?.querySelector<HTMLInputElement>(".topic-select-document:checked");
              setTopicDocs([]);
              first?.focus({ preventScroll: true });
            }}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {bundle && bundle.projectId===projectId && <BundleDialog {...bundle} onClose={()=>setBundle(null)}/>}
      {viewWarning && (
        <p role="status" className="library-view-warning">
          {viewWarning}
        </p>
      )}
      {!compact && !inTrash && pendingImports.length > 0 && (
        <div className="import-recovery">
          <strong>{msg("有可重试的导入记录")}</strong>
          {pendingImports.slice(0, 3).map((t) => (
            <div key={t.id}>
              <span>
                {view.projects.find((p) => p.id === t.projectId)?.title} ·{" "}
                {t.status === "cancelled"
                  ? msg("已停止")
                  : t.status === "partial"
                    ? msg("有失败项")
                    : msg("上次中断")}
              </span>
              <button disabled={busy} onClick={() => onImport(t)}>
                {msg("重试未完成项")}
              </button>
              <button
                disabled={busy}
                aria-label={msg("归档导入记录")}
                onClick={() =>
                  void (async () => {
                    if (onArchiveImport) await onArchiveImport(t);
                    else await invoke("library_archive_import", { id: t.id });
                    await onRefresh();
                  })().catch(onError)
                }
              >
                {msg("归档")}
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        className="library-documents"
        ref={listRef}
        onScroll={rememberAnchor}
      >
        {compact ? (
          <SpaceDirectory active={projectId} view={view} busy={busy} open={onOpen}
            enter={id => {
              setQuery(""); setSearching(false); setTab("all");
              if (id === projectId) navigate(""); else onProject(id);
            }}
            sort={sortBy} changeSort={sort => updateView({...preferences,sort})}
            onManage={onManage} onTab={onSettingsTab}
            reveal={id=>void callNative("library_reveal",{projectId:id}).catch(onError)}
            searching={searching} search={onSearch}

            onTopics={onTopics ? () => onTopics() : undefined}
            onSheet={kind => setSheet({id:projectId, kind})}
            color={organ.profile?.color} highlight={!selected && !collection && !folder}>
            {contents}
          </SpaceDirectory>
        ) : contents}
      </div>
      {compact && <div className="dc-footer">
        <button type="button" title={(project?.title ?? "")+" · "+msg("回收站")}
          aria-pressed={collection==="trash"} disabled={busy} onClick={()=>browse("trash")}>
          <Trash2 size={15}/>{msg("回收站")}
        </button>
        <LibraryMenu label={msg("空间与文件")} trigger={<MoreHorizontal size={16}/>} disabled={busy}>
          <button role="menuitem" tabIndex={-1} onClick={()=>navigate("")}><Folder size={15}/>{msg("文档空间首页")}</button>
          {onBackup&&<button role="menuitem" tabIndex={-1} onClick={onBackup}><Archive size={15}/>{msg("我的数据与备份")}</button>}
          {onRecovery&&<button role="menuitem" tabIndex={-1} onClick={onRecovery}><RotateCcw size={15}/>{msg("恢复与诊断")}</button>}
        </LibraryMenu>
      </div>}
      {trashDetail && (
        <TrashDialog
          key={trashDetail.id}
          document={trashDetail}
          spaceTitle={view.projects.find(p=>p.id===trashDetail.projectId)?.title}
          onClose={() => setTrashDetail(null)}
          onRestore={() => onTrash(trashDetail, true)}
          onRefresh={onRefresh}
          onBeforeAction={onBeforeAction}
          onBusy={onMutationBusy ?? (() => {})}
        />
      )}
      {relink && (
        <RelinkDialog
          key={relink.id}
          document={relink}
          onClose={() => setRelink(null)}
          onBusy={onMutationBusy ?? (() => {})}
          onChanged={async (d) => {
            await onRefresh();
            await onDocumentChanged?.(d);
          }}
        />
      )}
      {review && (
        <SourceReviewDialog
          document={review.document}
          spaceName={
            view.projects.find((p) => p.id === review.document.projectId)?.title
          }
          initialTab={review.tab}
          onClose={() => setReview(null)}
          onBusy={onMutationBusy ?? (() => {})}
          onChanged={async (doc) => {
            await onRefresh();
            await onDocumentChanged?.(doc);
          }}
        />
      )}
      {rename && (
        <form
          className="library-rename"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              if (!(await onBeforeAction())) return;
              await invoke("library_rename", { id: rename.id, title });
              await onRefresh();
              setRename(null);
            } catch (e) {
              onError(e);
            }
          }}
        >
          <label>
            {msg("文档标题")}
            <input
              autoFocus
              aria-label={msg("新文档标题")}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <p style={{overflowWrap:"anywhere"}} aria-live="polite">
            {t("新显示名 ","New display name ")}{renamePreview}
            {!renamePreview.toLowerCase().endsWith(renameExt.toLowerCase()) ? t(" · 请保留原格式"," · Keep the original extension") : ""}
          </p>
          <small>{t("仅更新资料库标题。正文标题、原文件和内部路径保持不变。","Only the library title changes. The heading, original file and internal path stay unchanged.")}</small>
          <div/>
          <button type="button" onClick={cancelRename}>
            {msg("取消")}
          </button>
          <button type="submit" disabled={!title.trim()||!renamePreview.toLowerCase().endsWith(renameExt.toLowerCase())}>{msg("保存标题")}</button>
        </form>
      )}
    </section>
  );
}
