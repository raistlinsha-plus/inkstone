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
 const [loaded,setLoaded]=useState(-1),[attempt,retry]=useState(0),[loading,setLoading]=useState(true);
 useEffect(()=>{stamp.current=undefined;setData(undefined);setLoaded(-1);setPage(0)},[path,root]);
 useEffect(()=>{
   let active=true;setLoading(true);setError("");
   invoke("read_large_page",{path,workspaceRoot:root,page,stamp:stamp.current}).then(res=>{
     if(!active)return;stamp.current=res.stamp;setData(res);setLoaded(page);
   }).catch(e=>{if(active)setError(String(e))}).finally(()=>{if(active)setLoading(false)});
   return ()=>{active=false};
 },[page,path,root,attempt]);
 const changed=/文档已变化|file (?:has )?changed/i.test(error);
 return <ModalDialog label={t('大文件只读','Large file reader')} onClose={close} className="doc-review">
 <header><h2>{path.split(/[\\/]/).pop()}</h2><button type="button" aria-label={t("关闭","Close")} onClick={close}><X size={16}/></button></header>
 {loading && <p role="status">{t("正在读取…","Reading…")} {page+1}</p>}
 {error && <div className="doc-review-nav"><p role="alert">{t("未能读取第 ","Failed to read part ")}{page+1}{t(" 段 · "," · ")}{error}</p>
 {changed?<button type="button" onClick={()=>{stamp.current=undefined;setData(undefined);setLoaded(-1);setPage(0);retry(n=>n+1)}}>{t("从当前版本重新打开","Open latest version")}</button>:
 <button type="button" onClick={()=>retry(n=>n+1)}>{t("重试本段","Retry this part")}</button>}</div>}
 {data && <>
 <div className="doc-review-nav"><span>{t('只读 · 分段加载','Read only · Paged')} · {(data.size/1048576).toFixed(1)} MiB · {t("正在显示第 ","Showing part ")}{loaded+1}{t(" 段","")}</span>
 <button type="button" aria-label={t("上一段","Previous part")} disabled={!page || changed} onClick={()=>setPage(page-1)}><ChevronLeft size={15}/></button>
 <select value={page} disabled={changed} aria-label={t('跳转到段','Go to part')} onChange={e=>setPage(+e.target.value)}>{Array.from({length:data.pages},(_,n)=><option value={n} key={n}>{n+1} / {data.pages}</option>)}</select>
 <button type="button" aria-label={t("下一段","Next part")} disabled={page+1>=data.pages || changed} onClick={()=>setPage(page+1)}><ChevronRight size={15}/></button></div>
 <pre key={loaded} tabIndex={0}>{data.text}</pre>
 </>}
 </ModalDialog>;
}
export function MergeDraft({file,close,apply}:{file:{base?:string;draft:string;path:string};close:()=>void;apply:(merged:string,disk:string,hash:string)=>Promise<void>}){
 const [data,setData]=useState<Commands["read_file"]["result"]>(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [basePair,setBasePair]=useState<{base?:string;draft:string}>(file);
 const [manual,setManual]=useState<string>();
 const [latest,setLatest]=useState<Commands["read_file"]["result"]>();
 const [discard,setDiscard]=useState<"reset"|"close">();
 const [index,setIndex]=useState(0),[choices,setChoices]=useState<Record<number,Side>>({});
 useEffect(()=>{
   let active=true;
   invoke("read_file",{path:file.path}).then(res=>{
     if(!active)return;if(res.missing)throw Error(t("文件不可用","File unavailable"));setData(res)
   }).catch(e=>{if(active)setError(String(e))});
   return ()=>{active=false};
 },[file]);
 const parts=useMemo(()=>data?differences(basePair.base,basePair.draft,data.content):[],[basePair,data]);
 const changes=useMemo(()=>parts.filter((p):p is Change=>typeof p!=="string"),[parts]);
 const current=changes[index];
 const chosen=(i:number)=>choices[i]??suggested(changes[i]);
 const left=changes.filter((_,i)=>!chosen(i)).length;
 const generated=useMemo(()=>!left && data?combine(parts,choices):"",[left,data,parts,choices]);
 const merged=manual??generated;
 const dismiss=()=>{
   if(busy)return;
   if(discard){setDiscard(undefined);return}
   if(manual!==undefined || basePair!==file || Object.keys(choices).length)setDiscard("close");else close();
 };
 function compareAgain(){
   if(!data || !latest || busy)return;
   setBasePair({base:data.content,draft:merged});
   setData(latest);setLatest(undefined);setError("");setIndex(0);setChoices({});setManual(undefined);
 }
 async function confirm(){
   if(!data||busy||left)return;setBusy(true);setError("");
   try{
     const text=merged;
     if(new TextEncoder().encode(text).length>32*1024*1024)throw Error(t("合并结果超过 32 MiB，请另存为。","Merge exceeds 32 MiB. Use Save As."));
     const latest=await invoke("read_file",{path:file.path});
     if(latest.missing)throw Error(t("磁盘文件不可用。当前合并稿已保留。","File unavailable. Your merged text is preserved."));
     if(latest.hash!==data.hash){
       setLatest(latest);
       throw Error(t("磁盘再次变更，未写入。可用当前合并稿和最新磁盘版本重新比较。","The disk file changed again. Nothing saved. Compare the current merge with the latest version."));
     }
     await apply(text,data.content,data.hash);
     close();
   }catch(e){setError(String(e));setBusy(false)}
 }
 const title=t("核对外部修改","Review external edits");
 return <ModalDialog label={title} onClose={dismiss} className="doc-review" busy={busy}>
 <header><h2>{title}</h2><button type="button" aria-label={t("关闭","Close")} disabled={busy} onClick={dismiss}><X size={16}/></button></header>
 {error&&<p role="alert">{error}</p>}
 {data&&<>
 <p>{basePair.base===undefined?t("无法取得原始底稿，请完整核对两个版本。","No common base is available. Review both versions in full."):t("已预选单侧修改。逐段选择要保留的内容，确认后自动保存合并结果。","One-sided edits are preselected. Choose each remaining change before confirming and saving.")}</p>
 {current?<><div className="doc-review-nav"><span>{index+1} / {changes.length} · {t("底稿行","Base line")} {current.line}</span>
 <button type="button" disabled={!index} onClick={()=>setIndex(index-1)}>{t("上一处","Previous")}</button>
 <button type="button" disabled={index+1>=changes.length} onClick={()=>setIndex(index+1)}>{t("下一处","Next")}</button>
 {!!left&&<button type="button" onClick={()=>setIndex(changes.findIndex((_,i)=>!chosen(i)))}>{t("待确认","Pending")} · {left}</button>}</div>
 <div className="review-pair" key={index}>{(["draft","disk"] as const).map(side=><div key={side}>
 <button type="button" aria-pressed={chosen(index)===side} disabled={busy||manual!==undefined} onClick={()=>setChoices({...choices,[index]:side})}>
 {chosen(index)===side?"✓ ":""}{side==="draft"?t("保留我的草稿","Use my draft"):t("采用磁盘版本","Use disk version")}</button>
 <pre tabIndex={0}>{current[side]||t("（此处为空）","(empty)")}</pre></div>)}</div>
 {current.base!==undefined&&<details><summary>{t("查看共同底稿","Show common base")}</summary><pre tabIndex={0}>{current.base||t("（此处为空）","(empty)")}</pre></details>}</>:<p>{t("两个版本内容相同。","The two versions are identical.")}</p>}
 {!left?<div className="doc-merge-final">
    <label>{t("最终稿预览与编辑","Preview and edit merged text")}
      <textarea disabled={busy} rows={8} value={merged} onChange={e=>{
        const value=e.target.value;
        setManual(generated.includes("\r\n") && !/(^|[^\r])\n/.test(generated)?value.replace(/\n/g,"\r\n"):value);
      }}/>
    </label>
    {manual!==undefined && <div className="doc-review-nav"><button type="button" disabled={busy} onClick={()=>setDiscard("reset")}>{t("还原逐段选择结果","Restore section choices")}</button></div>}
 </div>:<p>{t("完成逐段选择后，可在最终稿中自由修改及合并两版句子。","Choose each part first, then combine sentences from both versions in the editable preview.")}</p>}
 </>}
 {latest && !left && <div className="doc-review-nav"><button type="button" disabled={busy} onClick={compareAgain}>{t("保留当前合并稿，重新比较","Keep merged text and compare again")}</button></div>}
 {discard ? <div className="modal-actions">
   <p role="alert">{discard==="reset"?t("放弃手动编辑，恢复逐段选择？","Discard manual changes and restore selections?"):t("放弃本次合并？原草稿仍保留。","Discard the merge? The original draft is kept.")}</p>
   <button type="button" className="button" autoFocus onClick={()=>setDiscard(undefined)}>{t("继续编辑","Keep editing")}</button>
   <button type="button" className="button" onClick={()=>{if(discard==="close")close();else {setManual(undefined);setDiscard(undefined)}}}>{t("确认放弃","Discard")}</button>
 </div>:<div className="modal-actions"><button type="button" className="button" disabled={busy} onClick={dismiss}>{t("取消","Cancel")}</button><button type="button" className="button primary" disabled={!data||busy||!!left||!!latest} onClick={()=>void confirm()}>{t("确认合并并保存","Merge and save")}</button></div>}
 </ModalDialog>
}
