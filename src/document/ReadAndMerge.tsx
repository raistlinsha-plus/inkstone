import { useEffect,useState,useMemo,useRef } from 'react';
import {ChevronLeft,ChevronRight,X} from 'lucide-react';
import {translate as t} from '../i18n';
import {invoke,type Commands} from '../platform/ipc';
import ModalDialog from '../ModalDialog';
import {combine,differences,suggested,type Change,type Side} from './reconcile';
import './read-merge.css';

export function LongReader({path,root,close}:{path:string;root:string;close:()=>void}){
 const [page,setPage]=useState(0),[data,setData]=useState<Commands["read_large_page"]["result"]>(),[error,setError]=useState("");
 const stamp=useRef<string|undefined>(undefined);
 useEffect(()=>{
   let active=true;setData(undefined);setError("");
   invoke("read_large_page",{path,workspaceRoot:root,page,stamp:stamp.current}).then(res=>{
     if(!active)return;stamp.current=res.stamp;setData(res)
   }).catch(e=>{if(active)setError(String(e))});
   return ()=>{active=false};
 },[page,path,root]);
 return <ModalDialog label={t('大文件只读','Large file reader')} onClose={close} className="doc-review">
 <header><h2>{path.split(/[\\/]/).pop()}</h2><button type="button" aria-label={t("关闭","Close")} onClick={close}><X size={16}/></button></header>
 {error?<p role="alert">{error}</p>:!data?<p role="status">{t("正在读取…","Reading…")}</p>:<>
 <div className="doc-review-nav"><span>{t('只读 · 分段加载','Read only · Paged')} · {(data.size/1048576).toFixed(1)} MiB</span>
 <button type="button" aria-label={t("上一段","Previous part")} disabled={!page} onClick={()=>setPage(page-1)}><ChevronLeft size={15}/></button>
 <select value={page} aria-label={t('跳转到段','Go to part')} onChange={e=>setPage(+e.target.value)}>{Array.from({length:data.pages},(_,n)=><option value={n} key={n}>{n+1} / {data.pages}</option>)}</select>
 <button type="button" aria-label={t("下一段","Next part")} disabled={page+1>=data.pages} onClick={()=>setPage(page+1)}><ChevronRight size={15}/></button></div>
 <pre key={page} tabIndex={0}>{data.text}</pre>
 </>}
 </ModalDialog>;
}
export function MergeDraft({file,close,apply}:{file:{base?:string;draft:string;path:string};close:()=>void;apply:(merged:string,disk:string,hash:string)=>Promise<void>}){
 const [data,setData]=useState<Commands["read_file"]["result"]>(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [index,setIndex]=useState(0),[choices,setChoices]=useState<Record<number,Side>>({});
 useEffect(()=>{
   let active=true;
   invoke("read_file",{path:file.path}).then(res=>{
     if(!active)return;if(res.missing)throw Error(t("文件不可用","File unavailable"));setData(res)
   }).catch(e=>{if(active)setError(String(e))});
   return ()=>{active=false};
 },[file]);
 const parts=useMemo(()=>data?differences(file.base,file.draft,data.content):[],[file,data]);
 const changes=useMemo(()=>parts.filter((p):p is Change=>typeof p!=="string"),[parts]);
 const current=changes[index];
 const chosen=(i:number)=>choices[i]??suggested(changes[i]);
 const left=changes.filter((_,i)=>!chosen(i)).length;
 async function confirm(){
   if(!data||busy||left)return;setBusy(true);setError("");
   try{
     const text=combine(parts,choices);
     if(new TextEncoder().encode(text).length>32*1024*1024)throw Error(t("合并结果超过 32 MiB，请另存为。","Merge exceeds 32 MiB. Use Save As."));
     const latest=await invoke("read_file",{path:file.path});
     if(latest.missing||latest.hash!==data.hash)throw Error(t("磁盘再次变更，请关闭后重新比较。","The file changed again. Reopen the comparison."));
     await apply(text,data.content,data.hash);
     close();
   }catch(e){setError(String(e));setBusy(false)}
 }
 const title=t("核对外部修改","Review external edits");
 return <ModalDialog label={title} onClose={close} className="doc-review" busy={busy}>
 <header><h2>{title}</h2><button type="button" aria-label={t("关闭","Close")} disabled={busy} onClick={close}><X size={16}/></button></header>
 {error&&<p role="alert">{error}</p>}
 {data&&<>
 <p>{file.base===undefined?t("无法取得原始底稿，请完整核对两个版本。","No common base is available. Review both versions in full."):t("已预选单侧修改。逐段选择要保留的内容，确认后自动保存合并结果。","One-sided edits are preselected. Choose each remaining change before confirming and saving.")}</p>
 {current?<><div className="doc-review-nav"><span>{index+1} / {changes.length} · {t("底稿行","Base line")} {current.line}</span>
 <button type="button" disabled={!index} onClick={()=>setIndex(index-1)}>{t("上一处","Previous")}</button>
 <button type="button" disabled={index+1>=changes.length} onClick={()=>setIndex(index+1)}>{t("下一处","Next")}</button>
 {!!left&&<button type="button" onClick={()=>setIndex(changes.findIndex((_,i)=>!chosen(i)))}>{t("待确认","Pending")} · {left}</button>}</div>
 <div className="review-pair" key={index}>{(["draft","disk"] as const).map(side=><div key={side}>
 <button type="button" aria-pressed={chosen(index)===side} disabled={busy} onClick={()=>setChoices({...choices,[index]:side})}>
 {chosen(index)===side?"✓ ":""}{side==="draft"?t("保留我的草稿","Use my draft"):t("采用磁盘版本","Use disk version")}</button>
 <pre tabIndex={0}>{current[side]||t("（此处为空）","(empty)")}</pre></div>)}</div>
 {current.base!==undefined&&<details><summary>{t("查看共同底稿","Show common base")}</summary><pre tabIndex={0}>{current.base||t("（此处为空）","(empty)")}</pre></details>}</>:<p>{t("两个版本内容相同。","The two versions are identical.")}</p>}
 </>}
 <div className="modal-actions"><button type="button" className="button" disabled={busy} onClick={close}>{t("取消","Cancel")}</button><button type="button" className="button primary" disabled={!data||busy||!!left} onClick={()=>void confirm()}>{t("确认合并并保存","Merge and save")}</button></div>
 </ModalDialog>
}
