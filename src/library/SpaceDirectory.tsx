import {
  BookOpen,
  FolderOpen,
  Database,
  Search,
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  Files,
  Folder,
  Layers3,
  MoreHorizontal,
  Network,
  Pin,
  Settings,
  Star,
  TableProperties,
  UserRound,
  Check,
  ArrowDownAZ,
  ArrowUpAZ,
  CalendarDays,
  ClipboardCheck,
  Bell,
  Sparkles,
  BookOpenCheck,
  FolderSync,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { LibraryView, LibraryProject, LibraryDocument } from "../library";
import type { SpaceTab } from "../space/SpaceManager";
import type { DocumentSort } from "./selectors";
import type { Sheet } from "../space/SpaceSheet";
import type { Collection } from "./FileCollection";
import { LibraryMenu } from "./LibraryMenus";
import { layout, type Layout } from "./Organization";
import { translate as t, msg } from "../i18n";
import { isImeEvent } from "../platform/ime";
import { boardName, imageName, mindName, label } from "./mediaTypes";

export const colors = [
  "#428569",
  "#587db4",
  "#8874ab",
  "#b2647b",
  "#ad7642",
  "#737f91",
];
export function colorIndex(id: string) {
  if (id === "inbox") return 0;
  return 1 + [...id].reduce((v, k) => (v * 31 + k.charCodeAt(0)) % 5, 0);
}
export function SpaceBadge({ id, color }: { id: string; color?: number }) {
  const Icon =
    id === "inbox"
      ? UserRound
      : colorIndex(id) % 2
        ? BriefcaseBusiness
        : Layers3;
  return (
    <span
      className="dc-badge"
      style={{ background: colors[color ?? colorIndex(id)] }}
    >
      <Icon size={14} />
    </span>
  );
}
export function shortTitle(d: LibraryDocument) {
  if (imageName(d.path)) return label(d.title);
  if (mindName(d.path) || boardName(d.path))
    return d.title.replace(/\.(board|mindmap|mind)\.md$/i, "");
  return d.title.replace(/\.(?:md|markdown)$/i, "") || d.title;
}
export function QuickViews({
  active,
  open,
  busy,
}: {
  active?: Collection;
  open: (v: Collection) => void;
  busy: boolean;
}) {
  return (
    <div className="dc-links">
      {(
        [
          ["recent", Clock3, t("最近打开", "Recently opened")],
          ["pinned", Star, t("收藏", "Favorites")],
          ["files", Files, t("全部文件", "All files")],
        ] as const
      ).map(([key, Icon, title]) => (
        <button
          key={key}
          type="button"
          aria-pressed={active === key}
          disabled={busy}
          onClick={() => open(key)}
        >
          <Icon size={16} />
          {title}
        </button>
      ))}
    </div>
  );
}

function Preview({
  id,
  documents,
  busy,
  open,
}: {
  id: string;
  documents: LibraryDocument[];
  busy: boolean;
  open: (d: LibraryDocument) => void;
}) {
  const [limit, more] = useState(32);
  const [folders, setFolders] = useState<Layout>();
  const [failed, fail] = useState(false);
  const [version, retry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fail(false);
    void layout(id)
      .then((data) => {
        if (!cancelled) setFolders(data);
      })
      .catch(() => {
        if (!cancelled) fail(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, version]);
  const rows = useMemo(() => {
    const rows = documents.filter(
      (d) => d.projectId === id && d.status === "ready",
    );
    const names = new Intl.Collator(undefined, { numeric: true });
    return rows.sort(
      (a, b) =>
        names.compare(
          folders?.locations[a.id] ?? "",
          folders?.locations[b.id] ?? "",
        ) || names.compare(a.title, b.title),
    );
  }, [documents, id, folders]);
  if (failed)
    return (
      <button type="button" onClick={() => retry((n) => n + 1)}>
        {t("重试", "Retry")}
      </button>
    );
  if (folders?.archived) return null;
  if (!folders) return <small>{t("正在读取…", "Loading…")}</small>;
  if (!rows.length) return <small>{t("还没有文件", "No files yet")}</small>;
  return (
    <>
      {rows.slice(0, limit).map((d, i) => {
        const dir = folders.locations[d.id] ?? "";
        return (
          <div key={d.id}>
            {!!dir &&
              (i === 0 || dir !== folders.locations[rows[i - 1].id]) && (
                <div className="dc-preview-path" title={dir}>
                  <Folder size={13} />
                  <span>{dir}</span>
                </div>
              )}
            <button
              type="button"
              data-dc-preview={id}
              title={[dir, d.title].filter(Boolean).join(" / ")}
              disabled={busy}
              onClick={() => open(d)}
            >
              <FileText size={15} />
              <span>{shortTitle(d)}</span>
            </button>
          </div>
        );
      })}
      {rows.length > limit && (
        <button type="button" onClick={() => more((n) => n + 32)}>
          {t("加载更多", "Load more")}
        </button>
      )}
    </>
  );
}

interface Props {
  view: LibraryView;
  active: string;
  busy: boolean;
  children: ReactNode;
  open: (d: LibraryDocument) => void;
  enter: (id: string) => void;
  sort: DocumentSort;
  changeSort: (s: DocumentSort) => void;
  onManage?: () => void;
  onTab?: (s: SpaceTab) => void;
  reveal?: (id: string) => void;
  searching: boolean;
  search?: () => void;
  onTopics?: () => void;
  onSheet: (k: Sheet) => void;
  color?: number;
  highlight: boolean;
}
export function SpaceDirectory({
  view,
  active,
  busy,
  children,
  open,
  enter,
  sort,
  changeSort,
  onManage,
  onTab,
  reveal,
  searching,
  search,
  onTopics,
  onSheet,
  color,
  highlight,
}: Props) {
  const [folded, fold] = useState(false);
  const [peeking, peek] = useState("");
  useEffect(() => {
    fold(false);
    peek("");
  }, [active]);
  useEffect(() => {
    if (searching) fold(false);
  }, [searching]);
  const projects = useMemo(
    () =>
      view.projects
        .filter((p) => !p.archived || p.id === active)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)),
    [view.projects, active],
  );
  const actions = [
    ["work", ClipboardCheck, t("工作台", "Workbench")],
    ["digest", Bell, t("变化摘要", "Changes")],
    ["organize", Sparkles, t("知识整理", "Organize")],
    ["decisions", BookOpenCheck, t("决定与比较", "Decisions")],
    ["transfer", FolderSync, t("备份与迁移", "Backup & transfer")],
  ] as const;
  const order = [
    ["nameAsc", ArrowDownAZ, msg("名称 A–Z")],
    ["nameDesc", ArrowUpAZ, msg("名称 Z–A")],
    ["updatedDesc", CalendarDays, msg("修改时间")],
  ] as const;
  function row(p: LibraryProject) {
    const current = active === p.id,
      expanded = current ? !folded : peeking === p.id;
    return (
      <div key={p.id} className="dc-branch">
        <div className={"dc-space" + (current ? " is-current" : "")}>
          <button
            type="button"
            className="dc-caret"
            aria-expanded={expanded}
            aria-label={
              (expanded ? t("收起 ", "Collapse ") : t("展开 ", "Expand ")) +
              p.title
            }
            onClick={() =>
              current ? fold(!folded) : peek(expanded ? "" : p.id)
            }
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          <button
            type="button"
            className="dc-space-name"
            data-library-drop-folder={current ? "" : undefined}
            disabled={busy}
            title={p.title}
            aria-current={current && highlight ? "page" : undefined}
            onClick={() => {
              fold(false);
              enter(p.id);
            }}
          >
            <SpaceBadge
              id={p.id}
              color={current ? (color ?? p.color) : p.color}
            />
            <span>{p.title}</span>
            {p.pinned && <Pin aria-label={msg("已置顶")} size={12} />}
          </button>
          {current && onManage && (
            <button
              type="button"
              disabled={busy}
              aria-label={t("空间设置", "Space settings")}
              title={t("空间设置", "Space settings")}
              onClick={onManage}
            >
              <Settings size={15} />
            </button>
          )}
          {!current && (
            <LibraryMenu
              className="dc-inactive-tools"
              label={p.title + t("的空间工具", " tools")}
              disabled={busy}
              trigger={<MoreHorizontal size={16} />}
            >
              <div className="lib-fly-title">{p.title}</div>
              <button role="menuitem" tabIndex={-1} onClick={() => enter(p.id)}>
                <Layers3 size={15} />
                {t("打开此空间", "Open this space")}
              </button>
              <button
                role="menuitem"
                tabIndex={-1}
                onClick={() => peek(expanded ? "" : p.id)}
              >
                <Files size={15} />
                {expanded
                  ? t("收起目录", "Collapse")
                  : t("预览目录", "Preview files")}
              </button>
              {reveal && (
                <button
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => reveal(p.id)}
                >
                  <FolderOpen size={15} />
                  {t("在 Finder 中显示", "Show in Finder")}
                </button>
              )}
            </LibraryMenu>
          )}
          {current && (
            <LibraryMenu
              label={p.title + t("的空间工具", " tools")}
              disabled={busy}
              trigger={<MoreHorizontal size={16} />}
            >
              <div className="lib-fly-title">{p.title}</div>
              {search && (
                <button role="menuitem" tabIndex={-1} onClick={search}>
                  <Search size={15} />
                  {msg("搜索空间资料")}
                </button>
              )}
              {onTab && (
                <button
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => onTab("chunks")}
                >
                  <Database size={15} />
                  {t("资料与索引", "Files & index")}
                </button>
              )}
              {reveal && (
                <button
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => reveal(p.id)}
                >
                  <FolderOpen size={15} />
                  {t("在 Finder 中显示", "Show in Finder")}
                </button>
              )}
              <hr />
              {onTopics && (
                <button role="menuitem" tabIndex={-1} onClick={onTopics}>
                  <BookOpen size={15} />
                  {t("专题", "Topics")}
                </button>
              )}
              {!p.archived && (
                <>
                  <button
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => onSheet("graph")}
                  >
                    <Network size={15} />
                    {t("知识图谱", "Knowledge graph")}
                  </button>
                  <button
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => onSheet("properties")}
                  >
                    <TableProperties size={15} />
                    {t("属性表", "Properties")}
                  </button>
                  {onTab &&
                    actions.map(([key, Icon, title]) => (
                      <button
                        key={key}
                        role="menuitem"
                        tabIndex={-1}
                        onClick={() => onTab(key)}
                      >
                        <Icon size={15} />
                        {title}
                      </button>
                    ))}
                </>
              )}
              <hr />
              <div className="lib-fly-title">{t("目录排序", "Sort files")}</div>
              {order.map(([key, Icon, title]) => (
                <button
                  key={key}
                  role="menuitemradio"
                  aria-checked={sort === key}
                  tabIndex={-1}
                  onClick={() => changeSort(key)}
                >
                  <Icon size={15} />
                  {title}
                  {key === sort && <Check size={14} />}
                </button>
              ))}
            </LibraryMenu>
          )}
        </div>
        {current ? (
          <div hidden={!expanded} className="dc-children">
            {children}
          </div>
        ) : (
          expanded && (
            <div className="dc-children dc-preview">
              <Preview
                id={p.id}
                documents={view.documents}
                open={open}
                busy={busy}
              />
            </div>
          )
        )}
      </div>
    );
  }
  return (
    <div
      className="dc-directory"
      onKeyDown={(event) => {
        if (
          isImeEvent(event.nativeEvent) ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        const current = event.target as HTMLElement;
        const container = event.currentTarget;
        if (!container.contains(current) || current.closest('[role="menu"]'))
          return;
        const caret = current
          .closest(".dc-space,.folder-row")
          ?.querySelector<HTMLButtonElement>("button[aria-expanded]");
        if (caret && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault();
          if (
            caret.getAttribute("aria-expanded") !==
            String(event.key === "ArrowRight")
          )
            caret.click();
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
          return;
        const all = Array.from(
          container.querySelectorAll<HTMLButtonElement>(
            ".dc-space-name,.folder-row button:nth-child(2),button.library-open,[data-dc-preview],.library-more",
          ),
        ).filter((b) => !b.disabled && !b.closest("[hidden]"));
        const i = all.indexOf(current as HTMLButtonElement);
        if (i < 0) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? all.length - 1
              : i + (event.key === "ArrowDown" ? 1 : -1);
        all[next]?.focus();
      }}
    >
      {projects.map(row)}
    </div>
  );
}
