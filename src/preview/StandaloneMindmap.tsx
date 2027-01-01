import DocumentMindmap from "./DocumentMindmap";
import MindChanges from "./MindChanges";
import MindBranches from "./MindBranches";
import type {NoteSpace} from "../library/NoteLinks";
import {OriginReview,type OriginRequest} from "../library/NoteTools";
import {splitOrigin,withOrigin,type Origin} from "../content/noteSnapshot";
import { useMemo,useState } from "react";
import { translate as t } from "../i18n";
import { mindNodeLimit, mindPresentation, withMindStyle, type MindFormat, type MindChange } from "../content/editableMind";
import { findTopic, maxMindOffset, positionedMind, transferPositions } from "../content/mindPositions";
import { readMarkdownMind, changeMarkdownMind } from "../content/markdownMind";
import { readMermaidMind, changeMermaidMind } from "../content/mermaidMindDocument";
import { flattenMind, outlineTree } from "../content/mindmap";
import EditableMindCanvas from "./EditableMindCanvas";
import Graph from "./Graph";

interface Props {
  noteSpace?:NoteSpace;
  onOpenSource?: () => void;
  title: string;
  source: string;
  viewKey: string;
  format?: MindFormat;
  onApply: (base: string, next: string) => void;
  onError: (message: string) => void;
  onHistory: (back: boolean) => void;
  onLocate?: (line: number) => void;
}

export default function StandaloneMindmap(props:Props) {
  if (props.onLocate && props.format !== "mermaid") return <DocumentMindmap {...props} onLocate={props.onLocate}/>;
  return <FullMap {...props}/>;
}

function FullMap({ noteSpace,title, source, viewKey, format = "markdown", onApply, onError, onHistory, onLocate, onOpenSource }: Props) {
  const [diff,showDiff]=useState(false);
  const [review,setReview]=useState<OriginRequest>();
  const { body:rawBody, style, offset, positions, lineCount } = useMemo(() => mindPresentation(source, format), [source, format]);
  const {body,references}=useMemo(()=>noteSpace&&format==="markdown"?splitOrigin(rawBody):{body:rawBody,references:undefined},[rawBody,format,!!noteSpace]);
  const rawTree = useMemo(() => format === "mermaid" ? readMermaidMind(body, true) : readMarkdownMind(body, title), [body, title, format]);
  const count = useMemo(() => {
    const pending = rawTree ? [rawTree] : [];
    let total = 0;
    while (pending.length && total <= mindNodeLimit) {
      const node = pending.pop()!;
      for (const child of node.children) pending.push(child);
      total++;
    }
    return total;
  }, [rawTree]);
  const tree = useMemo(() => rawTree && count <= mindNodeLimit ? positionedMind(rawTree, positions) : undefined, [rawTree, count, positions]);
  if (rawTree && count > mindNodeLimit) return <MindBranches key={source.length+viewKey} tree={rawTree} open={onOpenSource}/>;
  if (!tree) return <>
    <p className="preview-help">{t("此图含有扩展 Mermaid 语法。可在「源码」或「分栏」中编辑。", "This map uses extended Mermaid syntax. Edit it in Source or Split view.")}</p>
    <Graph canvas kind="mermaid" source={source} onError={onError} onLocate={onLocate}/>
  </>;
  function change(edit: MindChange, refreshed?:Origin) {
    const next = format === "mermaid" ? changeMermaidMind(body, edit) : changeMarkdownMind(body, title, edit);
    let remapped = positions;
    const remappedRefs=references?{...references,items:new Map<string,Origin>()}:undefined
    if (references || (positions.size && next.source !== body)) {
      const parsed = format === "mermaid" ? readMermaidMind(next.source) : readMarkdownMind(next.source, title);
      if (parsed) remapped = transferPositions(tree!, positionedMind(parsed, new Map()), edit, next.selection,(before,after)=>{
        const origin=edit.type==="rename"&&before.id===edit.id&&refreshed?refreshed:references?.items.get(before.positionKey!)
        if(origin)remappedRefs?.items.set(after.positionKey!,origin)
      });
    }
    if(edit.type==="child"&&refreshed&&next.selection&&remappedRefs){
      const updated=positionedMind(readMarkdownMind(next.source,title),remapped);
      const key=findTopic(updated,next.selection)?.positionKey;
      if(key)remappedRefs.items.set(key,refreshed);
    }
    const result = { ...next, source: withMindStyle(withOrigin(next.source,remappedRefs), format, style, remapped) };
    onApply(source, result.source);
    return result;
  }
  function position(id: string, dx: number, dy: number) {
    const node = findTopic(tree!, id);
    if (!node?.positionKey || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const next = new Map<string, { x: number; y: number }>();
    const nodes = [tree!];
    while (nodes.length) {
      const topic = nodes.pop()!;
      if (topic.offset && topic.positionKey) next.set(topic.positionKey, topic.offset);
      nodes.push(...topic.children);
    }
    const rounded = (value: number) => Math.max(-maxMindOffset, Math.min(maxMindOffset, Math.round(value * 100) / 100));
    const x = rounded((node.offset?.x ?? 0) + dx);
    const y = rounded((node.offset?.y ?? 0) + dy);
    if (x || y) next.set(node.positionKey, { x, y });
    else next.delete(node.positionKey);
    onApply(source, withMindStyle(rawBody, format, style, next));
  }
  function locate(id: string) {
    if(references){
      const current=findTopic(tree!,id)
      const origin=current?.positionKey?references.items.get(current.positionKey):undefined
      if(current&&origin)setReview({node:id,name:current.label,documentId:references.documentId,origin})
      else onError(t("这是独立节点，没有关联的原文。","This node has no linked excerpt."))
      return
    }
    const node = flattenMind(outlineTree(body)).find(n => n.id === id);
    if (node && onLocate) onLocate(node.line + (node.from >= offset ? lineCount : 0));
  }
  return <>
    {review&&noteSpace&&<OriginReview request={review} space={noteSpace} onClose={()=>setReview(undefined)} onRefresh={(label,origin)=>change({type:"rename",id:review.node,label},origin)}/>}
    {diff&&references&&noteSpace&&<MindChanges refs={references} tree={tree} space={noteSpace} close={()=>showDiff(false)} compare={locate}
      link={(topic,origin)=>{
        const items=new Map(references.items);
        items.set(topic.positionKey!,origin);
        onApply(source,withMindStyle(withOrigin(body,{...references,items}),format,style,positions))
      }}
      adopt={(label,origin)=>change({type:"child",id:tree.id,label},origin)}/>}
    <EditableMindCanvas
    onReviewChanges={references&&noteSpace?()=>showDiff(true):undefined}
    tree={tree} remainingSlots={mindNodeLimit - count} source={source} viewKey={viewKey} style={style}
    onStyle={next => onApply(source, withMindStyle(rawBody, format, next, positions))}
    onPosition={position} onResetPositions={positions.size ? () => onApply(source, withMindStyle(rawBody, format, style)) : undefined}
    onChange={change} onHistory={onHistory} onError={onError}
    onLocateNode={(onLocate||references) && format === "markdown" ? locate : undefined}
  /></>;
}
