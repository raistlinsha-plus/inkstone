import { ObjectTools, PictureDialog } from "./rich/ObjectTools";
import type { Picture, EditorObject } from "./rich/objectCommands";
import { SourceTools } from "./rich/SourceTools";
import { structuredPaste } from "./rich/pasteWeb";
import "./rich/writing.css";
import { Sparkles, ClipboardPaste } from "lucide-react";
import {BookOpen, GitBranch} from "lucide-react";
import {SourceUpdates} from "./library/CardReferences";
import {NoteTools,type OpenTools} from "./library/NoteTools";
import type {NoteSpace} from "./library/NoteLinks";
import {isTauri} from "@tauri-apps/api/core";
import {useImageInsertion} from "./rich/useImageInsertion";
import {pasteNoteImagePath,selectLocalImage} from "./library/pasteNoteImage";
import { isMermaidMindmap } from "./preview/mermaidMindmap";
import { mindName } from "./library/mediaTypes";
import StandaloneMindmap from "./preview/StandaloneMindmap";
import { msg, translate as t } from "./i18n";
import { dismissOnOutside } from "./platform/menu";
import { isImeEvent } from "./platform/ime";
import {
  useEffect,
  useImperativeHandle,
  useId,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import type { EditorPosition } from "./document/editorSession";
import TextEditor, { type EditorHandle as TextHandle } from "./TextEditor";
import { DocumentSession, documentKind } from "./session";
import { ChapterPane, FindPanel, WritingMenu, SectionList } from "./rich/ReadingTools";
import { pagesOf,segmented } from "./rich/sections";
import { headingOutline } from "./content/blocks";

import JsonTree from "./preview/JsonTree";
import Markdown from "./preview/Markdown";
import Graph from "./preview/Graph";
import { insertCommands } from "./rich/commands";
import type { AnswerSourceLink } from "./content/answerSourceLink";
import { ChevronDown, Plus, Undo2, Redo2, ListTree } from "lucide-react";
export type EditorMode = "source" | "visual" | "split" | "mindmap";
export interface InsertionTarget {
  revision: number;
  selection: ReturnType<TextHandle["captureSelection"]>;
}
export interface EditorHandle {
  dropImage?: (filePath:string,point:{x:number;y:number})=>boolean;
  focus: () => void;
  capturePosition: () => EditorPosition | undefined;
  selectedText: () => string;
  restorePosition: (position: EditorPosition) => void;
  revealRange?: (start: number, end: number) => void;
  getContent: () => string;
  isComposing?: () => boolean;
  undo: () => void;
  redo: () => void;
  scopedRevision?: () => number;
  applyScopedEdit?: (revision:number, base:string, next:string, undo:boolean) => number;
  captureInsertion: () => InsertionTarget;
  insertMarkdown: (text: string, target: InsertionTarget) => void;
}
interface Props {
  handleRef?: Ref<EditorHandle>;
  content: string;
  mode: EditorMode;
  noteSpace?: NoteSpace;
  onOpenSource?: () => void;
  rewriteSelection?: (text:string)=>void;
  path: string;
  fileTitle?: string;
  viewKey?: string;
  line?: number;
  onChange: (value: string) => void;
  onError: (e: string) => void;
  onPosition?: (selection: number, scroll: number) => void;
  onRange?: (selected: boolean) => void;
  position?: EditorPosition;
  onOpenDoc?: (path: string,boardCard?:string) => void;
  onOpenTask?: (id: string) => void;
  onOpenAnswerSource?: (source: AnswerSourceLink) => void;
}
const diagramTemplates: Record<string, string> = {
  flowchart: "flowchart LR\n  A[开始] --> B[完成]\n",
  sequenceDiagram:
    "sequenceDiagram\n  participant U as 用户\n  participant I as 砚台\n  U->>I: 保存资料\n  I-->>U: 完成\n",
  classDiagram: "classDiagram\n  class 文档 {\n    +标题\n    +保存()\n  }\n",
  "stateDiagram-v2":
    "stateDiagram-v2\n  [*] --> 编辑\n  编辑 --> 已保存: 保存\n  已保存 --> 编辑: 修改\n",
  erDiagram: "erDiagram\n  AUTHOR ||--o{ BOOK : writes\n",
  timeline: "timeline\n  title 读书计划\n  周一 : 选书\n  周五 : 讨论\n",
  mindmap: "mindmap\n  root(中心主题)\n    分支一\n    分支二\n",
};

export default function Editor({
  handleRef,
  content,
  mode,
  noteSpace,
  onOpenSource, rewriteSelection,
  path,
  fileTitle = path.split(/[\\/]/).pop() || path,
  viewKey = path,
  line,
  onChange,
  onError,
  onPosition,
  onRange,
  position,
  onOpenDoc,
  onOpenTask,
  onOpenAnswerSource,
}: Props) {
  const session = useRef<DocumentSession | null>(null);
  if (!session.current) {
    session.current = new DocumentSession(content);
    session.current.selection = position?.selection ?? 0;
    session.current.selectionAnchor = position?.anchor;
    session.current.scrollTop = position?.scroll ?? 0;
    if (position?.visual && mode === "visual") {
      session.current.positionMode = "visual";
      session.current.visualSelection = position.visual.head;
      session.current.visualAnchor = position.visual.anchor;
      session.current.visualScrollTop = position.scroll;
    }
  }
  const doc = session.current;
  const inner = useRef<TextHandle>(null);
  const [, redraw] = useState(0);
  const [externalRevision, setExternalRevision] = useState(0);
  const [jump, setJump] = useState<number>();
  const [outline, setOutline] = useState(false);
  const [find, setFind] = useState<string>();
  const openFind=()=>{sync();setFind(inner.current?.selectedText().slice(0,160).split(/\r?\n/)[0]??"")};
  const reveal=(from:number,to:number)=>inner.current?.revealRange?.(from,to);
  const [ratio, setRatio] = useState(50);
  const sourcePaneId = useId();
  const resizeStart = useRef({ x: 0, ratio: 50, paneWidth: 0 });
  const resizeSplit = (value: number) =>
    setRatio(Math.min(75, Math.max(25, Math.round(value))));
  const [object,setObject] = useState<EditorObject>();
  const [picture,setPicture] = useState<{initial:Picture;original:string}>();
  const [selected,setSelected] = useState(false);
  const imagePicker=useRef<HTMLInputElement>(null);
  const imageInsertion=useRef<ReturnType<typeof captureInsertion>|undefined>(undefined);
  const pasteMenu=useRef<HTMLDivElement>(null);
  const [webPaste,setWebPaste] = useState<{html:string;plain:string;hasImages:boolean;original:string;anchor:number;selection:string}>();
  const [insertOpen, setInsertOpen] = useState(false);
  const insertMenuId = useId();
  const pendingInsertFocus = useRef<"first" | "last">(null);
  const insertButton = useRef<HTMLButtonElement>(null);
  const insertRoot = useRef<HTMLDivElement>(null);
  const formattingHost = useRef<HTMLDivElement>(null);
  const editorRoot = useRef<HTMLDivElement>(null);
  const [compactTools, setCompactTools] = useState(false);
  useEffect(() => {
    const host = editorRoot.current;
    if (!host) return;
    const refresh = () => {
      const width = host.getBoundingClientRect().width;
      setCompactTools(width > 0 && width <= 520);
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(refresh);
    observer?.observe(host);
    window.addEventListener("resize", refresh);
    refresh();
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }, []);
  useEffect(() => {
    if (!insertOpen) return;
    if (pendingInsertFocus.current) {
      const items = insertRoot.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      );
      if (items?.length)
        items[
          pendingInsertFocus.current === "first" ? 0 : items.length - 1
        ].focus();
      pendingInsertFocus.current = null;
    }
    const root = insertRoot.current;
    if (!root) return;
    return dismissOnOutside((event) => event.composedPath().includes(root), () => setInsertOpen(false));
  }, [insertOpen]);
  const kind = documentKind(path);
  const publish = () => {
    redraw((n) => n + 1);
    onChange(doc.content);
  };
  const sync = () => {
    const live = inner.current?.getContent();
    if (live !== undefined && live !== doc.content) {
      doc.commit(live, mode === "visual" ? "visual" : "source");
      publish();
    }
    return doc.content;
  };
  // Only commands that originate outside the active text view may rewrite it.
  const publishReplacement = () => {
    setExternalRevision(n => n + 1);
    publish();
  };
  const undo = () => {
    sync();
    if (doc.undo()) publishReplacement();
  };
  const redo = () => {
    sync();
    if (doc.redo()) publishReplacement();
  };
  useImperativeHandle(handleRef, () => ({
    getContent: sync,
    isComposing: () => inner.current?.isComposing?.() ?? false,
    dropImage: (filePath,point) => {
      if (kind !== "markdown" || mindName(path)) return false;
      pickImage(filePath,point);
      return true;
    },
    focus: () => inner.current?.focus(),
    capturePosition: () => inner.current?.capturePosition(),
    selectedText: () => inner.current?.selectedText() ?? "",
    restorePosition: position => inner.current?.restorePosition(position),
    revealRange: reveal,
    undo,
    redo,
    scopedRevision: () => doc.revision,
    applyScopedEdit: (revision, base, next, undoChange) => {
      if (!inner.current || inner.current.isComposing?.() || sync() !== base || revision !== doc.revision)
        throw Error(t("选段已变化，未覆盖原文。","The passage changed. Nothing was overwritten."));
      if (new TextEncoder().encode(next).byteLength > 32 * 1024 * 1024)
        throw Error(t("修改后正文超过 32 MiB。","The result exceeds 32 MiB."));
      if (undoChange) {
        if (!doc.undo()) throw Error(t("无法撤销，请重新核对。","Cannot undo. Check the note again."));
        if (doc.content !== next) {
          doc.redo();
          throw Error(t("后续修改已保留，未执行撤销。","Later edits were preserved. Undo was blocked."));
        }
      } else if (!doc.apply(base,next)) {
        throw Error(t("内容没有变化。","No changes."));
      }
      publishReplacement();
      return doc.revision;
    },
    captureInsertion: () => {
      sync();
      if (!inner.current || kind !== "markdown")
        throw Error("请先打开一篇 Markdown 文档并选择插入位置。");
      return {
        revision: doc.revision,
        selection: inner.current.captureSelection(),
      };
    },
    insertMarkdown: (text, target) => {
      sync();
      if (!inner.current || target.revision !== doc.revision)
        throw Error("文档已变化，请关闭预览后重新选择插入位置。");
      if (kind !== "markdown") throw Error("回答只能插入 Markdown 文档。");
      inner.current.insertMarkdown(text, target.selection);
      sync();
    },
  }));
  const applyMindChange = (base: string, next: string) => {
    if (next.length > 32 * 1024 * 1024 || (next.length > 11184810 && new TextEncoder().encode(next).byteLength > 32 * 1024 * 1024))
      throw Error(t("修改后正文超过 32 MiB，请分批修改或拆分文档。","This edit exceeds 32 MiB. Split the note before retrying."));
    sync();
    if (doc.apply(base, next)) publishReplacement();
  };
  const apply = (base: string, next: string) => {
    try {
      applyMindChange(base, next);
    } catch (e) {
      onError(String(e));
    }
  };
  useEffect(() => {
    if (content !== doc.content) {
      doc.commit(content, "structure");
      setExternalRevision(n => n + 1);
    }
  }, [content]);
  const previewTooLarge = useMemo(()=>segmented(doc.content),[doc.content]);
  const longNote=previewTooLarge&&kind==="markdown"&&!mindName(path);
  // The preview and outline share one pass over the same revision.
  const sectionIndex = useMemo(() =>
    previewTooLarge && kind==="markdown" && outline ? pagesOf(doc.content) : undefined,
    [previewTooLarge, kind, outline, doc.content]);
  const headings=useMemo(()=>{
    if(kind!=="markdown"||!outline)return [];
    if(sectionIndex)return sectionIndex.titles;
    const offsets=[0];
    for(const match of doc.content.matchAll(/\n/g))offsets.push(match.index!+1);
    return headingOutline(doc.content).map(h=>({...h,offset:offsets[h.line-1]}));
  },[kind,outline,doc.content,sectionIndex]);
  const locate = (n: number) => {
    setJump(undefined);
    requestAnimationFrame(() => setJump(n));
  };
  const visualAllowed = kind === "markdown" && !previewTooLarge;
  const actualVisual = mode === "visual" && visualAllowed;
  const hasPreview =
    (!previewTooLarge||longNote) &&
    (mode === "split" ||
      mode === "mindmap" ||
      (mode === "visual" && !actualVisual));
  const standaloneMap = mindName(path);
  const [tools,setTools]=useState<OpenTools>()
  function captureInsertion(point?:{x:number;y:number},wiki=false){
    const content=sync()
    const editor=inner.current
    if(!editor)throw Error(t("请稍候，编辑器正在打开。","Wait for the editor to load."))
    const target=editor.captureSelection(point)
    const insert=(text:string)=>{
      if(editor!==inner.current||sync()!==content)throw Error(t("笔记已变化，请重新选择插入点。","The note changed. Select the insertion point again."))
      editor.insertMarkdown(text,wiki?{...target,wiki}:target)
      sync()
    }
    return {content,insert,selection:editor.selectedText().trim()}
  }
  const canImage = kind==="markdown" && !standaloneMap && (!!noteSpace || isTauri());
  const {addImage,status:imageStatus}=useImageInsertion({
    documentId:noteSpace?.current.id,path,viewKey,
    capture:captureInsertion,focus:()=>inner.current?.focus(),
    current:()=>inner.current?sync():undefined,onError,
  });
  useEffect(()=>{
    imageInsertion.current=undefined;
    const picker=imagePicker.current;
    const cancel=()=>{imageInsertion.current=undefined;inner.current?.focus()};
    picker?.addEventListener("cancel",cancel);
    return ()=>picker?.removeEventListener("cancel",cancel);
  },[canImage,path,viewKey,noteSpace?.current.id]);
  function pickImage(filePath?:string,point?:{x:number;y:number}){
    if(!canImage){inner.current?.runInsertCommand("image");return;}
    try{
      const captured=captureInsertion(point);
      if(isTauri()) { void addImage(captured,()=>selectLocalImage(filePath)); return; }
      imageInsertion.current=captured;
      imagePicker.current?.click();
    }catch(e){onError(String(e))}
  }
  function runCommand(id:string) {
    if(id==="image" && canImage)pickImage();
    else inner.current?.runInsertCommand(id);
    setInsertOpen(false);
  }
  function pasteAs(keep:boolean){
    const data=webPaste;
    setWebPaste(undefined);
    if(!data||sync()!==data.original||data.anchor!==inner.current?.captureSelection().head||data.selection!==inner.current.selectedText()){
      onError(t("插入点已变化，请重新粘贴。","The insertion point changed. Paste again."));return;
    }
    inner.current?.pasteWeb?.(data.plain,keep?data.html:undefined);
  }
  useEffect(()=>{setWebPaste(undefined);setObject(undefined);setSelected(false)},[mode,path]);
  useEffect(()=>{
    const menu=pasteMenu.current;
    if(!webPaste||!menu)return;
    menu.querySelector("button")?.focus({preventScroll:true});
    return dismissOnOutside(event=>event.composedPath().includes(menu),()=>setWebPaste(undefined));
  },[webPaste]);
  function showTools(mode:OpenTools["mode"],wiki=false){
    try{
      const captured=captureInsertion(undefined,wiki)
      const revision=doc.revision
      setInsertOpen(false)
      setTools({...captured,mode,replace:(next:string)=>{
        if(!inner.current||inner.current.isComposing?.()||sync()!==captured.content||doc.revision!==revision)
          throw Error(t("笔记已变化，请重新核对。","The note changed. Review the reference again."))
        applyMindChange(captured.content,next)
      }})
    }catch(e){onError(String(e))}
  }

  const canvasOnly = hasPreview && mode === "mindmap" && (standaloneMap || kind === "mermaid");
  return (
    <div
      data-map-canvas={canvasOnly || undefined}
      ref={editorRoot}
      data-compact-tools={compactTools}
      className={`document-editor ${hasPreview ? "has-preview" : ""}`}
      onKeyDownCapture={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        const target = event.target as HTMLElement;
        if(event.key==="[" && !event.repeat && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !isImeEvent(event.nativeEvent)
           && kind==="markdown" && noteSpace && !standaloneMap && !target.closest("code,pre") && target.closest(".ProseMirror,.cm-content") && inner.current?.wikiTrigger?.()){
          event.preventDefault();event.stopPropagation();showTools("link",true);return
        }
        if (object && actualVisual && event.altKey && event.key==="F10" && !isImeEvent(event.nativeEvent)) {
          const control=event.currentTarget.querySelector<HTMLElement>(".ed-context summary,button.ed-context");
          if(control){event.preventDefault();event.stopPropagation();control.focus();control.click();}
          return;
        }
        if((event.metaKey||event.ctrlKey)&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==="f"&&!isImeEvent(event.nativeEvent)&&!canvasOnly){
          event.preventDefault();event.stopPropagation();openFind();return
        }
        if(webPaste&&!isImeEvent(event.nativeEvent)&&event.key==="Escape"){
          event.preventDefault();event.stopPropagation();setWebPaste(undefined);inner.current?.focus();return;
        }
        if (
          insertOpen &&
          !isImeEvent(event.nativeEvent) &&
          ["Escape", "Tab", "ArrowDown", "ArrowUp"].includes(event.key)
        ) {
          if (event.key !== "Tab") event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape" || event.key === "Tab") {
            setInsertOpen(false);
            insertButton.current?.focus();
          } else {
            const items = Array.from(
              insertRoot.current?.querySelectorAll<HTMLButtonElement>(
                '[role="menuitem"]:not(:disabled)',
              ) ?? [],
            );
            const index = items.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            const up = event.key === "ArrowUp";
            items[
              index < 0
                ? up
                  ? items.length - 1
                  : 0
                : (index + (up ? -1 : 1) + items.length) % items.length
            ]?.focus();
          }
          return;
        }
        if (event.key === "/") setInsertOpen(false);
        if (
          (target.matches("input,textarea,select") &&
            !target.hasAttribute("data-document-editor")) ||
          isImeEvent(event.nativeEvent)
        )
          return;
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "z"
        ) {
          event.preventDefault();
          event.stopPropagation();
          event.nativeEvent.stopImmediatePropagation();
          event.shiftKey ? redo() : undo();
        }
      }}
    >
      {imageStatus}
      {canImage&&<input type="file" hidden ref={imagePicker} accept="image/png,image/jpeg,image/webp"
        onChange={e=>{
          const file=e.target.files?.[0], captured=imageInsertion.current;
          e.target.value="";
          imageInsertion.current=undefined;
          if(!file||!captured)return;
          void addImage(captured, async()=>file);
        }}/>}
      {picture&&<PictureDialog path={path} documentId={noteSpace?.current.id} initial={picture.initial} markdown={picture.original}
        close={()=>setPicture(undefined)} save={next=>{
          if(!inner.current?.editPicture||picture.original!==sync())throw Error(t("原文已变化，请重新选择图片。","Note changed. Select the image again."));
          inner.current.editPicture(picture.initial,next);
        }}/>}
      {tools&&noteSpace&&<NoteTools space={noteSpace} draft={tools} onClose={()=>setTools(undefined)}/>}
      <div className="editor-tools" data-writing-tools={kind==="markdown"&&!standaloneMap&&!canvasOnly} role="group" aria-label={msg("编辑操作")}>
        <div className="history-tools" role="group" aria-label={msg("历史操作")}>
          <button
            onClick={undo}
            disabled={!doc.canUndo}
            title={msg("撤销 · ⌘Z")}
            aria-label={msg("撤销")}
          >
            <Undo2 size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            onClick={redo}
            disabled={!doc.canRedo}
            title={msg("重做 · ⇧⌘Z")}
            aria-label={msg("重做")}
          >
            <Redo2 size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <div
          ref={formattingHost}
          className="formatting-host milkdown"
          hidden={!actualVisual}
          role="toolbar"
          aria-label={msg("文字格式")}
        />
        {kind === "markdown" && !standaloneMap && (
          <>
            {!actualVisual && !canvasOnly && <SourceTools run={runCommand}/>}
            {object && actualVisual && <ObjectTools object={object} run={a=>inner.current?.editTable?.(a)}
              image={initial=>setPicture({initial,original:sync()})}/>}
            {rewriteSelection&&selected&&!object&&<button type="button" className="ed-context"
              aria-label={t("改写选段","Rewrite selection")} title={t("预览选段改写","Preview rewrite")}
              onMouseDown={e=>e.preventDefault()}
              onClick={()=>{const part=inner.current?.selectedText().trim();if(part)rewriteSelection(part)}}>
              <Sparkles size={15}/><span className="toolbar-label">{t("改写","Rewrite")}</span>
            </button>}
            <button
              className={outline ? "selected" : ""}
              onClick={() => setOutline(!outline)}
              aria-label={msg("文档大纲")}
              aria-pressed={outline}
              title={msg("文档大纲")}
            >
              <ListTree size={17} strokeWidth={1.75} aria-hidden="true" />
              <span className="toolbar-label">{msg("大纲")}</span>
            </button>
            {noteSpace&&<button aria-label={t("笔记关联","Note connections")} title={t("输入 [[ 插入链接、引用资料、查看反链或生成脑图","Insert a link, view references or create a map")} onMouseDown={e=>e.preventDefault()} onClick={()=>showTools("link")}>
              <BookOpen size={17} strokeWidth={1.75}/><span className="toolbar-label">{t("关联","Links")}</span>
            </button>}
            {!canvasOnly&&<WritingMenu root={editorRoot} find={openFind}/>}
            {canvasOnly && <span className="tools-spacer" />}
            <div
              className="insert-control"
              ref={insertRoot}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                  setInsertOpen(false);
              }}
            >
              <button
                ref={insertButton}
                type="button"
                aria-haspopup="menu"
                aria-expanded={insertOpen}
                aria-controls={insertOpen ? insertMenuId : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onKeyDown={(event) => {
                  if (
                    insertOpen ||
                    isImeEvent(event.nativeEvent) ||
                    !["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)
                  )
                    return;
                  event.preventDefault();
                  pendingInsertFocus.current =
                    event.key === "ArrowUp" ? "last" : "first";
                  inner.current?.closeMenus();
                  setInsertOpen(true);
                }}
                onClick={() => {
                  inner.current?.closeMenus();
                  setInsertOpen(!insertOpen);
                }}
              >
                <Plus size={16} strokeWidth={1.8} />
                {msg("插入")}
                <ChevronDown size={14} strokeWidth={1.8} />
              </button>
              {insertOpen && (
                <div
                  className="insert-menu"
                  id={insertMenuId}
                  role="menu"
                  aria-label={msg("插入内容")}
                >
                  {noteSpace&&<button type="button" role="menuitem" tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>showTools("map")}><GitBranch size={15}/>{t("从文章生成脑图","Create map from note")}</button>}
                  {insertCommands.filter(c=>actualVisual||c.id!=="clear").map((command) => (
                    <button
                      key={command.id}
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        runCommand(command.id);
                      }}
                    >
                      <command.Icon size={15} />
                      {command.label}
                    </button>
                  ))}
                  <span>{msg("空段输入 / 也可插入")}</span>
                </div>
              )}
            </div>
          </>
        )}
        {kind === "mermaid" && (!canvasOnly || !isMermaidMindmap(doc.content)) && (
          <select
            aria-label={msg("替换为图表模板（可撤销）")}
            value=""
            onChange={(e) => {
              const template = diagramTemplates[e.target.value];
              if (template) {
                sync();
                apply(doc.content, template);
              }
            }}
          >
            <option value="">{msg("替换为模板（可撤销）")}</option>
            {Object.keys(diagramTemplates).map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        )}
        {webPaste && <div ref={pasteMenu} className="ed-paste" role="group" aria-label={t("粘贴选项","Paste options")}
            onMouseDown={e=>e.preventDefault()}>
          <ClipboardPaste size={16}/>
          {webPaste.hasImages&&<small>{t("跳过外部图片","Remote images skipped")}</small>}
          <button type="button" onClick={()=>pasteAs(true)}>{t("保留结构","Keep formatting")}</button>
          <button type="button" onClick={()=>pasteAs(false)}>{t("纯文本","Plain text")}</button>
          <button type="button" onClick={()=>{setWebPaste(undefined);inner.current?.focus()}}>{t("取消","Cancel")}</button>
        </div>}
      </div>
      {noteSpace&&kind==="markdown"&&!standaloneMap&&!previewTooLarge&&doc.content.includes("inkstone-source:v2/")&&
        <SourceUpdates space={noteSpace} content={doc.content} review={()=>showTools("review")}/>}
      {find!==undefined&&<FindPanel text={doc.content} seed={find} apply={apply} select={reveal} close={()=>{setFind(undefined);inner.current?.focus()}}/>}
      {!visualAllowed && !longNote && mode === "visual" && (
        <div className="preview-help">
          {msg("此内容保留源码编辑与实时预览，避免转换损失。")}
        </div>
      )}
      {previewTooLarge && !longNote && mode !== "source" && (
        <div className="preview-help">
          {msg("文档超过 300 KB，已保留源码编辑以保持流畅；请精简后预览。")}
        </div>
      )}
      <div className="editor-panes">
        {outline && kind === "markdown" && (
          <SectionList titles={headings} text={doc.content} apply={apply} jump={locate}/>
        )}
        <div
          id={sourcePaneId}
          onPasteCapture={(event)=>{
            if(standaloneMap||kind!=="markdown"||event.defaultPrevented||!(event.target as HTMLElement).closest(".ProseMirror,.cm-content"))return
            const clipboard=event.clipboardData
            const file=clipboard.files?.[0];
            if(canImage && file && /^image\//i.test(file.type)){
              event.preventDefault();event.stopPropagation();
              if(clipboard.files.length!==1 || !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
                onError(t("一次请粘贴一张 PNG、JPEG 或 WebP 图片。","Paste one PNG, JPEG or WebP at a time."));return;
              }
              try{void addImage(captureInsertion(),async()=>file)}catch(e){onError(String(e))}
              return;
            }
            const plain=clipboard.getData("text/plain");
            const gridPaste=/[\t\n]/.test(plain.replace(/\r?\n$/,"")) && ((event.target as HTMLElement).closest("td,th")||object?.kind==="table");
            const web=!gridPaste&&actualVisual&&plain.trim()&&structuredPaste(clipboard.getData("text/html"));
            if(web&&inner.current&&!(event.target as HTMLElement).closest("pre,code,textarea,input")){
              event.preventDefault();event.stopPropagation();
              setWebPaste({...web,plain,original:sync(),anchor:inner.current.captureSelection().head,selection:inner.current.selectedText()});
              return;
            }
          }}
          className="editor-source-pane"
          style={canvasOnly ? { display: "none" } : hasPreview ? { flex: `${ratio} 1 0px` } : undefined}
        >
          <TextEditor
            handleRef={inner}
            toolbarHost={formattingHost}
            viewKey={viewKey}
            content={doc.content}
            externalRevision={externalRevision}
            path={path}
            mode={actualVisual ? "visual" : "source"}
            line={jump ?? line}
            session={doc}
            onRange={has=>{setSelected(has);onRange?.(has)}}
            pickImage={canImage?pickImage:undefined}
            uploadImage={canImage ? file=>pasteNoteImagePath(noteSpace?.current.id,file,path) : undefined}
            onObject={setObject}
            onPosition={onPosition}
            onOpenDoc={onOpenDoc}
            onOpenTask={onOpenTask}
            onOpenAnswerSource={onOpenAnswerSource}
            onChange={(value, structure) => {
              if (
                doc.commit(
                  value,
                  structure ? "structure" : actualVisual ? "visual" : "source",
                )
              )
                publish();
            }}
            onError={onError}
          />
        </div>
        {hasPreview && (
          <>
            {!canvasOnly && <div
              className="split-divider"
              role="separator"
              tabIndex={0}
              aria-label={msg("编辑与预览宽度")}
              aria-orientation="vertical"
              aria-controls={sourcePaneId}
              aria-valuemin={25}
              aria-valuemax={75}
              aria-valuenow={ratio}
              aria-valuetext={`编辑区 ${ratio}%`}
              onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) return;
                const divider = event.currentTarget;
                const source = divider.previousElementSibling!;
                const preview = divider.nextElementSibling!;
                resizeStart.current = {
                  x: event.clientX,
                  ratio,
                  paneWidth:
                    source.getBoundingClientRect().width +
                    preview.getBoundingClientRect().width,
                };
                divider.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId))
                  return;
                const start = resizeStart.current;
                if (start.paneWidth)
                  resizeSplit(
                    start.ratio +
                      ((event.clientX - start.x) * 100) / start.paneWidth,
                  );
              }}
              onKeyDown={(event) => {
                const next = {
                  ArrowLeft: ratio - 5,
                  ArrowRight: ratio + 5,
                  Home: 25,
                  End: 75,
                }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                resizeSplit(next);
              }}
            />}
            <div
              className="editor-preview-pane"
              style={{ flex: `${100 - ratio} 1 0px` }}
            >
              {longNote?<ChapterPane sectionIndex={sectionIndex} text={doc.content} path={path} onError={onError} select={reveal} position={()=>inner.current?.capturePosition()?.selection??0} apply={apply}/>:(standaloneMap || (kind === "mermaid" && isMermaidMindmap(doc.content)) || (mode === "mindmap" && kind === "markdown")) ? (
                <StandaloneMindmap
                  noteSpace={standaloneMap?noteSpace:undefined}
                  title={fileTitle.replace(/\.mindmap( 副本\d+)?\.md$/i, "$1")}
                  viewKey={viewKey}
                  source={doc.content}
                  format={kind === "mermaid" ? "mermaid" : "markdown"}
                  onOpenSource={onOpenSource}
                  onApply={applyMindChange}
                  onLocate={mode === "mindmap" && !standaloneMap && kind === "markdown" ? locate : undefined}
                  onError={onError}
                  onHistory={(back) => back ? undo() : redo()}
                />
              ) : kind === "json" ? (
                <JsonTree
                  viewKey={`${viewKey}:document`}
                  source={doc.content}
                  onApply={apply}
                  onLocate={locate}
                />
              ) : kind === "mermaid" ? (
                <Graph
                  canvas={canvasOnly}
                  kind="mermaid"
                  source={doc.content}
                  onError={onError}
                  onLocate={locate}
                />
              ) : kind === "text" ? (
                <pre className="plain-preview">{doc.content}</pre>
              ) : (
                <Markdown
                  viewKey={viewKey}
                  source={doc.content}
                  path={path}
                  onApply={apply}
                  onLocate={locate}
                  onError={onError}
                  onOpenDoc={onOpenDoc}
                  onOpenTask={onOpenTask}
                  onOpenAnswerSource={onOpenAnswerSource}
                />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
