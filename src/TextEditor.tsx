import { patchSource, sourceReconciler,toView,toSource } from "./rich/sourceRevision";
import { segmented } from "./rich/sections";
import { boardCardId } from "./board/outline";
import { msg, translate } from "./i18n";
import { isImeEvent } from "./platform/ime";
import {
  useEffect,
  useRef,
  useImperativeHandle,
  useState,
  type Ref,
  type RefObject,
} from "react";
import { EditorState } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  drawSelection,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  search,
  searchKeymap,
  highlightSelectionMatches,
} from "@codemirror/search";
import { markdown } from "@codemirror/lang-markdown";
import { json } from "@codemirror/lang-json";
import {
  syntaxTree,
  foldGutter,
  bracketMatching,
  HighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { linter } from "@codemirror/lint";
import { jsonParseLinter } from "@codemirror/lang-json";
import type { EditorPosition } from "./document/editorSession";
import type { DocumentSession } from "./session";
import { Crepe } from "@milkdown/crepe";
import { Decoration,DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { commandsCtx, editorViewCtx, parserCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { linkAttr } from "@milkdown/kit/preset/commonmark";
import { invoke } from "@tauri-apps/api/core";
import { trackSourceSelection, scanTrackedTasks, readTaskMarker } from "./content/tasks";
import { configureTrackedTasks, taskClipboardPlugin } from "./rich/trackedTasks";
import { taskRowsPlugin } from "./rich/taskRows";
import { commentBlockSchema, commentBlocks, commentDeletion, configureInlineComments } from "./rich/comments";
import { formulaInput, formulaParser, formulaSchema, formulaView, type FormulaEdit } from "./rich/formulas";
import {captureTable,tableEditing,type TableReview} from "./rich/tableEditing";
import {TableReviewDialog} from "./rich/TableReviewDialog";
import "./rich/tableEditing.css";
import FormulaDialog from "./rich/FormulaDialog";
import { safeInlineBreaks } from "./rich/breaks";
import {
  commandIcon,
  hideCrepeMenu,
  insertCommands,
  insertSource,
  runInsertCommand,
} from "./rich/commands";
import { sourceFormat } from "./rich/sourceFormat";
import {currentObject, editTable,editPicture, keepImageDescription, type Picture,type TableAction,type EditorObject} from "./rich/objectCommands";
import { RichMarkdownAdapter } from "./rich/markdown";
import {
  NodeSelection,
  TextSelection,
  Plugin,
} from "@milkdown/kit/prose/state";
import { $prose } from "@milkdown/kit/utils";
import { sourceFromVisual, visualFromSource } from "./rich/positions";
import { insertMarkdownDocument } from "./rich/insertMarkdown";
import { revealTextPosition } from "./rich/navigation";
import { enhanceFormattingToolbar, formattingIcons, clearIcon } from "./rich/toolbar";
import {
  identityPlugin,
  rememberVisualBlockIdentities,
  restoreBlockIdentity,
} from "./rich/identity";
import { decodeLocalImageUrl } from "./content/urls";
import {
  parseAnswerSourceUrl,
  usesAnswerSourceProtocol,
  type AnswerSourceLink,
} from "./content/answerSourceLink";
import { contentBlockPlugin, revealSourceEvent } from "./rich/plugin";
import { revealAfterLayout } from "./rich/reveal";
import {
  blockSource,
  insertBlock as insertRichBlock,
  type BlockKind,
} from "./rich/blocks";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";

const sourceHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "var(--ui-accent)", fontWeight: "700" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.keyword, tags.propertyName], color: "var(--ui-code-keyword)" },
  {
    tag: [tags.string, tags.regexp, tags.monospace],
    color: "var(--ui-code-string)",
  },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom],
    color: "var(--ui-code-value)",
  },
  { tag: [tags.link, tags.url], color: "var(--ui-code-link)" },
  { tag: [tags.comment, tags.quote, tags.meta], color: "var(--ui-muted)" },
  { tag: tags.invalid, color: "var(--ui-code-invalid)" },
]);

