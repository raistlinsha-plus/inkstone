import { useEffect,useState,useMemo } from "react";
import { createPortal } from "react-dom";
import {invoke} from "@tauri-apps/api/core";
import ModalDialog from "../ModalDialog";
import {translate as t} from "../i18n";
import type {NoteSpace,Snapshot} from "../library/NoteLinks";
import type {CanvasNode} from "../content/editableMind";
import type {Origin,SourceMap} from "../content/noteSnapshot";
import {headingOutline} from "../content/blocks";

export function inspectSource(content:string,refs:SourceMap,tree:CanvasNode){
 const byText=new Map<string,number[]>(),seen=new Set<number>();
 const lines=content.split(/\r?\n/);
 lines.forEach((line,i)=>{const values=byText.get(line)??[]; values.push(i+1);byText.set(line,values)});
 const pending=[tree],changes:{topic:CanvasNode;origin:Origin;line?:number}[]=[];
 for(const n of pending){
   pending.push(...n.children);
   const origin=refs.items.get(n.positionKey!);
   if(!origin)continue;
   if(lines[origin.line-1]===origin.excerpt){seen.add(origin.line);continue}
   const matches=byText.get(origin.excerpt);
   const line=matches?.length===1?matches[0]:undefined;
   if(line)seen.add(line);
   changes.push({topic:n,origin,line});
 }
 const additions=headingOutline(content).filter(h=>!seen.has(h.line)).map(h=>({...h,excerpt:lines[h.line-1]}));
 return {changes,additions};
}
export default function MindChanges({tree,refs,space,close,compare,adopt,link}:{tree:CanvasNode;refs:SourceMap;space:NoteSpace;close:()=>void;compare:(id:string)=>void;adopt:(label:string,origin:Origin)=>void;link:(topic:CanvasNode,origin:Origin)=>void}){
 const [search,filter]=useState("");
 const [page,setPage]=useState(0);
 const [notice,say]=useState("");
 const [snapshot,setSnapshot]=useState<Snapshot>(),[error,setError]=useState("");
 const doc=space.documents.find(d=>d.id===refs.documentId&&d.projectId===space.current.projectId&&d.status==="ready");
 useEffect(()=>{let active=true;
 if(doc)invoke<Snapshot>("note_source_snapshot",{documentId:doc.id}).then(s=>{if(active)setSnapshot(s)}).catch(e=>{if(active)setError(String(e))});
 return ()=>{active=false}
 },[doc?.id]);
 const report=useMemo(()=>snapshot&&inspectSource(snapshot.content,refs,tree),[snapshot,refs,tree]);
 const title=t("查看原稿变化","Review source changes");
 const additions = report?.additions.filter(h=>!search.trim()||h.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())||String(h.line)===search.trim()) ?? [];
 const pages=Math.max(1,Math.ceil(additions.length/100));
 const current=Math.min(page,pages-1);
 function run(trigger:HTMLButtonElement, action:()=>void){
   const panel=trigger.closest<HTMLElement>(".doc-review");
   const index=Array.from(panel?.querySelectorAll("button")??[]).indexOf(trigger);
   const top=panel?.scrollTop;
   try{
     action();setError("");say(t("已更新脑图，可继续核对。","Map updated. Continue reviewing."));
     requestAnimationFrame(()=>{
       if(!panel?.isConnected) return;
       const buttons=panel.querySelectorAll("button");
       buttons[Math.min(index,buttons.length-1)]?.focus({preventScroll:true});
       panel.scrollTop=top??0;
     });
   }catch(e){setError(String(e))}
 }
 return createPortal(<ModalDialog className="doc-review" label={title} onClose={close}>
 <header><h2>{title}</h2><button onClick={close}>{t("完成","Done")}</button></header>
 {!doc?<p>{t("原稿已移除或不在当前空间。","Source unavailable in this space.")}</p>:<p>{doc.title} · {t("逐项采纳，保留手动布局。新标题将添加到主节点下。","Review each change. New headings are added under the root without rearranging existing topics.")}</p>}
 {notice&&<small role="status">{notice}</small>}
 {error&&<p role="alert">{error}</p>}
 {doc&&!error&&!report&&<p>{t("正在读取…","Reading…")}</p>}
 {doc&&report&&<>
 <strong>{t("原有节点","Linked topics")} · {report.changes.length}</strong>
 {report.changes.map(({topic,origin,line})=><div key={topic.id} className="doc-review-nav">
 <span>{topic.label}　<small>{line?"L"+origin.line+" → L"+line:t("原句已改、移除或重名","Changed, missing or ambiguous")}</small></span>
 {line&&<button onClick={e=>run(e.currentTarget,()=>link(topic,{...origin,line}))}>{t("更新行号","Relink")}</button>}
 <button onClick={()=>{close();compare(topic.id)}}>{t("核对原句","Compare")}</button></div>)}
 <strong>{t("未关联标题","Unlinked headings")} · {report.additions.length}</strong>
 {report.additions.length>0 && <div className="doc-review-nav">
   <input type="search" aria-label={t("查找未关联标题","Find unlinked headings")} placeholder={t("输入标题或行号","Heading or line")} value={search} onChange={e=>{filter(e.target.value);setPage(0)}}/>
   {pages>1 && <><button disabled={!current} onClick={()=>setPage(current-1)}>{t("上一页","Previous")}</button><span>{current+1}/{pages}</span><button disabled={current===pages-1} onClick={()=>setPage(current+1)}>{t("下一页","Next")}</button><button disabled={current===pages-1} onClick={()=>setPage(pages-1)}>{t("末页","Last")}</button></>}
 </div>}
 {additions.slice(current*100,(current+1)*100).map(h=><div className="doc-review-nav" key={h.line}><span>L{h.line}　{h.label}</span><button onClick={e=>run(e.currentTarget,()=>adopt(h.label,{line:h.line,excerpt:h.excerpt}))}>{t("加入脑图","Add topic")}</button></div>)}
 {search&&!additions.length&&<p>{t("无匹配标题","No matching headings")}</p>}
 </>}
 </ModalDialog>,document.body)
}
