import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronsUpDown,
  FolderPlus,
  FolderOpen,
  Image as Photo,
  Layers,
  Plus,
  Settings2,
  Sparkles,
  Upload,
} from "lucide-react";
import type { LibraryProject } from "../library";
import { msg, translate as t } from "../i18n";
import { dismissOnOutside, focusMenuButton } from "../platform/menu";
import { isImeEvent } from "../platform/ime";
import { icons, type NewDocumentRequest } from "./CreateEntry";

export function LibraryMenu({
  trigger,
  label,
  title = label,
  className,
  buttonRef,
  disabled = false,
  children,
}: {
  trigger: ReactNode;
  label: string;
  title?: string;
  className?: string;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [key, setKey] = useState("");
  const ref = useRef<HTMLButtonElement>(null);
  const anchor = buttonRef ?? ref;
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const opener = anchor.current,
      panel = menu.current;
    if (!key || !opener || !panel) return;
    const close = () => setKey("");
    if (disabled) {
      close();
      return;
    }
    const rect = opener.getBoundingClientRect();
    const margin = 8,
      gap = 6;
    const above = rect.top - margin - gap,
      below = window.innerHeight - rect.bottom - margin - gap;
    const flip = below < panel.offsetHeight && above > below;
    panel.style.left =
      Math.max(
        margin,
        Math.min(rect.left, window.innerWidth - panel.offsetWidth - margin),
      ) + "px";
    panel.style.maxHeight = Math.max(0, flip ? above : below) + "px";
    if (flip) panel.style.bottom = window.innerHeight - rect.top + gap + "px";
    else panel.style.top = rect.bottom + gap + "px";
    const checked = panel.querySelector<HTMLButtonElement>(
      "[aria-checked=true]",
    );
    if (checked && key === "Home" && className==="space-picker-trigger") checked.focus({ preventScroll: true });
    else focusMenuButton(panel, key);
    if (panel.contains(document.activeElement))
      document.activeElement?.scrollIntoView?.({ block: "nearest" });
    const unwatch = dismissOnOutside(
      (event) =>
        event.composedPath().includes(panel) ||
        event.composedPath().includes(opener),
      close,
    );
    const scroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(opener))
        close();
    };
    window.addEventListener("resize", close);
    document.addEventListener("scroll", scroll, true);
    return () => {
      unwatch();
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", scroll, true);
    };
  }, [key, disabled, anchor]);
  const restore = () => {
    setKey("");
    anchor.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <button
        type="button"
        ref={anchor}
        className={className}
        disabled={disabled}
        title={title}
        aria-description={label !== title ? title : undefined}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!key}
        aria-controls={key ? id : undefined}
        onClick={() => setKey(key ? "" : "Home")}
        onKeyDown={(e) => {
          if (
            isImeEvent(e.nativeEvent) ||
            !["ArrowUp", "ArrowDown"].includes(e.key)
          )
            return;
          e.preventDefault();
          setKey(e.key);
        }}
      >
        {trigger}
      </button>
      {key &&
        createPortal(
          <div
            className="lib-floating-menu"
            id={id}
            ref={menu}
            role="menu"
            aria-label={label}
            onClick={(e) => {
              if ((e.target as Element).closest("button:not(:disabled)"))
                restore();
            }}
            onKeyDown={(e) => {
              if (isImeEvent(e.nativeEvent)) return;
              if (e.key === "Escape" || e.key === "Tab") {
                if (e.key === "Escape") e.preventDefault();
                e.stopPropagation();
                restore();
              } else if (
                ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
              ) {
                e.preventDefault();
                e.stopPropagation();
                focusMenuButton(e.currentTarget, e.key);
                if (e.currentTarget.contains(document.activeElement))
                  document.activeElement?.scrollIntoView?.({
                    block: "nearest",
                  });
              }
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

export function SpacePicker({
  project,
  projects,
  busy,
  anchor,
  choose,
  name,
  manage,
  spaces,
}: {
  project?: LibraryProject;
  projects: LibraryProject[];
  busy: boolean;
  anchor: RefObject<HTMLButtonElement | null>;
  choose: (id: string) => void;
  name: () => void;
  manage?: () => void;
  spaces?: () => void;
}) {
  const title = project?.title ?? msg("我的文档");
  return (
    <div className="space-entry library-picker">
      <LibraryMenu
        label={msg("当前空间")}
        title={title}
        className="space-picker-trigger"
        buttonRef={anchor}
        disabled={busy}
        trigger={
          <>
            <span>{t("文档空间","Spaces")}</span>
            <ChevronsUpDown size={15} />
          </>
        }
      >
        <div className="lib-fly-title">{t("切换空间", "Switch space")}</div>
        <div
          role="group"
          aria-label={t("我的空间", "My spaces")}
          className="lib-space-choices"
        >
          {projects
            .filter((p) => !p.archived || p.id === project?.id)
            .map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={p.id === project?.id}
                onClick={() => {
                  if (p.id !== project?.id) choose(p.id);
                }}
                title={p.title}
              >
                <span>{p.title}</span>
                {p.id === project?.id && <Check size={15} />}
              </button>
            ))}
        </div>
        <hr />
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={name}
        >
          <FolderPlus size={16} />
          {msg("新建空间")}
        </button>
        {spaces && (
          <button type="button" role="menuitem" tabIndex={-1} onClick={spaces}>
            <Layers size={16} />
            {t("我的空间", "My spaces")}
          </button>
        )}
      </LibraryMenu>
      {manage && (
        <button
          type="button"
          className="space-picker-settings"
          aria-label={t("空间管理", "Manage space")}
          title={t("空间管理", "Manage space")}
          disabled={busy}
          onClick={manage}
        >
          <Settings2 size={16} />
        </button>
      )}
    </div>
  );
}

export function NewMenu({
  compact,
  disabled,
  space,
  folder,
  start,
  importDoc,
  openImages,
  openBook,
  openDirectory,
  topics,
  compose,
}: {
  compact?: boolean;
  disabled: boolean;
  space: string;
  folder: string;
  start: (kind: NewDocumentRequest["kind"] | "folder" | "generate") => void;
  importDoc: () => void;
  openImages: () => void;
  openBook?: () => void;
  openDirectory?: () => void;
  topics?: () => void;
  compose?: () => void;
}) {
  const location = [space, ...folder.split("/")].filter(Boolean).join(" / ");
  const entries = [
    ["note", msg("新建文档"), t("文档", "Document")],
    ["board", t("新建白板", "New whiteboard"), t("白板", "Whiteboard")],
    ["map", t("新建脑图", "New mind map"), t("脑图", "Mind map")],
    ["folder", t("新建文件夹", "New folder"), t("文件夹", "Folder")],
  ] as const;
  return (
    <div className="library-actions">
      <LibraryMenu
        className="lib-new-trigger"
        label={msg("新建")}
        title={msg("新建") + " · " + location}
        disabled={disabled}
        trigger={
          <>
            <Plus size={15} />
            {!compact && <><span>{msg("新建")}</span>
            <ChevronDown size={13} /></>}
          </>
        }
      >
        <div className="lib-fly-title" title={location}>
          <span>{t("创建到", "Create in")}</span>
          <strong dir="auto">{location}</strong>
        </div>
        {entries.map(([kind, label, caption]) => {
          const Icon = icons[kind];
          return (
            <button
              key={kind}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-label={label}
              onClick={() => start(kind)}
            >
              <span className={"ce-icon ce-" + kind}>
                <Icon size={16} />
              </span>
              {caption}
            </button>
          );
        })}
        <hr />
        {compact && <button type="button" role="menuitem" tabIndex={-1} onClick={importDoc}>
          <Upload size={16}/>{msg("导入文档")}
        </button>}
        {compact && openBook && <button type="button" role="menuitem" tabIndex={-1} onClick={openBook}>
          <BookOpen size={16}/>{t("打开 EPUB 电子书","Open an EPUB")}
        </button>}
        {compact && openDirectory && <button type="button" role="menuitem" tabIndex={-1} onClick={openDirectory}>
          <FolderOpen size={16}/>{msg("打开本地目录（编辑原件）")}
        </button>}
        {compact && topics && <button type="button" role="menuitem" tabIndex={-1} onClick={topics}>
          <BookOpen size={16}/>{t("知识专题","Topics")}
        </button>}
        {compose && <button type="button" role="menuitem" tabIndex={-1} onClick={compose}>
          <Sparkles size={16} />{t("选资料写笔记","Write from sources")}
        </button>}
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => start("paste")}
        >
          <icons.paste size={16} />
          {t("粘贴为文档", "Paste as document")}
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={openImages}
        >
          <Photo size={16} />
          {t("打开图片…", "Open images…")}
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => start("generate")}
        >
          <Sparkles size={16} />
          {t("生成图片", "Generate image")}
        </button>
      </LibraryMenu>
      {!compact && <button
        type="button"
        className="lib-import"
        disabled={disabled}
        title={msg("导入文档")}
        aria-label={msg("导入文档")}
        onClick={importDoc}
      >
        <Upload size={15} />
        <span>{t("导入", "Import")}</span>
      </button>}
      {!compact && topics && (
        <button
          type="button"
          disabled={disabled}
          title={t("知识专题", "Topics")}
          aria-label={t("知识专题", "Topics")}
          onClick={topics}
        >
          <BookOpen size={15} />
          <span>{t("专题", "Topics")}</span>
        </button>
      )}
    </div>
  );
}