export interface EditorHandle {
  focus: () => void;
  capturePosition: () => EditorPosition | undefined;
  revealRange?: (start:number,end:number)=>void;
  selectedText: () => string;
  restorePosition: (position: EditorPosition) => void;
  getContent: () => string;
  isComposing?: () => boolean;
  insertBlock: (kind: BlockKind, calendarView?: "agenda" | "month") => void;
  runInsertCommand: (id: string) => void;
  editTable?: (action:TableAction) => void;
  editPicture?: (before:Picture,after:Picture) => void;
  pasteWeb?: (text:string, html?:string)=>void;
  closeMenus: () => void;
  wikiTrigger?: () => boolean;
  captureSelection: (point?: {x:number;y:number}) => { mode: "visual" | "source"; head: number };
  insertMarkdown: (
    text: string,
    target: { mode: "visual" | "source"; head: number; wiki?:boolean },
  ) => void;
}
interface Props {
  handleRef?: Ref<EditorHandle>;
  toolbarHost?: RefObject<HTMLDivElement | null>;
  content: string;
  externalRevision?: number;
  mode: "source" | "visual";
  path: string;
  viewKey?: string;
  line?: number;
  onChange: (value: string, structure?: boolean) => void;
  onError: (error: string) => void;
  session?: DocumentSession;
  onPosition?: (selection: number, scroll: number) => void;
  onRange?: (selected: boolean) => void;
  pickImage?: () => void;
  uploadImage?: (file:File) => Promise<string>;
  onObject?: (object?:EditorObject)=>void;
  onOpenDoc?: (path: string,boardCard?:string) => void;
  onOpenTask?: (id: string) => void;
  onOpenAnswerSource?: (source: AnswerSourceLink) => void;
}
export default function TextEditor({
  content,
  externalRevision,
  mode,
  path,
  viewKey = path,
  line,
  onChange,
  onError,
  handleRef,
  toolbarHost,
  session,
  onPosition,
  onRange,
  pickImage,onObject,uploadImage,
  onOpenDoc,
  onOpenTask,
  onOpenAnswerSource,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const visual = useRef<Crepe | null>(null);
  const [tableReview, setTableReview] = useState<TableReview>();
  useEffect(() => {setTableReview(undefined)}, [mode,viewKey]);
  const [formulaEdit, setFormulaEdit] = useState<FormulaEdit>();
  useEffect(() => { setFormulaEdit(undefined); }, [mode, viewKey]);
  const [readyVersion, setReadyVersion] = useState(0);
  const latest = useRef({
    content,
    onPosition,
    onRange,
    pickImage,onObject,uploadImage,
    onError,
    onOpenDoc,
    onOpenAnswerSource,
    onOpenTask,
  });
  latest.current = {
    content,
    onPosition,
    onRange,
    pickImage,onObject,uploadImage,
    onError,
    onOpenDoc,
    onOpenAnswerSource,
    onOpenTask,
  };
  const applying = useRef(false);
  const inputKey = externalRevision ?? content;
  const appliedKey = useRef(inputKey);
  const lastPublished = useRef<string | null>(null);
  const adapter = useRef<RichMarkdownAdapter | null>(null);
  const callback = useRef(onChange);
  const source = useRef<EditorView | null>(null);
  const sourceText=useRef(content);
  const visualBaselines=useRef(new WeakMap<ProseNode,string>());
  const pendingFocus = useRef<Element | null>(null);
  const beforeComposition = useRef<string | null>(null);
  const readCurrent = useRef<() => string>(() => content);
  useImperativeHandle(
    handleRef,
    () => ({
      isComposing: () => beforeComposition.current !== null,
      getContent: () => beforeComposition.current ?? readCurrent.current(),
      focus: () => {
        if (source.current) source.current.focus();
        else if (visual.current?.editor.status === "Created")
          visual.current.editor.action((ctx) => ctx.get(editorViewCtx).focus());
        else pendingFocus.current = document.activeElement;
      },
      capturePosition: () => {
        if (source.current) {
          const { anchor, head } = source.current.state.selection.main;
          return { selection: toSource(sourceText.current,head), anchor: toSource(sourceText.current,anchor), scroll: source.current.scrollDOM.scrollTop };
        }
        if (visual.current?.editor.status === "Created")
          return visual.current.editor.action((ctx) => {
            const { doc, selection } = ctx.get(editorViewCtx).state;
            const head = selection instanceof NodeSelection ? selection.from + 1 : selection.head;
            const markdown = readCurrent.current();
            return {
              selection: sourceFromVisual(doc, head, markdown),
              ...(!selection.empty && selection instanceof TextSelection ? {anchor:sourceFromVisual(doc,selection.anchor,markdown)} : {}),
              visual: { anchor: selection.anchor, head },
              scroll: root.current?.scrollTop ?? 0,
            };
          });
      },
      revealRange:(start,end)=>{
        const code=source.current;
        if(code) {
          const anchor=toView(sourceText.current,start),head=toView(sourceText.current,end);
          if(head<=code.state.doc.length)code.dispatch({selection:{anchor,head},effects:EditorView.scrollIntoView(anchor,{y:"center"})});
        } else if(visual.current?.editor.status==="Created"){
          visual.current.editor.action(ctx=>{
            const view=ctx.get(editorViewCtx),doc=view.state.doc;
            const raw=readCurrent.current();
            const a=visualFromSource(doc,start,raw),b=visualFromSource(doc,end,raw);
            view.dispatch(view.state.tr.setSelection(TextSelection.between(doc.resolve(a),doc.resolve(b))).scrollIntoView());
          });
        }
      },
      selectedText: () => {
        const code = source.current;
        if (code) {
          const range = code.state.selection.main;
          return code.state.sliceDoc(range.from, range.to);
        }
        if (visual.current?.editor.status === "Created")
          return visual.current.editor.action(ctx => {
            const { doc, selection } = ctx.get(editorViewCtx).state;
            return doc.textBetween(selection.from, selection.to, "\n");
          });
        return "";
      },
      restorePosition: position => {
        const code = source.current;
        if (code) {
          const clamp = (offset: number) => Math.max(0, Math.min(code.state.doc.length, toView(sourceText.current,offset)));
          code.dispatch({selection: {anchor: clamp(position.anchor ?? position.selection), head: clamp(position.selection)}});
          code.focus();
          code.scrollDOM.scrollTop = position.scroll;
        } else if (visual.current?.editor.status === "Created") {
          visual.current.editor.action(ctx => {
            const view = ctx.get(editorViewCtx);
            const range = position.visual;
            if (range && (range.anchor !== view.state.selection.anchor || range.head !== view.state.selection.head)) {
              const doc = view.state.doc;
              const size = doc.content.size;
              view.dispatch(view.state.tr.setSelection(TextSelection.between(
                doc.resolve(Math.min(size, range.anchor)), doc.resolve(Math.min(size, range.head)),
              )));
            }
            view.focus();
            if (root.current) root.current.scrollTop = position.scroll;
          });
        }
      },
      wikiTrigger: () => {
        if(visual.current?.editor.status==="Created")return visual.current.editor.action(ctx=>{
          const view=ctx.get(editorViewCtx),{empty,$head}=view.state.selection;
          return empty&&!view.composing&&$head.parent.type.name==="paragraph"&&
            !$head.marks().some(m=>m.type.spec.code||m.type.name==="link")&&
            $head.parent.textBetween(Math.max(0,$head.parentOffset-1),$head.parentOffset)==="[";
        });
        const view=source.current;
        if(!view||view.composing||view.state.selection.ranges.length!==1)return false;
        const {head,empty}=view.state.selection.main;
        if(!empty||head<1||view.state.sliceDoc(head-1,head)!=="[")return false;
        let node=syntaxTree(view.state).resolveInner(head-1,1);
        for(;;){
          if(/Code|HTML/.test(node.name))return false;
          if(!node.parent)return true;
          node=node.parent;
        }
      },
      captureSelection: (point) => {
        if (visual.current?.editor.status === "Created")
          return visual.current.editor.action((ctx) => ({
            mode: "visual" as const,
            head: (point && ctx.get(editorViewCtx).posAtCoords({left:point.x,top:point.y})?.pos) ?? ctx.get(editorViewCtx).state.selection.head,
          }));
        if (source.current)
          return {
            mode: "source",
            head: (point && source.current.posAtCoords(point)) ?? source.current.state.selection.main.head,
          };
        throw Error("编辑器尚未就绪，请稍后再试。");
      },
      insertMarkdown: (text, target) => {
        if (
          target.mode === "visual" &&
          visual.current?.editor.status === "Created"
        ) {
          publishStructure.current(false);
          applying.current = true;
          try {
            visual.current.editor.action((ctx) => {
              const view = ctx.get(editorViewCtx);
              if (view.composing) throw Error("请先完成当前输入。");
              const parsed = ctx.get(parserCtx)(
                adapter.current!.prepare(text, "fragment"),
              );
              if (!parsed)
                throw Error("回答内容无法转换，请复制 Markdown 后检查。");
              insertMarkdownDocument(view, parsed, target.head,target.wiki);
              view.focus();
              requestAnimationFrame(() => {
                if (view.dom.isConnected) view.focus();
              });
            });
          } finally {
            applying.current = false;
          }
          publishStructure.current(true);
        } else if (target.mode === "source" && source.current) {
          const view = source.current,
            head = Math.min(target.head, view.state.doc.length);
          applying.current = true;
          try {
            const from=target.wiki?head-1:head;
            if(target.wiki&&view.state.sliceDoc(from,head)!=="[")throw Error("请重新选择插入点。");
            const insert=target.wiki&&!text.includes("\n")?text:"\n\n"+text+"\n\n";
            view.dispatch({
              changes: { from,to:head,insert },
              selection: { anchor: from+toView(insert,insert.length) },
            });
          } finally {
            applying.current = false;
          }
          callback.current(sourceText.current, true);
          view.focus();
        } else throw Error("编辑模式已变化，请重新选择插入位置。");
      },
      editTable: action => {
        if (visual.current?.editor.status!=="Created")return;
        publishStructure.current(false);
        visual.current.editor.action(ctx=>{
          if(action==="batch-col"||action==="batch-row")setTableReview(captureTable(ctx.get(editorViewCtx),action==="batch-col"?"column":"row"));
          else editTable(ctx,action);
        });
        publishStructure.current(true);
      },
      editPicture: (before,after) => {
        if (visual.current?.editor.status!=="Created") throw Error(translate("请重新选择图片。","Select the image again."));
        publishStructure.current(false);
        visual.current.editor.action(ctx=>editPicture(ctx,before,after));
        publishStructure.current(true);
      },
      pasteWeb: (text,html) => {
        if(visual.current?.editor.status!=="Created")return;
        publishStructure.current(false);
        visual.current.editor.action(ctx=>{
          const view=ctx.get(editorViewCtx);
          if(view.composing)return;
          if(html)view.pasteHTML(html);
          else view.pasteText(text);
          view.focus();
        });
        publishStructure.current(true);
      },
      closeMenus: () => {
        if (visual.current?.editor.status === "Created")
          visual.current.editor.action(hideCrepeMenu);
      },
      runInsertCommand: (id) => {
        if (visual.current?.editor.status === "Created") {
          publishStructure.current(false);
          visual.current.editor.action((ctx) => {
            if(ctx.get(editorViewCtx).composing)return;
            hideCrepeMenu(ctx);
            runInsertCommand(
              ctx,
              id,
              ctx.get(editorViewCtx).state.selection.$from.parent
                .textContent === "/",
            );
          });
          publishStructure.current(true);
        } else if (source.current) {
          const view = source.current,
            sel = view.state.selection.main;
          try {
          if(view.composing)return;
          const format=sourceFormat(id,view.state.doc.toString(),sel.from,sel.to);
          const change = format ?? (id === "tracked-task"
            ? trackSourceSelection(view.state.doc.toString(), sel.from, sel.to, translate("新任务","New task"))
            : {from:id==="code"?sel.from:sel.to, to:sel.to, insert:"\n\n"+insertSource(id, view.state.sliceDoc(sel.from, sel.to))+"\n\n"});
          applying.current=true;
          try{
            view.dispatch({changes:change, selection: format ? {anchor:format.anchor,head:format.head} : {anchor: change.from + change.insert.length}});
          }finally{applying.current=false;}
          const value=sourceText.current;
          lastPublished.current=value;
          callback.current(value,true);
          view.focus();
          } catch(error) {
            latest.current.onError(String(error));
          }
        }
      },
      insertBlock: (kind, calendarView = "agenda") => {
        if (visual.current?.editor.status === "Created") {
          publishStructure.current(false);
          visual.current.editor.action((ctx) =>
            insertRichBlock(ctx.get(editorViewCtx), kind, calendarView),
          );
          publishStructure.current(true);
        } else if (source.current) {
          const view = source.current,
            sel = view.state.selection.main;
          const text =
            "\n\n```" +
            kind +
            "\n" +
            blockSource(kind, calendarView) +
            "\n```\n\n";
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: text },
            selection: { anchor: sel.from + text.length },
          });
          view.focus();
        }
      },
    }),
    [],
  );
  callback.current = onChange;
  const publishStructure = useRef<(structure: boolean) => void>(() => {});
  useEffect(() => {
    if (!root.current) return;
    appliedKey.current = inputKey;
    lastPublished.current = content;
    // Keep the browser-owned composing range intact until the IME commits.
    const surface = root.current;
    let composing = false;
    let commitTimer: ReturnType<typeof setTimeout>;
    let publishCommittedText = () => {};
    const startComposition = () => {
      clearTimeout(commitTimer);
      beforeComposition.current ??= readCurrent.current();
      composing = true;
    };
    const endComposition = () => {
      beforeComposition.current = null;
      clearTimeout(commitTimer);
      commitTimer = setTimeout(() => {
        composing = false;
        publishCommittedText();
      }, 0);
    };
    surface.addEventListener("compositionstart", startComposition, true);
    surface.addEventListener("compositionend", endComposition, true);
    const stopComposition = () => {
      beforeComposition.current = null;
      clearTimeout(commitTimer);
      surface.removeEventListener("compositionstart", startComposition, true);
      surface.removeEventListener("compositionend", endComposition, true);
    };
    const publish = (value: string, structure?: boolean) => {
      // A delayed React echo must not replace newer text or reset the caret.
      lastPublished.current = value;
      callback.current(value, structure);
    };
    if (mode === "source") {
      sourceText.current=content;
      const eol=content.match(/\r\n|\n|\r/)?.[0]??"\n";
      const large=segmented(content);
      let flush:ReturnType<typeof setTimeout>|undefined;
      const view = new EditorView({
        parent: root.current,
        state: EditorState.create({
          doc: content,
          extensions: [
            EditorView.contentAttributes.of({
              "aria-label": msg("文档源码"),
              spellcheck: "false",
            }),
            EditorView.domEventHandlers({
              scroll: (_event, view) => {
                if (session) session.scrollTop = view.scrollDOM.scrollTop;
                latest.current.onPosition?.(
                  view.state.selection.main.head,
                  view.scrollDOM.scrollTop,
                );
              },
            }),
            lineNumbers(),
            history(),
            drawSelection(),
            highlightActiveLine(),
            highlightSelectionMatches(),
            search({ top: true }),
            keymap.of([
              ...defaultKeymap,
              ...historyKeymap,
              ...searchKeymap,
              indentWithTab,
            ]),
            foldGutter(),
            bracketMatching(),
            syntaxHighlighting(sourceHighlight),
            ...(large?[]:/\.json$/i.test(path)
              ? [json(), linter(jsonParseLinter())]
              : /\.(txt|mmd)$/i.test(path)
                ? []
                : [markdown()]),
            EditorView.lineWrapping,
            EditorView.updateListener.of((update) => {
              if(update.docChanged){
                sourceText.current=patchSource(sourceText.current,update.changes,eol);
                clearTimeout(flush);
                if(!applying.current&&!composing){
                  if(large)flush=setTimeout(()=>{if(!composing)publishCommittedText()},120);
                  else publish(sourceText.current);
                }
                if(!applying.current && surface.closest('[data-typewriter="true"]')){
                  requestAnimationFrame(()=>{if(source.current===update.view&&!composing)update.view.dispatch({effects:EditorView.scrollIntoView(update.view.state.selection.main.head,{y:"center"})})});
                }
              }
              if (update.selectionSet || update.docChanged) {
                latest.current.onRange?.(!update.state.selection.main.empty);
                if (session) {
                  session.selection = update.state.selection.main.head;
                  session.selectionAnchor = update.state.selection.main.anchor;
                }
                latest.current.onPosition?.(
                  update.state.selection.main.head,
                  view.scrollDOM.scrollTop,
                );
              }
            }),
            EditorView.theme({
              "&": {
                height: "100%",
                fontSize: "14px",
                background: "var(--ui-paper)",
                color: "var(--ui-text)",
              },
              ".cm-scroller": {
                fontFamily: "var(--font-mono)",
                lineHeight: "1.9",
              },
              ".cm-content": { padding: "30px 24px" },
              ".cm-gutters": {
                background: "var(--ui-surface)",
                border: "none",
                color: "var(--ui-muted)",
                paddingRight: "10px",
              },
              ".cm-activeLine": { background: "var(--ui-hover)" },
              ".cm-activeLineGutter": { background: "transparent" },
              "&.cm-focused": { outline: "none" },
              ".cm-cursor": { borderLeftColor: "var(--ui-focus)" },
              ".cm-panels": {
                background: "var(--ui-surface)",
                color: "var(--ui-text)",
              },
              ".cm-textfield, .cm-button": {
                background: "var(--ui-field)",
                borderColor: "var(--ui-control-line)",
                color: "var(--ui-text)",
              },
              ".cm-searchMatch, .cm-selectionMatch": {
                backgroundColor: "var(--ui-warning-surface)",
                outline: "1px solid var(--ui-warning-line)",
              },
              ".cm-searchMatch.cm-searchMatch-selected": {
                outline: "2px solid var(--ui-focus)",
              },
              "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
                background: "var(--ui-selected)",
              },
            }),
          ],
        }),
      });
      source.current = view;
      publishCommittedText = () => {
        const value = sourceText.current;
        if (value !== lastPublished.current) publish(value);
      };
      view.dispatch({
        selection: {
          anchor: Math.min(
            toView(content,session?.selectionAnchor ?? session?.selection ?? 0),
            view.state.doc.length,
          ),
          head: Math.min(toView(content,session?.selection ?? 0), view.state.doc.length),
        },
      });
      if (session?.positionMode === "visual")
        view.dispatch({
          effects: EditorView.scrollIntoView(view.state.selection.main.head, {
            y: "center",
          }),
        });
      else view.scrollDOM.scrollTop = session?.scrollTop ?? 0;
      if (pendingFocus.current === document.activeElement && pendingFocus.current) view.focus();
      pendingFocus.current = null;
      if (session) session.positionMode = "source";
      readCurrent.current = () => sourceText.current;
      return () => {
        clearTimeout(flush);
        if (session) {
          session.selection = toSource(sourceText.current,view.state.selection.main.head);
          session.selectionAnchor = toSource(sourceText.current,view.state.selection.main.anchor);
          session.scrollTop = view.scrollDOM.scrollTop;
          session.positionMode = "source";
        }
        readCurrent.current = () => content;
        stopComposition();
        source.current = null;
        view.destroy();
      };
    }
    const richAdapter = new RichMarkdownAdapter(content);
    adapter.current = richAdapter;
    let cancelled = false;
    let ready = false;
    let cleanupToolbar = () => {};
    let captureVisual = () => {};
    const crepe = new Crepe({
      root: root.current,
      defaultValue: richAdapter.prepare(content),
      features: {
        [Crepe.Feature.Latex]: false,
        [Crepe.Feature.AI]: false,
        [Crepe.Feature.CodeMirror]: false,
        [Crepe.Feature.TopBar]: true,
      },
      featureConfigs: {
        [Crepe.Feature.BlockEdit]: {
          blockHandle: {
            // Nested list indentation moves the text, but the controls stay in the page margin.
            getPosition: ({ active, editorDom }) => {
              const block = active.el.getBoundingClientRect();
              const page = editorDom.getBoundingClientRect();
              const left =
                page.left + parseFloat(getComputedStyle(editorDom).paddingLeft);
              return new DOMRect(left, block.top, 0, block.height);
            },
            getOffset: () => 4,
          },
          buildMenu: (builder) => {
            builder.clear();
            for (const group of ["文本", "列表", "内容块", "插入内容"] as const) {
              const items = builder.addGroup(group, msg(group));
              for (const command of insertCommands.filter(
                (item) => item.group === group,
              )) {
                items.addItem(command.id, {
                  label: command.label,
                  icon: commandIcon(command),
                  onRun: (ctx) => {
                    publishStructure.current(false);
                    runInsertCommand(ctx, command.id, true);
                    publishStructure.current(true);
                  },
                });
              }
            }
          },
          textGroup: {
            label: msg("文本"),
            text: { label: msg("正文") },
            h1: { label: translate("标题 1", "Heading 1") },
            h2: { label: translate("标题 2", "Heading 2") },
            h3: { label: translate("标题 3", "Heading 3") },
            h4: { label: translate("标题 4", "Heading 4") },
            h5: { label: translate("标题 5", "Heading 5") },
            h6: { label: translate("标题 6", "Heading 6") },
            quote: { label: msg("引用") },
            divider: { label: msg("分隔线") },
          },
          listGroup: {
            label: msg("列表"),
            bulletList: { label: msg("无序列表") },
            orderedList: { label: msg("有序列表") },
            taskList: { label: translate("复选清单", "Checklist") },
          },
          advancedGroup: {
            label: msg("内容块"),
            image: { label: msg("本地图片") },
            codeBlock: { label: msg("代码块") },
            table: { label: msg("表格") },
            math: null,
          },
        },
        [Crepe.Feature.TopBar]: {
          ...formattingIcons,
          buildTopBar: (builder) => {
            builder.getGroup("more").addItem("clear", {
              icon: clearIcon, active: () => false,
              onRun: ctx => runInsertCommand(ctx, "clear")
            });
            for (const group of ["more", "insert", "block"]) {
              for (const item of builder.getGroup(group).group.items) {
                if (item.key === "link") continue;
                const id = item.key === "hr" ? "divider" : item.key === "code-block" ? "code" : item.key;
                item.onRun = (ctx) => {
                  if (ctx.get(editorViewCtx).composing) return;
                  if (id === "image" && latest.current.pickImage) return latest.current.pickImage();
                  runInsertCommand(ctx, id);
                };
                if (id === "quote" || id === "code") item.active = ctx => {
                  const { $from } = ctx.get(editorViewCtx).state.selection;
                  for (let d = $from.depth; d > 0; d--) {
                    if ($from.node(d).type.name === (id === "quote" ? "blockquote" : "code_block")) return true;
                  }
                  return false;
                };
              }
            }
            for (const item of builder.getGroup("list").group.items) {
              const name =
                item.key === "bullet-list"
                  ? "bullet_list"
                  : item.key === "ordered-list"
                    ? "ordered_list"
                    : "list_item";
              item.active = (ctx) => {
                const { $from } = ctx.get(editorViewCtx).state.selection;
                for (let depth = $from.depth; depth > 0; depth--) {
                  const node = $from.node(depth);
                  if (
                    node.type.name === name &&
                    (name !== "list_item" ||
                      typeof node.attrs.checked === "boolean")
                  )
                    return true;
                }
                return false;
              };
            }
            const groups = builder
              .build()
              .filter((group) => group.items.length);
            builder.clear();
            for (const group of groups) {
              const next = builder.addGroup(group.key, group.label);
              for (const item of group.items) {
                const {onRun} = item;
                next.addItem(item.key, !onRun ? item : {
                  ...item,
                  onRun: ctx => {
                    if (ctx.get(editorViewCtx).composing) return;
                    publishStructure.current(false);
                    onRun(ctx);
                    publishStructure.current(true);
                  },
                });
              }
            }
          },
          headingOptions: [
            { label: msg("正文"), level: null },
            ...[1, 2, 3, 4, 5, 6].map((level) => ({
              label: translate(`标题 ${level}`, `Heading ${level}`),
              level,
            })),
          ],
        },
        [Crepe.Feature.LinkTooltip]: { inputPlaceholder: "输入链接地址" },
        [Crepe.Feature.CodeMirror]: {
          previewToggleText: (mode) => (mode ? "编辑代码" : "预览代码"),
        },
        [Crepe.Feature.Placeholder]: { text: msg("从一个想法开始…") },
        [Crepe.Feature.ImageBlock]: {
          proxyDomURL: async (url) => {
            try {
              return await invoke<string>("resolve_image", {
                documentPath: path,
                url: decodeLocalImageUrl(url),
              });
            } catch {
              return "";
            }
          },
          onUpload: async (file) => {
            if(latest.current.uploadImage) return latest.current.uploadImage(file);
            throw new Error("请使用工作区内图片的相对路径");
          },
          inlineUploadPlaceholderText: "输入本地图片相对路径",
          blockUploadPlaceholderText: "输入本地图片相对路径",
        },
        [Crepe.Feature.Toolbar]: {
          boldLabel: msg("粗体"),
          italicLabel: msg("斜体"),
          codeLabel: msg("行内代码"),
          linkLabel: msg("链接"),
          strikethroughLabel: msg("删除线"),
        },
      },
    });
    // Keep the browser href sanitized by Milkdown; the app handles this
    // protocol only after a deliberate click inside the editor.
    crepe.editor.config((ctx) => {
      // Use remark's delimiter-aware writers. Crepe's mark handlers wrap the
      // selection in literal stars, which fail beside Chinese punctuation.
      ctx.update(remarkStringifyOptionsCtx, (options) => {
        const handlers = { ...options.handlers };
        delete handlers.strong;
        delete handlers.emphasis;
        return { ...options, handlers };
      });
      ctx.update(linkAttr.key, (previous) => (mark) => {
        const href = String(mark.attrs.href ?? "");
        return {
          ...previous(mark),
          ...(usesAnswerSourceProtocol(href) && href.length <= 400
            ? { "data-answer-source": href }
            : {}),
        };
      });
    });
    crepe.editor.config(configureTrackedTasks);
    crepe.editor.config(keepImageDescription);
    crepe.editor.use($prose(taskClipboardPlugin));
    // Keep GFM spelling, blank lines and CRLF intact when the only edit is a check.
    const checkedSources = new WeakMap<ProseNode, string>();
    crepe.editor.use($prose(() => taskRowsPlugin((doc, id, checked) => {
      const before = readCurrent.current();
      const row = scanTrackedTasks(before).find(task => !task.duplicate && task.id === id);
      if (row) checkedSources.set(doc, before.slice(0, row.checkFrom) + (checked ? "x" : " ") + before.slice(row.checkFrom + 1));
    }, onOpenTask ? id => latest.current.onOpenTask?.(id) : undefined)));
    let lastObject = "";
    crepe.editor.use($prose(()=>tableEditing(setTableReview, msg=>latest.current.onError(msg), structural=>publishStructure.current(structural))));
    crepe.editor.use(safeInlineBreaks);
    crepe.editor.use(formulaParser).use(formulaSchema).use(formulaInput)
      .use(formulaView(setFormulaEdit, (structure) => publishStructure.current(structure)));
    crepe.editor.config(configureInlineComments);
    crepe.editor.use(commentBlocks).use(commentBlockSchema).use(commentDeletion);
    crepe.editor.use($prose(() => identityPlugin(viewKey, content)));
    crepe.editor.use(
      $prose(
        () =>
          new Plugin({
            props:{decorations(state){
              const at=state.selection.$from;
              if(!at.depth||!surface.closest('[data-focus-writing="true"]'))return DecorationSet.empty;
              return DecorationSet.create(state.doc,[Decoration.node(at.before(1),at.after(1),{class:"ed-active-block"})]);
            }},
            view: () => ({
              update(view, previous) {
                if(ready&&!cancelled&&view.state.selection.$from.depth>0){
                  if(previous.doc!==view.state.doc && surface.closest('[data-typewriter="true"]')) {
                    requestAnimationFrame(()=>{
                      if(!surface.isConnected||view.composing||cancelled)return;
                      const box=view.coordsAtPos(view.state.selection.head);
                      surface.scrollTop+=box.top-surface.getBoundingClientRect().top-surface.clientHeight/2;
                    });
                  }
                }
                if(ready&&!cancelled&&latest.current.onObject) {
                  const object=currentObject(view.state);
                  const signature=object?JSON.stringify(object):"";
                  if(signature!==lastObject){
                    lastObject=signature;
                    latest.current.onObject(object);
                  }
                }
                if (ready && !cancelled && view.state.selection.empty !== previous.selection.empty)
                  latest.current.onRange?.(!view.state.selection.empty);
                if (session && ready && !cancelled) {
                  session.visualAnchor = view.state.selection.anchor;
                  session.visualSelection =
                    view.state.selection instanceof NodeSelection
                      ? view.state.selection.from + 1
                      : view.state.selection.head;
                }
              },
            }),
          }),
      ),
    );
    crepe.editor.use(
      contentBlockPlugin(
        (structure) => publishStructure.current(structure),
        viewKey,
        path,
      ),
    );
    visual.current = crepe;
    publishStructure.current = (structure) => {
      if (!ready || cancelled) return;
      const canonical = readCurrent.current();
      crepe.editor.action((ctx) =>
        rememberVisualBlockIdentities(
          viewKey,
          canonical,
          ctx.get(editorViewCtx).state,
        ),
      );
      publish(canonical, structure);
    };
    publishCommittedText = () => {
      if (!ready || cancelled || applying.current || composing) return;
      const value = readCurrent.current();
      if (value !== lastPublished.current) {
        crepe.editor.action((ctx) =>
          rememberVisualBlockIdentities(
            viewKey,
            value,
            ctx.get(editorViewCtx).state,
          ),
        );
        publish(value);
      }
    };
    crepe.on(listener => listener.markdownUpdated(publishCommittedText));
    const creation = crepe
      .create()
      .then(() => {
        const serializedBaseline = richAdapter.serialize(
          crepe.getMarkdown(),
        );
        const baseline = crepe.editor.action(
          (ctx) => ctx.get(editorViewCtx).state.doc,
        );
        // A single input may produce repeated cursor, toolbar and save reads.
        // ProseMirror documents are immutable. Cache only the current revision.
        const reconcile = sourceReconciler(content, serializedBaseline);
        let cachedDoc = baseline, cachedSource = content;
        readCurrent.current = () => {
          const doc = crepe.editor.action(ctx => ctx.get(editorViewCtx).state.doc);
          const specific=visualBaselines.current.get(doc);
          if(specific!==undefined)return specific;
          const checked = checkedSources.get(doc);
          if (checked !== undefined) return checked;
          if (doc === cachedDoc) return cachedSource;
          if (doc.eq(baseline)) return content;
          const next = richAdapter.serialize(crepe.getMarkdown());
          cachedSource = reconcile(next);
          cachedDoc = doc;
          return cachedSource;
        };
        ready = true;
        if (cancelled) return crepe.destroy();
        crepe.editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const head =
            session?.positionMode === "visual"
              ? session.visualSelection
              : visualFromSource(
                  view.state.doc,
                  session?.selection ?? 0,
                  content,
                );
          const anchor =
            session?.positionMode === "visual"
              ? (session.visualAnchor ?? head)
              : visualFromSource(
                  view.state.doc,
                  session?.selectionAnchor ?? session?.selection ?? 0,
                  content,
                );
          const resolved = view.state.doc.resolve(
            Math.max(0, Math.min(head, view.state.doc.content.size)),
          );
          const selection =
            resolved.depth > 0 && resolved.parent.type.name === "code_block"
              ? NodeSelection.create(view.state.doc, resolved.before())
              : TextSelection.create(
                  view.state.doc,
                  TextSelection.near(
                    view.state.doc.resolve(
                      Math.max(
                        0,
                        Math.min(anchor, view.state.doc.content.size),
                      ),
                    ),
                  ).anchor,
                  TextSelection.near(resolved).head,
                );
          view.dispatch(
            view.state.tr
              .setSelection(selection)
              .setMeta("addToHistory", false),
          );
          if (pendingFocus.current === document.activeElement && pendingFocus.current) view.focus();
          pendingFocus.current = null;
          const surface = root.current;
          const previousMode = session?.positionMode;
          requestAnimationFrame(() => {
            if (cancelled || !surface) return;
            if (previousMode === "visual")
              surface.scrollTop = session?.visualScrollTop ?? 0;
            else
              view.dispatch(
                view.state.tr.scrollIntoView().setMeta("addToHistory", false),
              );
          });
          if (session) session.positionMode = "visual";
          captureVisual = () => {
            if (!session || cancelled || crepe.editor.status !== "Created")
              return;
            rememberVisualBlockIdentities(
              viewKey,
              readCurrent.current(),
              view.state,
            );
            session.visualAnchor = view.state.selection.anchor;
            session.selectionAnchor = sourceFromVisual(
              view.state.doc,
              view.state.selection.anchor,
              readCurrent.current(),
              view.state.selection.anchor < view.state.selection.head
                ? "forward"
                : "backward",
            );
            session.visualSelection =
              view.state.selection instanceof NodeSelection
                ? view.state.selection.from + 1
                : view.state.selection.head;
            session.visualScrollTop = surface?.scrollTop ?? 0;
            session.selection = sourceFromVisual(
              view.state.doc,
              view.state.selection instanceof NodeSelection
                ? view.state.selection.from + 1
                : view.state.selection.head,
              readCurrent.current(),
              view.state.selection.head < view.state.selection.anchor
                ? "forward"
                : "backward",
            );
            session.positionMode = "visual";
            latest.current.onPosition?.(
              session.selection,
              session.visualScrollTop,
            );
          };
        });
        setReadyVersion((n) => n + 1);
        const bar =
          root.current?.querySelector<HTMLElement>(".milkdown-top-bar");
        if (bar && toolbarHost?.current) toolbarHost.current.append(bar);
        const toolbar = bar
          ? enhanceFormattingToolbar(bar, (button) => {
              if (button.dataset.formatAction === "link") return;
              requestAnimationFrame(() => {
                if (!cancelled && crepe.editor.status === "Created")
                  crepe.editor.action((ctx) => ctx.get(editorViewCtx).focus());
              });
            })
          : null;
        let openHeadingMenu: HTMLElement | null = null;
        let headingEntryKey: "ArrowUp" | "ArrowDown" | null = null;
        const labelBar = () => {
          toolbar?.refresh();
          const selector = bar?.querySelector<HTMLElement>(
            ".top-bar-heading-button",
          );
          const dropdown = bar?.querySelector<HTMLElement>(
            ".top-bar-heading-dropdown",
          );
          selector?.setAttribute("aria-expanded", String(!!dropdown));
          if (selector && dropdown) {
            const rect = selector.getBoundingClientRect();
            Object.assign(dropdown.style, {
              position: "fixed",
              left: `${rect.left}px`,
              top: `${rect.bottom + 4}px`,
              maxHeight: `${Math.max(100, Math.min(320, window.innerHeight - rect.bottom - 16))}px`,
              overflowY: "auto",
              zIndex: "80",
            });
            // Crepe prevents pointerdown's default focus to retain the editor selection.
            if (dropdown !== openHeadingMenu) {
              const options = dropdown.querySelectorAll<HTMLButtonElement>(
                ".top-bar-heading-option",
              );
              for (const option of options) option.tabIndex = -1;
              const target =
                headingEntryKey === "ArrowUp"
                  ? options[options.length - 1]
                  : headingEntryKey === "ArrowDown"
                    ? options[0]
                    : (dropdown.querySelector<HTMLButtonElement>(".active") ??
                      options[0]);
              target?.focus({ preventScroll: true });
              headingEntryKey = null;
            }
          }
          openHeadingMenu = dropdown ?? null;
        };
        labelBar();
        const observer = new MutationObserver(labelBar);
        if (bar)
          observer.observe(bar, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["class"],
          });
        const focusAfterAction = (button: HTMLButtonElement) => {
          if (
            button.classList.contains("top-bar-heading-button") ||
            button.dataset.formatAction === "link"
          )
            return;
          requestAnimationFrame(() => {
            if (!cancelled && crepe.editor.status === "Created")
              crepe.editor.action((ctx) => ctx.get(editorViewCtx).focus());
          });
        };
        const keyboard = (event: KeyboardEvent) => {
          if (isImeEvent(event)) return;
          const button = (
            event.target as HTMLElement
          ).closest<HTMLButtonElement>("button");
          if (!button || !bar?.contains(button)) return;
          if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            const dropdown = bar.querySelector(".top-bar-heading-dropdown");
            if (
              button.classList.contains("top-bar-heading-button") ||
              dropdown?.contains(button)
            ) {
              event.preventDefault();
              if (!dropdown) {
                headingEntryKey =
                  event.key === "ArrowUp" ? "ArrowUp" : "ArrowDown";
                button.dispatchEvent(
                  new PointerEvent("pointerdown", {
                    bubbles: true,
                    cancelable: true,
                  }),
                );
              } else {
                const options = Array.from(
                  dropdown.querySelectorAll<HTMLButtonElement>(
                    ".top-bar-heading-option",
                  ),
                );
                const index = options.indexOf(button);
                const next =
                  index < 0
                    ? event.key === "ArrowUp"
                      ? options.length - 1
                      : 0
                    : (index +
                        (event.key === "ArrowDown" ? 1 : options.length - 1)) %
                      options.length;
                options[next]?.focus();
              }
            }
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            button.dispatchEvent(
              new PointerEvent("pointerdown", {
                bubbles: true,
                cancelable: true,
              }),
            );
            focusAfterAction(button);
          }
          const headingOpen = bar.querySelector(".top-bar-heading-dropdown");
          if (event.key === "Escape" || (event.key === "Tab" && headingOpen)) {
            if (event.key === "Escape") event.preventDefault();
            event.stopPropagation();
            const selected = bar.querySelector<HTMLButtonElement>(
              ".top-bar-heading-button",
            );
            if (headingOpen) {
              selected?.dispatchEvent(
                new PointerEvent("pointerdown", {
                  bubbles: true,
                  cancelable: true,
                }),
              );
              selected?.focus();
            } else crepe.editor.action((ctx) => ctx.get(editorViewCtx).focus());
          }
        };
        bar?.addEventListener("keydown", keyboard);
        const hideSlash = () => crepe.editor.action(hideCrepeMenu);
        bar?.addEventListener("pointerdown", hideSlash, true);
        const accessibilityClick = (event: MouseEvent) => {
          if (
            event.detail !== 0 ||
            (event.target as HTMLElement).closest(
              ".format-overflow-button,.format-overflow-menu",
            )
          )
            return;
          const button = (
            event.target as HTMLElement
          ).closest<HTMLButtonElement>("button");
          button?.dispatchEvent(
            new PointerEvent("pointerdown", {
              bubbles: true,
              cancelable: true,
            }),
          );
          if (button) focusAfterAction(button);
        };
        bar?.addEventListener("click", accessibilityClick);
        window.addEventListener("resize", labelBar);
        cleanupToolbar = () => {
          observer.disconnect();
          toolbar?.destroy();
          bar?.removeEventListener("keydown", keyboard);
          bar?.removeEventListener("pointerdown", hideSlash, true);
          bar?.removeEventListener("click", accessibilityClick);
          window.removeEventListener("resize", labelBar);
        };
      })
      .catch((error) => {
        if (!cancelled) onError(String(error));
      });
    return () => {
      stopComposition();
      captureVisual();
      readCurrent.current = () => content;
      visual.current = null;
      cleanupToolbar();
      latest.current.onObject?.();
      cancelled = true;
      ready = false;
      void creation
        .then(() => {
          if (crepe.editor.status !== "Destroyed") return crepe.destroy();
        })
        .catch(() => {});
    };
  }, [mode, path]);
  useEffect(() => {
    // A session revision denotes an explicit replacement (undo, redo, reload or
    // block edit). A draft read can publish text while the IME owns the DOM.
    // Such local snapshots must never dispatch a replacement transaction.
    if (appliedKey.current === inputKey) return;
    const echo = externalRevision === undefined && lastPublished.current === content;
    if (echo || readCurrent.current() === content) {
      appliedKey.current = inputKey;
      lastPublished.current = content;
      return;
    }
    const view = source.current;
    applying.current = true;
    if (view) {
      const anchor = Math.min(
        session?.selection ?? view.state.selection.main.head,
        toView(content,content.length),
      );
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
        selection: { anchor },
      });
      sourceText.current=content;
      appliedKey.current = inputKey;
      lastPublished.current = content;
      applying.current = false;
    } else if (visual.current && visual.current.editor.status === "Created") {
      try {
        visual.current.editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          rememberVisualBlockIdentities(
            viewKey,
            readCurrent.current(),
            view.state,
          );
          const parsed = ctx.get(parserCtx)(adapter.current!.prepare(content));
          if (!parsed) throw Error("文档内容无法读取，原文已保留。");
          view.dispatch(
            view.state.tr
              .replaceWith(0, view.state.doc.content.size, parsed.content)
              .setMeta(restoreBlockIdentity, content)
              .setMeta("addToHistory", false),
          );
          visualBaselines.current.set(view.state.doc,content);
        });
        appliedKey.current = inputKey;
        lastPublished.current = content;
      } catch (error) {
        latest.current.onError(String(error));
      } finally {
        applying.current = false;
      }
    } else applying.current = false;
  }, [inputKey, readyVersion]);
  useEffect(() => {
    const view = source.current;
    if (!view && line && visual.current?.editor.status === "Created") {
      const location = adapter.current?.sourceLocation(content, line);
      if (!location) {
        visual.current.editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const rows = content.split("\n"),
            offset = rows
              .slice(0, Math.max(0, line - 1))
              .reduce((sum, row) => sum + row.length + 1, 0);
          const sourceTask = scanTrackedTasks(content).find(task => task.line === line);
          let exact: number | undefined;
          if (sourceTask && !sourceTask.duplicate) {
            view.state.doc.descendants((node,pos) => {
              if (node.attrs.taskMarker && readTaskMarker(node.attrs.taskMarker)?.id === sourceTask.id) exact = pos+2;
            });
          }
          const target = exact ?? visualFromSource(view.state.doc, offset, content);
          revealTextPosition(view, target);
        });
        return;
      }
      let stop: (() => void) | undefined;
      visual.current.editor.action((ctx) => {
        const v = ctx.get(editorViewCtx);
        let ordinal = 0;
        v.state.doc.descendants((node, pos) => {
          if (node.type.name !== "code_block" || ordinal++ !== location.index)
            return;
          const element = v.nodeDOM(pos);
          if (!(element instanceof HTMLElement)) return false;
          v.dispatch(
            v.state.tr
              .setSelection(NodeSelection.create(v.state.doc, pos))
              .setMeta("addToHistory", false),
          );
          element.dispatchEvent(
            new CustomEvent(revealSourceEvent, {
              detail: {
                line: location.line,
                showCode:
                  String(node.attrs.language).toLowerCase() !== "calendar",
              },
            }),
          );
          stop = revealAfterLayout(v.dom, element);
          return false;
        });
      });
      return () => stop?.();
    }
    if (view && line) {
      const target = view.state.doc.line(
        Math.max(1, Math.min(line, view.state.doc.lines)),
      ).from;
      view.dispatch({
        selection: { anchor: target },
        effects: EditorView.scrollIntoView(target, { y: "center" }),
      });
      view.focus();
    }
  }, [line, mode, readyVersion]);
  return (
    <>
    {tableReview && <TableReviewDialog review={tableReview} close={() => setTableReview(undefined)} />}
    {formulaEdit && <FormulaDialog edit={formulaEdit} close={() => setFormulaEdit(undefined)} />}
    <div
      className={`editor-surface ${mode}`}
      ref={root}
      onScroll={
        mode === "visual"
          ? (event) => {
              event.currentTarget.dataset.scrolled = "true";
            }
          : undefined
      }
      onPointerMove={
        mode === "visual"
          ? (event) => {
              if (
                event.currentTarget.dataset.scrolled &&
                !event.buttons &&
                (event.movementX || event.movementY)
              )
                delete event.currentTarget.dataset.scrolled;
            }
          : undefined
      }
      onClickCapture={(event) => {
        const link = (event.target as HTMLElement).closest("a");
        if (link) {
          event.preventDefault();
          const answerSource = link.getAttribute("data-answer-source");
          const url = link.getAttribute("href");
          // Ordinary clicks keep editing in the document; the link tooltip
          // supplies editing actions. Command/Ctrl-click explicitly opens it.
          const explicitOpen = event.metaKey || event.ctrlKey;
          if (answerSource !== null) {
            if (!explicitOpen) return;
            const source = parseAnswerSourceUrl(answerSource);
            if (!source) latest.current.onError("此回答来源链接的格式无效。");
            else if (latest.current.onOpenAnswerSource)
              latest.current.onOpenAnswerSource(source);
            else latest.current.onError("请在文档中打开回答来源链接。");
            return;
          }
          if (url && !url.startsWith("#") && !explicitOpen) return;
          if (url && /^https?:\/\//i.test(url))
            void invoke("open_external", { url }).catch((e) =>
              latest.current.onError(String(e)),
            );
          else if (url?.startsWith("#")) {
            try {
              const target = decodeURIComponent(url.slice(1)),
                counts = new Map<string, number>();
              const heading = Array.from(
                root.current?.querySelectorAll<HTMLElement>(
                  ".ProseMirror :is(h1,h2,h3,h4,h5,h6)",
                ) ?? [],
              ).find((element) => {
                const base =
                  (element.textContent ?? "")
                    .trim()
                    .toLowerCase()
                    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
                    .replace(/\s/g, "-") || "section";
                const count = counts.get(base) ?? 0;
                counts.set(base, count + 1);
                return (count ? `${base}-${count}` : base) === target;
              });
              if (heading && visual.current?.editor.status === "Created")
                visual.current.editor.action((ctx) => {
                  const view = ctx.get(editorViewCtx),
                    position = view.posAtDOM(heading, 0);
                  revealTextPosition(view, position);
                });
            } catch (error) {
              latest.current.onError(String(error));
            }
          } else if (url && !url.includes(":")) {
            try {
              const base = new URL(path, "https://workspace.invalid/");
              const target = new URL(url, base);
              if (target.origin !== base.origin)
                throw Error("链接超出文档范围");
              if (!url.startsWith("#")) {
                const destination=decodeURIComponent(target.pathname.slice(1)),card=boardCardId(target.hash);
                if(card) latest.current.onOpenDoc?.(destination,card);
                else latest.current.onOpenDoc?.(destination);
              }
            } catch (e) {
              latest.current.onError(String(e));
            }
          }
        }
      }}
    />
    </>
  );
}
