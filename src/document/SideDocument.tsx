import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Columns2,
  ArrowLeftRight,
  PanelRightClose,
  ExternalLink,
  X,
  Save,
  BookOpen,
  PencilLine,
  ChevronDown,
} from "lucide-react";
import { invoke } from "../platform/ipc";
import { useDocumentPersistence } from "./useDocumentPersistence";
import { registerOtherPane } from "./otherPane";
import Editor, { type EditorHandle } from "../Editor";
import type { FileEntry, Workspace } from "../types";
import type { LibraryDocument, LibraryProject } from "../library";
import type { NoteSpace } from "../library/NoteLinks";
import { translate as t } from "../i18n";
import { segmented } from "../rich/sections";
import { pendingBlocks } from "../preview/drafts";
import { isImeEvent } from "../platform/ime";
import { readLayoutSetting, writeLayoutSetting } from "../platform/layout";
import ModalDialog from "../ModalDialog";
import "./side-document.css";

import { boardName, mindName } from "../library/mediaTypes";
export const paneText = (path: string) =>
  /\.(md|markdown|txt|json|mmd)$/i.test(path) &&
  !boardName(path) &&
  !mindName(path) &&
  !/\.mind(?: 副本\d*)?\.md$/i.test(path);
function list(files: FileEntry[]): string[] {
  return files.flatMap((f) =>
    f.directory ? list(f.children) : paneText(f.path) ? [f.path] : [],
  );
}
type Props = {
  workspaceRef: RefObject<Workspace | null>;
  disabled: boolean;
  fail: (err: unknown) => void;
  onSaved: () => void;
  primary?: string;
};
export function useSideDocument(props: Props) {
  const { workspaceRef, disabled, fail, primary } = props;
  const root = workspaceRef.current?.root;
  const p = useDocumentPersistence({
    workspaceRef,
    libraryMutationBusy: disabled,
    onError: fail,
    onSaved: props.onSaved,
    formatError: String,
  });
  const [shown, show] = useState(false),
    [picking, pick] = useState(false),
    [loading, load] = useState(false);
  const [reference, setReference] = useState<{
    title: string;
    content: string;
  }>();
  const [mirrored, mirror] = useState(false),
    [flipped, flip] = useState(false),
    [source, setSource] = useState(false);
  const [width, setWidth] = useState(() =>
    Math.min(
      65,
      Math.max(35, Number(readLayoutSetting("inkstone:panes:width")) || 50),
    ),
  );
  const epoch = useRef(0),
    changing = useRef(false);
  const peer = p.document?.path;
  const guarded = (discardBlocks = false) =>
    p.editorHandle.current?.isComposing?.() ||
    !!(
      !discardBlocks &&
      p.docRef.current &&
      pendingBlocks(
        (workspaceRef.current?.root ?? "") + "/" + p.docRef.current.path,
      )
    );
  function clear() {
    epoch.current++;
    p.docRef.current = null;
    p.setDocument(null);
    show(false);
    setReference(undefined);
    mirror(false);
    pick(false);
    p.setDraftError("");
    p.setSaveWarning("");
  }
  const lastRoot = useRef(root);
  useLayoutEffect(() => {
    if (lastRoot.current !== root) {
      lastRoot.current = root;
      clear();
    }
  }, [root]);
  useLayoutEffect(() =>
    registerOtherPane((path, project) => {
      const d = p.docRef.current;
      return (
        !!d &&
        (!path || path === d.path) &&
        (!project || project === workspaceRef.current?.managedProjectId) &&
        (!!guarded() ||
          !!p.saveInFlight.current ||
          d.conflict ||
          d.saved !== d.content ||
          (p.editorHandle.current?.getContent() ?? d.content) !== d.saved)
      );
    }),
  );
  async function drain(discardBlocks = false) {
    if (guarded(discardBlocks))
      throw Error(
        t(
          "请先完成另一栏的输入或块编辑。",
          "Finish composition or block edits in the other pane.",
        ),
      );
    while (p.docRef.current) {
      await p.saveCurrent();
      const live = p.syncEditor();
      if (!live || live.saved === live.content) break;
      if (guarded(discardBlocks))
        throw Error(
          t("请先完成另一栏的编辑。", "Finish the other pane first."),
        );
    }
  }
  async function close() {
    if (changing.current) return;
    changing.current = true;
    load(true);
    try {
      await drain();
      clear();
    } catch (e) {
      fail(e);
    } finally {
      changing.current = false;
      load(false);
    }
  }
  async function exportAndClose() {
    if (changing.current) return;
    if (guarded()) {
      fail(
        t(
          "请先完成另一栏的输入或块编辑。",
          "Finish composition or block edits in the other pane.",
        ),
      );
      return;
    }
    const snapshot = p.syncEditor();
    if (!snapshot?.conflict) return;
    changing.current = true;
    load(true);
    try {
      const done = await invoke("export_peer_copy", {
        name: snapshot.path,
        content: snapshot.content,
      });
      if (!done) return;
      const live = p.syncEditor();
      if (
        live?.revision === snapshot.revision &&
        live.content === snapshot.content &&
        !guarded()
      )
        clear();
      else
        fail(
          t(
            "已另存当时的内容，后续修改仍在另一栏。",
            "Saved a snapshot. Newer edits remain open.",
          ),
        );
    } catch (e) {
      fail(e);
    } finally {
      changing.current = false;
      load(false);
    }
  }
  function install(path: string, content: string, hash: string) {
    const next = {
      path,
      content,
      saved: content,
      hash,
      revision: ++epoch.current,
      recovered: false,
      conflict: false,
    };
    p.docRef.current = next;
    p.setDocument(next);
    p.setDraftError("");
    p.setSaveWarning("");
  }
  async function openReference(
    documentId: string,
    projectId: string,
    title: string,
  ) {
    if (
      disabled ||
      changing.current ||
      !root ||
      projectId === workspaceRef.current?.managedProjectId
    )
      return false;
    changing.current = true;
    load(true);
    try {
      await drain();
      const ticket = ++epoch.current;
      if(workspaceRef.current?.root!==root)return false;
      const content = await invoke("reference_snapshot", {
        projectId,
        documentId,
      });
      if (ticket !== epoch.current || workspaceRef.current?.root !== root)
        return false;
      await drain();
      if(ticket!==epoch.current || workspaceRef.current?.root!==root)return false;
      clear();
      setReference({ title, content });
      mirror(true);
      show(true);
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      changing.current = false;
      load(false);
    }
  }
  async function open(path: string) {
    if (disabled || changing.current || !paneText(path)) return;
    if (path === p.docRef.current?.path) {
      show(true);
      pick(false);
      requestAnimationFrame(() => p.editorHandle.current?.focus());
      return;
    }
    changing.current = true;
    load(true);
    try {
      await drain();
      if (!root || workspaceRef.current?.root !== root) return;
      const ticket = ++epoch.current;
      if (path === primary) {
        clear();
        mirror(true);
        show(true);
        return;
      }
      const f = await invoke("read_file", { path });
      if (ticket !== epoch.current || workspaceRef.current?.root !== root)
        return;
      if (f.draft || f.missing)
        throw Error(
          t(
            "请先在主栏处理此文档的恢复草稿。",
            "Resolve this file’s recovery draft in the main pane first.",
          ),
        );
      if (f.path !== path)
        throw Error(t("文档位置已变化。", "Document moved."));
      install(path, f.content, f.hash);
      pick(false);
      setReference(undefined);
      mirror(false);
      setSource(!/\.(md|markdown)$/i.test(path) || segmented(f.content));
      show(true);
    } catch (e) {
      fail(e);
    } finally {
      changing.current = false;
      load(false);
    }
  }
  useEffect(() => {
    if (!peer || !root) return;
    let live = true;
    async function check() {
      const d = p.docRef.current;
      if (
        !d ||
        d.path !== peer ||
        d.conflict ||
        p.saveInFlight.current ||
        changing.current ||
        disabled
      )
        return;
      const matches = () =>
        live &&
        p.docRef.current?.revision === d.revision &&
        p.docRef.current.hash === d.hash &&
        !p.saveInFlight.current &&
        workspaceRef.current?.root === root;
      try {
        const hash = await invoke("file_hash", { path: d.path });
        if (!matches() || hash === d.hash) return;
        const f = await invoke("read_file", { path: d.path });
        if (!matches()) return;
        if (
          !f.draft &&
          !f.missing &&
          !guarded() &&
          p.syncEditor()?.content === d.saved
        ) {
          install(d.path, f.content, f.hash);
          return;
        }
      } catch {
        if (!matches()) return;
      }
      if (matches())
        p.setDocument((old) =>
          old?.revision === d.revision ? { ...old, conflict: true } : old,
        );
    }
    const timer = setInterval(check, 3300);
    window.addEventListener("inkstone:refresh-peer", check);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("inkstone:refresh-peer", check);
    };
  }, [peer, root, disabled, p.document?.revision]);
  function resize(value: number) {
    if (!Number.isFinite(value)) return;
    const w = Math.max(35, Math.min(65, value));
    setWidth(w);
    writeLayoutSetting("inkstone:panes:width", String(w));
  }
  return {
    p,
    peer,
    open,
    close,
    drain,
    clear,
    exportAndClose,
    shown,
    show,
    mirrored,
    reference,
    openReference,
    flipped,
    flip,
    source,
    setSource,
    width,
    resize,
    picking,
    pick,
    loading,
    changing,
    fail,
    primary,
  };
}
type Pane = ReturnType<typeof useSideDocument>;
export function SidePicker({
  pane: s,
  ws,
  docs,
  projects = [],
  onReference,
}: {
  pane: Pane;
  ws: Workspace;
  docs: LibraryDocument[];
  projects?: LibraryProject[];
  onReference?: () => void;
}) {
  const [q, setQ] = useState("");
  const [space, setSpace] = useState("");
  const others = projects.filter(
    (project) => !project.archived && project.id !== ws.managedProjectId,
  );
  const chosen = others.find((project) => project.id === space);
  const rows =
    space || ws.managedProjectId
      ? docs
          .filter(
            (d) =>
              d.projectId === (space || ws.managedProjectId) &&
              d.status === "ready" &&
              paneText(d.path),
          )
          .map((d) => ({ path: d.path, title: d.title }))
      : list(ws.files).map((path) => ({ path, title: path }));
  const visible = rows
    .filter(
      (r) =>
        r.title.toLowerCase().includes(q.toLowerCase()) ||
        r.path.toLowerCase().includes(q.toLowerCase()),
    )
    .sort((a, b) =>
      space ? 0 : Number(a.path === s.primary) - Number(b.path === s.primary),
    );
  async function choose(path: string) {
    if (!space) return s.open(path);
    const doc = docs.find(
      (d) => d.projectId === space && d.path === path && d.status === "ready",
    );
    if (
      chosen &&
      doc &&
      (await s.openReference(doc.id, space, chosen.title + " / " + doc.title))
    )
      onReference?.();
  }
  return (
    <ModalDialog
      className="beside-pick"
      label={t("并排打开", "Open beside")}
      busy={s.loading}
      onClose={() => s.pick(false)}
    >
      <div className="beside-title">
        <Columns2 size={17} />
        <b>{t("并排打开", "Open beside")}</b>
        <button aria-label={t("关闭", "Close")} onClick={() => s.pick(false)}>
          <X size={16} />
        </button>
      </div>
      {!!others.length && (
        <label className="reference-space">
          {t("查看范围", "Browse")}
          <select
            aria-label={t("查看范围", "Browse")}
            value={space}
            disabled={s.loading}
            onChange={(e) => {
              setSpace(e.target.value);
              setQ("");
            }}
          >
            <option value="">
              {ws.name} · {t("当前空间", "Current space")}
            </option>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} · {t("只读参照", "Reference only")}
              </option>
            ))}
          </select>
        </label>
      )}
      {space && (
        <small className="reference-notice">
          {t(
            "只读快照 · 不切换空间，不附加到问答。",
            "Read-only snapshot. Keeps the current space and stays out of chat.",
          )}
        </small>
      )}
      <input
        autoFocus
        placeholder={
          space
            ? t("搜索参照文档", "Find a reference")
            : t("搜索同一空间的文档", "Find a document in this space")
        }
        aria-label={t("搜索文档", "Search documents")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isImeEvent(e.nativeEvent) && visible[0]) {
            e.preventDefault();
            void choose(visible[0].path);
          }
        }}
      />
      <div className="beside-results">
        {visible.slice(0, 200).map((d) => (
          <button
            disabled={s.loading}
            key={d.path}
            onClick={() => void choose(d.path)}
            title={d.path}
          >
            <span>{d.title}</span>
            <small>
              {space
                ? d.path
                : d.path === s.primary
                  ? t("同文只读", "Read-only mirror")
                  : d.path === s.peer
                    ? t("已打开", "Open")
                    : d.path === d.title
                      ? ""
                      : d.path}
            </small>
          </button>
        ))}
        {!visible.length && (
          <p>{t("没有匹配的文档", "No matching documents")}</p>
        )}
      </div>
    </ModalDialog>
  );
}
export function BesideButton({ pane: s }: { pane: Pane }) {
  const title = s.shown
    ? t("收起另一栏", "Collapse second pane")
    : s.peer || s.mirrored
      ? t("展开另一栏", "Expand second pane")
      : t("并排打开文档", "Open a second document");
  return (
    <button
      type="button"
      className="icon-button beside-toggle"
      title={title}
      aria-label={title}
      aria-pressed={s.shown}
      disabled={s.loading}
      onClick={() => {
        if (!s.shown && !s.peer && !s.mirrored) s.pick(true);
        else s.show(!s.shown);
      }}
    >
      <Columns2 size={16} />
    </button>
  );
}
export function SideDocument({
  pane: s,
  root,
  main,
  title: originalTitle,
  space,
  primaryHandle,
  openMain,
}: {
  pane: Pane;
  root: string;
  main: string;
  title: string;
  space?: NoteSpace;
  primaryHandle: RefObject<EditorHandle | null>;
  openMain: (path: string) => void;
}) {
  const { p } = s,
    d = p.document;
  const title = s.reference?.title ?? originalTitle;
  const mainBody = s.reference?.content ?? (s.mirrored ? main : null);
  const [tab, select] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const [compact, fit] = useState(false);
  useLayoutEffect(() => {
    const host = region.current?.parentElement;
    if (!host || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(([e]) => fit(e.contentRect.width < 710));
    obs.observe(host);
    return () => obs.disconnect();
  }, []);
  useLayoutEffect(() => {
    select(!s.reference);
  }, [s.shown, d?.path,s.reference]);
  useLayoutEffect(() => {
    const parent = region.current?.parentElement;
    if (!parent) return;
    parent.classList.toggle("beside-compact", compact && s.shown);
    parent.classList.toggle("beside-focus", tab && s.shown);
    return () => parent.classList.remove("beside-focus", "beside-compact");
  }, [tab, compact, s.shown]);
  if (!d && !s.mirrored) return null;
  const detach = () =>
    invoke("detach_reading", {
      title,
      content: s.reference?.content ?? p.syncEditor()?.content ?? main,
    }).catch(s.fail);
  const act = (name: string, icon: React.ReactNode, fn: () => void) => (
    <button title={name} aria-label={name} onClick={fn}>
      {icon}
    </button>
  );
  return (
    <>
      {s.shown && compact && (
        <div className="beside-tabs">
          <button aria-pressed={!tab} onClick={() => select(false)}>
            {t("主文档", "Main")}
          </button>
          <button aria-pressed={tab} onClick={() => select(true)}>
            {title}
          </button>
        </div>
      )}
      {s.shown && !compact && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={t("调整两栏宽度", "Resize panes")}
          aria-orientation="vertical"
          aria-valuemin={35}
          aria-valuemax={65}
          aria-valuenow={Math.round(s.width)}
          className="beside-gap"
          onDoubleClick={() => s.resize(50)}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const b = e.currentTarget.parentElement!.getBoundingClientRect();
            s.resize(
              (100 * (s.flipped ? e.clientX - b.left : b.right - e.clientX)) /
                b.width,
            );
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              s.resize(
                s.width +
                  (e.key === "ArrowLeft" ? 1 : -1) * (s.flipped ? -5 : 5),
              );
            }
          }}
        />
      )}
      <div
        className="beside-editor"
        ref={region}
        hidden={!s.shown || (compact && !tab)}
        style={{ width: compact ? "100%" : s.width + "%" }}
        onKeyDownCapture={(e) => {
          if (
            (e.metaKey || e.ctrlKey) &&
            !isImeEvent(e.nativeEvent) &&
            e.key.toLowerCase() === "s"
          ) {
            e.preventDefault();
            e.stopPropagation();
            void s.drain().catch(s.fail);
          }
        }}
      >
        <div className="beside-title">
          <button
            className="beside-file"
            onClick={() => s.pick(true)}
            title={title}
          >
            <span>{title}</span>
            <ChevronDown size={14} />
          </button>
          {d &&
            /\.(md|markdown)$/i.test(d.path) &&
            act(
              s.source ? t("正文", "Visual") : t("源码", "Source"),
              s.source ? <BookOpen size={15} /> : <PencilLine size={15} />,
              () => {
                if (!p.editorHandle.current?.isComposing?.())
                  s.setSource(!s.source);
              },
            )}
          {!compact &&
            act(t("交换两栏", "Swap panes"), <ArrowLeftRight size={15} />, () =>
              s.flip(!s.flipped),
            )}
          {act(
            t("独立只读窗口", "Open read-only snapshot"),
            <ExternalLink size={15} />,
            detach,
          )}
          {act(
            t("收起另一栏", "Collapse pane"),
            <PanelRightClose size={15} />,
            () => s.show(false),
          )}
          {act(
            t("关闭另一栏", "Close pane"),
            <X size={15} />,
            () => void s.close(),
          )}
        </div>
        {d ? (
          <>
            <div className="editor-container">
              <Editor
                key={d.path + ":" + d.revision}
                content={d.content}
                path={d.path}
                fileTitle={title}
                mode={s.source ? "source" : "visual"}
                viewKey={root + "/" + d.path}
                handleRef={p.editorHandle}
                onOpenDoc={(path) => openMain(path)}
                noteSpace={space}
                onError={s.fail}
                onChange={(content) => {
                  const current = p.docRef.current;
                  if (current?.revision !== d.revision) return;
                  const next = { ...current, content };
                  p.docRef.current = next;
                  p.setDocument(next);
                }}
              />
            </div>
            <div className="beside-status" role="status">
              {d.conflict ? (
                <>
                  <span>
                    {t("原件已变更 · 草稿已保留", "Conflict · check draft")}
                  </span>
                  <button onClick={() => void s.exportAndClose()}>
                    {t("另存并关闭", "Save copy & close")}
                  </button>
                </>
              ) : (
                <>
                  <span>
                    {p.draftError ||
                      p.saveWarning ||
                      (p.saving
                        ? t("保存中", "Saving")
                        : p.dirty
                          ? t("待保存", "Unsaved")
                          : t("已保存", "Saved"))}
                  </span>
                  {p.dirty &&
                    act(
                      t("保存另一栏", "Save other pane"),
                      <Save size={14} />,
                      () => void s.drain().catch(s.fail),
                    )}
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <pre className="beside-mirror">{mainBody}</pre>
            <div className="beside-status">
              {s.reference
                ? t("只读快照 · 不附加到问答", "Read-only · excluded from chat")
                : t("同一文档 · 只读镜像", "Read-only mirror")}
              <button
                onClick={() => {
                  if (compact) select(false);
                  requestAnimationFrame(() => primaryHandle.current?.focus());
                }}
              >
                {t("回到编辑", "Edit original")}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
