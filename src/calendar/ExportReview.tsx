import {useState} from "react";
import {createPortal} from "react-dom";
import ModalDialog from "../ModalDialog";
import { translate as t } from "../i18n";
import {eventDay,eventEndDay,calendarIcs,addDays,type CalendarEvent} from "../content/calendar";
import {exportCalendar} from "./export";

type Entry = {event:CalendarEvent; key:string; id:string; source:string; personal?:boolean};

export default function ExportReview({rows,zone,scope,onClose,name}:{rows:Entry[];zone:string;scope:string;onClose:()=>void;name?:string}) {
  const [include,setInclude]=useState(false);
  const [working,setWorking]=useState(false);
  const [error,setError]=useState("");
  const personal=rows.filter(r=>r.personal).length;
  const selection=rows.filter(r=>!r.personal || include);
  const tasks=selection.filter(r=>r.key.startsWith("task:")).length;
  const first=selection.map(r=>eventDay(r.event,zone)).sort()[0];
  const last=selection.map(r=>addDays(eventEndDay(r.event,zone),-1)).sort().at(-1);
  const sources=[...new Set(selection.map(r=>r.source))];
  const save=async()=>{
    if(working || !selection.length)return;
    setWorking(true);setError("");
    try{
      await exportCalendar(calendarIcs(selection.map(({event,id,key})=>{
        const title=Array.from(event.title);
        const summary=title.length>200 ? {title:title.slice(0,199).join("")+"…",notes:event.title} : {};
        return {...event,...summary,id,uid:key};
      })),name);
      onClose();
    }catch(e){setError(String(e))}finally{setWorking(false)}
  };
  return createPortal(<ModalDialog label={t("核对 ICS 导出范围","Review ICS export")} onClose={onClose} busy={working}>
    <h3>{t("核对 ICS 导出范围","Review ICS export")}</h3>
    <p>{scope} · {zone}</p>
    {!!personal && <label><input type="checkbox" checked={include} disabled={working} onChange={e=>setInclude(e.target.checked)}/>{rows.some(r=>r.personal && !r.key.startsWith("task:")) ? t("包含个人日程和个人任务标记","Include personal events and task markers") : t("包含个人任务标记","Include personal task markers")} · {personal}</label>}
    <p role="status">{t("日程","Events")} {selection.length-tasks} · {t("任务标记","Task markers")} {tasks}{first && <><br/>{t("实际日期跨度","Full event dates")} {first} – {last}</>}</p>
    {tasks>0 && <p>{t("同一任务的计划、执行、截止和跟进分别导出。","Plan, time block, due and follow-up markers export separately.")}</p>}
    {sources.length>0 && <p style={{maxHeight:"24vh",overflow:"auto",overflowWrap:"anywhere"}}>{t("来源","Sources")} · {sources.join("、")}</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={working} onClick={onClose}>{t("取消","Cancel")}</button>
      <button type="button" disabled={working || !selection.length} onClick={()=>void save()}>{t("确认导出 ICS","Export ICS")}</button>
    </footer>
  </ModalDialog>,document.body)
}
