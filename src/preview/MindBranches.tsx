import { useState,useMemo } from "react";
import type { CanvasNode } from "../content/editableMind";
import type { MindNode } from "../content/mindmap";
import { translate as t } from "../i18n";
import Graph from "./Graph";

// Keep SVG geometry bounded even for a single branch with thousands of children.
export function branchPage(node:CanvasNode,page:number){
 const max=36;
 const make=(item:CanvasNode,depth:number):MindNode=>({
   id:item.id,label:item.label+(depth&&item.children.length?"  › "+item.children.length:""),
   children:[],kind:"heading",line:1,from:0,to:0,depth,editable:false,
 });
 const root=make(node,0);
 root.children=node.children.slice(page*max,page*max+max).map(item=>make(item,1));
 return {root,pages:Math.ceil(node.children.length/max)};
}
export default function MindBranches({tree,open}:{tree:CanvasNode;open?:()=>void}){
 const [trail,setTrail]=useState<{node:CanvasNode;page:number}[]>([]);
 const [page,setPage]=useState(0);
 const [term,search]=useState("");
 const all=useMemo(()=>{const queue=[tree];for(const n of queue)for(const child of n.children)queue.push(child);return queue},[tree]);
 const current=trail.at(-1)?.node??tree;
 const filtered=term.trim()?{...tree,label:t("搜索结果","Results"),children:all.filter(n=>n.label.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()))}:current;
 const {root,pages}=branchPage(filtered,page);
 function enter(id:string){
  const node=filtered.children.find(c=>c.id===id);
  if(!node)return;
  setTrail([...trail,{node,page:term?0:page}]); search("");setPage(0);
 }
 const goBack=()=>{setPage(trail.at(-1)?.page??0);setTrail(trail.slice(0,-1));search("")};
 return <section className="mind-branches">
  <div className="mind-tools">
   <strong>{t("分支聚焦","Focus branch")} · {all.length}</strong>
   <button disabled={!trail.length&&!term} onClick={goBack}>{t("返回上层","Back")}</button>
   <input aria-label={t("查找节点","Find a topic")} placeholder={t("查找节点…","Find a topic…")} value={term} onChange={e=>{setPage(0);search(e.currentTarget.value)}}/>
   <button disabled={!page} onClick={()=>setPage(page-1)}>{t("上一组","Previous")}</button>
   <span>{pages?page+1:0} / {pages}</span>
   <button disabled={page+1>=pages} onClick={()=>setPage(page+1)}>{t("下一组","Next")}</button>
   {open&&<button onClick={open}>{t("打开源码","Open source")}</button>}
  </div>
  <small>{t("大图已分组以保持流畅 · 当前分组只读，点击节点聚焦，导出只包含当前画面","Read-only groups · Select a node to focus. Export includes only this view.")}</small>
  {term&&!pages?<p>{t("没有匹配的节点","No matching topics")}</p>:<Graph key={JSON.stringify([root.id,page,term])} exportNodes={1+root.children.length} canvas kind="mindmap" tree={root} source={root.label} onNode={enter}/>}
 </section>;
}
