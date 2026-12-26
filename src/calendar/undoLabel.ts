import {useMemo} from "react";
import {calendarBlocks,type CalendarDocument} from "../content/calendar";
import {scanTrackedTasks} from "../content/tasks";
import {translate as t} from "../i18n";

export type UndoSource = {last?:{documentId:string;before:string;series?:unknown[]};documents:CalendarDocument[]};
function rows(content:string){
  const all=new Map<string,{id:string;title:string}>();
  for(const task of scanTrackedTasks(content))all.set(task.id,task);
  for(const block of calendarBlocks(content)){
    for(const event of block.data?.events??[])all.set(block.data!.id+event.id,event);
  }
  return all;
}
export function useUndoLabel(source?:UndoSource){
  const last=source?.last;
  const doc=source?.documents.find(d=>d.documentId===last?.documentId);
  return useMemo(()=>{
    if(!last)return;
    try{
      const before=rows(last.before);
      const after=rows(doc?.content??"");
      const old=Array.from(before.entries()).find(([id])=>!after.has(id));
      const added=Array.from(after.entries()).find(([id])=>!before.has(id));
      const changed=Array.from(before.entries()).find(([id,row])=>JSON.stringify(row)!==JSON.stringify(after.get(id)));
      const suffix=last.series?" · "+last.series.length:"";
      if(old)return t("恢复移除的事项或跟踪","Restore item or tracking")+" · "+old[1].title+suffix;
      if(added)return t("撤销新增","Undo addition")+" · "+added[1].title+suffix;
      return t("撤销修改","Undo edits")+" · "+(changed?.[1].title??doc?.title??"")+suffix;
    }catch{return doc?.title}
  },[last,doc]);
}
