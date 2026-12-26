import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  Images,
  ChevronLeft,
  ChevronRight,
  Download,
  ScanText,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { translate as t } from "../i18n";
import type { LibraryDocument } from "../library";
import { ConfirmChatImage } from "../assistant/ChatImagePicker";
import type { Settings } from "../types";
import { imageName, label } from "./mediaTypes";
import "./image-reader.css";
import {Backlinks,type GoToNote} from "./NoteLinks";
import {ImageStrip,GalleryImage} from "./ImageStrip";

interface Analysis {
  model: string;
  question: string;
  result: string;
  error: string;
  pending: boolean;
  saving: boolean;
}
const empty: Analysis = {
  model: "",
  question: "",
  result: "",
  error: "",
  pending: false,
  saving: false,
};
// Requests can finish while another image or workspace is on screen.
const analyses = new Map<string, Analysis>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function update(id: string, patch: Partial<Analysis>) {
  const next = { ...(analyses.get(id) ?? empty), ...patch };
  if (Object.values(next).some(Boolean)) analyses.set(id, next);
  else analyses.delete(id);
  listeners.forEach((listener) => listener());
}

function CorrectableText({text,photo,open}:{text:string;photo?:LibraryDocument;open:(doc:LibraryDocument)=>void}){
  const [draft,edit]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [saved,setSaved]=useState<LibraryDocument>();
  const [message,say]=useState("");
  const box=useRef<HTMLTextAreaElement>(null);
  const copy=async()=>{
    const el=box.current;
    const selected=el?.value.slice(el.selectionStart,el.selectionEnd) || window.getSelection()?.toString() || "";
    const part=selected && (draft??text).includes(selected) ? selected : "";
    try{await navigator.clipboard.writeText(part || draft || text);say(part?t("已复制选中文字","Selection copied"):t("已复制全文","Text copied"));}
    catch{say(t("复制失败，请选中文字手动复制。","Select and copy the text manually."));}
  };
  const save=async()=>{
    if(!photo||busy||!draft?.trim()) return;
    setBusy(true);say("");
    try {
      const title=Array.from(label(photo.title)).slice(0,70).join("")+t(" · 文字校对.md"," · Corrected text.md");
      const doc=await invoke<LibraryDocument>("library_create_document",{projectId:photo.projectId,title,content:draft});
      setSaved(doc);edit(undefined);say(t("校对稿已另存，保留原识别结果。","Corrected note saved. Original OCR preserved."));
    } catch(e){say(String(e))}finally{setBusy(false)}
  };
  return <>
    <p className="picture-copy" tabIndex={0} style={{userSelect:"text"}}>{text || t("未识别到文字", "No text detected")}</p>
    {text && <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
      <button type="button" onMouseDown={e=>e.preventDefault()} onClick={copy}>{t("复制选字或全文","Copy selection or all")}</button>
      {photo && draft===undefined && <button type="button" onClick={()=>{edit(text);say("")}}>{t("另存校对稿","Correct a copy")}</button>}
      {draft!==undefined && <>
        <textarea ref={box} value={draft} disabled={busy} onChange={e=>edit(e.target.value)} rows={6} style={{width:"100%"}} aria-label={t("校对文字","Corrected text")}/>
        <button type="button" disabled={busy||!draft.trim()} onClick={save}>{t("另存为新笔记","Save as new note")}</button>
        <button type="button" disabled={busy} onClick={()=>edit(undefined)}>{t("取消校对","Cancel correction")}</button>
      </>}
      {message && <small role="status">{message}</small>}
      {saved && <button type="button" onClick={()=>open(saved)}>{t("打开校对稿","Open corrected note")}</button>}
    </div>}
  </>
}

function PendingImageText({ photo,open }: { photo: LibraryDocument;open:(doc:LibraryDocument)=>void }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ running: boolean; text: string | null } | null>(null);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check(start: boolean) {
      try {
        const next = await invoke<{ running: boolean; text: string | null }>("media_image_ocr", {
          projectId: photo.projectId, documentId: photo.id, start,
        });
        if (!active) return;
        setResult(next);
        if (next.running) timer = setTimeout(() => void check(false), 2000);
      } catch (e) {
        if (active) setFailure(String(e));
      }
    }
    setFailure("");
    setResult(null);
    void check(attempt > 0);
    return () => { active = false; clearTimeout(timer); };
  }, [photo.projectId, photo.id, attempt]);
  if (result?.text != null) return <CorrectableText text={result.text} photo={photo} open={open}/>;
  return <>
    <p className="picture-copy" role="status">
      {failure || (!result ? t("正在查看文字识别状态…", "Checking text recognition…") :
        result.running ? t("正在后台识别文字，原图可继续使用。", "Recognizing text in the background. Your image is ready to use.") :
        t("文字识别尚未完成，原图已保存。", "Text recognition is incomplete. Your image is saved."))}
    </p>
    {(failure || (result && !result.running)) && <button onClick={() => setAttempt(n => n + 1)}>{t("重试文字识别", "Retry text recognition")}</button>}
  </>;
}

import Multimodal,{visionChoice,type VisionTarget} from "../Multimodal";
import {modelsFor,type ModelCatalog} from "../modelCatalog";
interface ViewerProps {
  catalog?: ModelCatalog;
  path: string;
  content: string;
  documents: LibraryDocument[];
  defaultModel?: string;
  citationLine?: number;
  onEditImage?: (doc: LibraryDocument) => void;
  onReady?: (element: HTMLElement) => void;
  onReference?: GoToNote;
  open: (doc: LibraryDocument) => void;
  append: (text: string) => Promise<void> | void;
}
export default function MediaViewer({
  catalog,
  path,
  content,
  documents,
  defaultModel,
  citationLine,
  onReady,
  onEditImage,
  open,
  onReference,
  append,
}: ViewerProps) {
  const images = documents
    .filter((d) => d.status === "ready" && imageName(d.path))
    .sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true }),
    );
  const pos = images.findIndex((d) => d.path === path);
  const photo = images[pos];
  const id = JSON.stringify([photo?.projectId, photo?.id ?? path]);
  const draft = useSyncExternalStore(
    subscribe,
    () => analyses.get(id) ?? empty,
  );
  const [panel, setPanel] = useState<"text" | "analysis" | "gallery" | null>(() =>
    citationLine ? "text" : analyses.has(id) ? "analysis" : null,
  );
  const [src, setSource] = useState("");
  const [error, setError] = useState("");
  const [compare,setCompare]=useState<LibraryDocument>()
  const [caption,setCaption]=useState("")
  const [references,setReferences]=useState(false)
  const [zoom, setZoom] = useState(false);
  const [history, setHistory] = useState<
    { mode: string; model: string; referenceName?: string; requestId: string }[]
  >([]);
  useEffect(() => {
    let current = true;
    setHistory([]);
    if (photo && onEditImage)
      invoke<typeof history>("image_generation_history", {
        projectId: photo.projectId,
        documentId: photo.id,
      })
        .then((rows) => {
          if (current) setHistory(rows);
        })
        .catch(() => {});
    return () => {
      current = false;
    };
  }, [photo?.projectId, photo?.id, onEditImage]);
  const name = label(photo?.title ?? path.split("/").pop() ?? path);
  const body = content.split(/^## 图中文字\s*$/m)[1] ?? "";
  const [ocr, ...saved] = body.split(/^## (模型描述|Model description|图注|Caption)\s*$/m);
  const notes = saved.flatMap((s,i)=>i%2 ? [{name:saved[i-1],text:s}] : [])
  async function addCaption(){
    if(draft.saving||!caption.trim())return
    update(id,{saving:true,error:""})
    try{
      await append("\n\n## "+t("图注","Caption")+"\n\n"+caption.trim().replace(/\s*\n\s*/g," ")+"\n")
      setCaption("")
    }catch(reason){update(id,{error:String(reason)})}
    finally{update(id,{saving:false})}
  }
  useEffect(() => {
    let active = true;
    setError("");
    setSource("");
    invoke<string>("resolve_image", {
      documentPath: path,
      url: "assets/preview.jpg",
    })
      .then((value) => {
        if (active) setSource(value);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [path]);
  useEffect(() => {
    if (citationLine) setPanel("text");
  }, [citationLine]);
  function move(delta: number) {
    if (pos >= 0 && images[pos + delta]) open(images[pos + delta]);
  }
  const reviewRequest = useRef(0);
  const [loadingReview, setLoadingReview] = useState(false);
  const [review, setReview] = useState<{
    id: string;
    endpoint: string;
    catalog?:ModelCatalog;reference?:string;
    configuredModel: string;
    model: string;
    question: string;
  }>();
  useEffect(() => {
    setReview(undefined);
    setLoadingReview(false);
    return () => {
      reviewRequest.current++;
    };
  }, [id]);
  async function reviewImage() {
    if (!photo || !src || draft.pending || loadingReview) return;
    const request = ++reviewRequest.current;
    setLoadingReview(true);
    update(id, { error: "" });
    try {
      const { chat,modelCatalog } = await invoke<Settings>("get_settings");
      const reference=draft.model.startsWith("ink:model:")?draft.model:"";
      const target=visionChoice(modelCatalog,reference);
      if(reference&&!target)throw Error(t("请重新选择多模态模型","Select a multimodal model again"));
      if (request !== reviewRequest.current) return;
      if (!target&&(!chat.enabled || !chat.baseUrl))
        throw Error(
          t(
            "请在模型设置中启用问答服务。",
            "Enable the chat service in model settings.",
          ),
        );
      setReview({
        id,
        catalog:modelCatalog,reference:target?.reference,
        endpoint: target?.address||chat.baseUrl,
        configuredModel: chat.model,
        model: draft.model.trim() || chat.model,
        question:
          draft.question.trim() ||
          t("描述图片中可见的内容。", "Describe what is visible in the image."),
      });
    } catch (reason) {
      if (request === reviewRequest.current)
        update(id, { error: String(reason) });
    } finally {
      if (request === reviewRequest.current) setLoadingReview(false);
    }
  }
  async function analyze(model: string, previewHash: string,target?:VisionTarget) {
    if (!photo || review?.id !== id || analyses.get(id)?.pending) return;
    setReview(undefined);
    update(id, { pending: true, error: "" });
    try {
      const result = await invoke<string>("media_describe", {
        projectId: photo.projectId,
        documentId: photo.id,
        question: review.question,
        configuredModel: review.configuredModel,
        consent: {
          documentId: photo.id,
          model,
          previewHash,
          ...(target?{reference:target.reference}:{}),
          baseUrl: target?.address||review.endpoint,
        },
      });
      update(id, { result });
    } catch (reason) {
      update(id, { error: String(reason) });
    } finally {
      update(id, { pending: false });
    }
  }
  async function save() {
    if (draft.saving || !draft.result) return;
    update(id, { saving: true, error: "" });
    try {
      await append(
        "\n\n## " +
          t("模型描述", "Model description") +
          "\n\n" +
          draft.result +
          "\n",
      );
      update(id, { result: "", question: "" });
      setPanel("text");
    } catch (reason) {
      update(id, { error: String(reason) });
    } finally {
      update(id, { saving: false });
    }
  }
  return (
    <section
      ref={(element) => {
        if (element) onReady?.(element);
      }}
      className="picture-reader"
      tabIndex={0}
      aria-label={t("图片查看器", "Image viewer")}
      onKeyDown={(e) => {
        if (
          review ||
          e.altKey ||
          e.metaKey ||
          e.ctrlKey ||
          (e.target as Element).closest(
            "input, textarea, select, [contenteditable=true]",
          )
        )
          return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          move(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className={"nt-reader"+(panel ? " has-tools":"")+(panel==="gallery"&&compare?" is-split":"")}>
      <div className={"picture-stage" + (zoom ? " is-zoomed" : "")}>
        {src ? (
          <img src={src} alt={name} onDoubleClick={() => setZoom(!zoom)} />
        ) : (
          !error && (
            <span role="status">{t("正在打开图片…", "Opening image…")}</span>
          )
        )}
      </div>
      {panel==="gallery"&&compare&&<div className={"picture-stage"+(zoom?" is-zoomed":"")}><GalleryImage key={compare.id} item={compare}/></div>}
      </div>
      <div
        className="picture-controls"
        role="group"
        aria-label={t("图片操作", "Image actions")}
      >
        {images.length > 1 && pos >= 0 && (
          <div
            className="picture-pages"
            aria-label={t("当前空间的图片", "Images in this space")}
          >
            <button
              disabled={pos === 0}
              onClick={() => move(-1)}
              aria-label={panel==="gallery"?t("空间上一张","Previous in space"):t("上一张", "Previous image")}
            >
              <ChevronLeft />
            </button>
            <span title={t("当前空间的图片", "Images in this space")}>
              {panel==="gallery" && t("空间 ","Space ")}{pos + 1} / {images.length}
            </span>
            <button
              disabled={pos === images.length - 1}
              onClick={() => move(1)}
              aria-label={panel==="gallery"?t("空间下一张","Next in space"):t("下一张", "Next image")}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        {photo&&<button aria-expanded={panel==="gallery"} onClick={()=>setPanel(panel==="gallery"?null:"gallery")}><Images/>{t("图库","Gallery")}</button>}
        {history.length > 0 && (
          <details>
            <summary>
              {t("生成记录", "Image history")} · {history.length}
            </summary>
            {history.map((entry) => (
              <p key={entry.requestId}>
                {entry.mode === "edit"
                  ? t("参考图改图", "Image edit")
                  : t("文字生图", "From text")}{" "}
                · {entry.model}
                {entry.referenceName && ` · ${entry.referenceName}`}
              </p>
            ))}
          </details>
        )}
        {onEditImage && photo && (
          <button disabled={!src} onClick={() => onEditImage(photo)}>
            <Sparkles />
            {t("用这张图改", "Edit this image")}
          </button>
        )}
        <button disabled={!src} onClick={() => setZoom(!zoom)}>
          {zoom ? <ZoomOut /> : <ZoomIn />}
          {zoom ? t("适应窗口", "Fit") : t("放大", "Zoom")}
        </button>
        <button
          disabled={!photo}
          onClick={() =>
            void invoke("media_export_original", {
              documentId: photo.id,
            }).catch((e) => setError(String(e)))
          }
        >
          <Download />
          {t("导出原图", "Export original")}
        </button>
        <button
          aria-expanded={panel === "text"}
          onClick={() => setPanel(panel === "text" ? null : "text")}
        >
          <ScanText />
          {t("查看文字", "View text")}
        </button>
        <button
          aria-expanded={panel === "analysis"}
          onClick={() => setPanel(panel === "analysis" ? null : "analysis")}
        >
          <Sparkles />
          {t("分析图片", "Analyze image")}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {panel==="gallery"&&photo&&<ImageStrip images={images} photo={photo} open={open} compare={compare} onCompare={setCompare} onClose={()=>setPanel(null)}/>}
      {panel && panel!=="gallery" && (
        <section
          className="picture-panel"
          aria-label={
            panel === "text"
              ? t("图片文字", "Image text")
              : t("图片分析", "Image analysis")
          }
        >
          <header>
            <strong>
              {panel === "text"
                ? t("图中文字", "Recognized text")
                : t("分析图片", "Analyze image")}
            </strong>
            <button
              aria-label={t("收起", "Collapse")}
              onClick={() => setPanel(null)}
            >
              <X size={16} />
            </button>
          </header>
          {panel === "text" ? (
            <>
              {photo && ocr.trim() === "（本机文字识别未完成）"
                ? <PendingImageText key={id} photo={photo} open={open}/>
                : <CorrectableText key={id} text={ocr.trim()} photo={photo} open={open}/>}
              {notes.length > 0 && (
                <>
                  {notes.map((s, i) => (
                    <div key={i}><strong>{s.name==="Caption"||s.name==="图注"?t("图注","Caption"):t("已保存的描述", "Saved descriptions")}</strong>
                    <p className="picture-copy">{s.text.trim()}</p></div>
                  ))}
                </>
              )}
              <label>{t("添加图注","Add caption")}
                <input value={caption} disabled={draft.saving} maxLength={1000} placeholder={t("记录地点、人物或感受…","Place, people, thoughts…")} onChange={e=>setCaption(e.target.value)}/>
              </label>
              <div className="picture-send">
                {photo&&onReference&&<button aria-expanded={references} onClick={()=>setReferences(!references)}>{t("查看引用笔记","Show references")}</button>}
                <button className="picture-primary" disabled={draft.saving||!caption.trim()} onClick={()=>void addCaption()}>{t("保存图注","Save caption")}</button>
              </div>
              {draft.error&&<p role="alert">{draft.error}</p>}
              {photo&&onReference&&references&&<Backlinks current={photo} documents={documents} open={onReference}/>}
            </>
          ) : (
            <>
              <div className="picture-model">
                {src && (
                  <img src={src} alt={t("将发送的预览", "Preview to send")} />
                )}
                {modelsFor(catalog,"vision").length?<Multimodal catalog={catalog} selected={draft.model.startsWith("ink:model:")?draft.model:""} choose={model=>update(id,{model})} disabled={draft.pending||draft.saving}/>:<label>
                  {t("多模态", "Multimodal")}
                  <input
                    placeholder={
                      defaultModel ||
                      t("使用已配置的问答模型", "Use configured chat model")
                    }
                    value={draft.model}
                    disabled={draft.pending || draft.saving}
                    onChange={(e) => update(id, { model: e.target.value })}
                  />
                </label>}
              </div>
              <label>
                {t("问题", "Question")}
                <textarea
                  rows={2}
                  placeholder={t(
                    "想了解图中的什么？",
                    "What would you like to know about this image?",
                  )}
                  value={draft.question}
                  disabled={draft.pending || draft.saving}
                  onChange={(e) => update(id, { question: e.target.value })}
                />
              </label>
              <div className="picture-send">
                <small>
                  {t(
                    "发送时，问答服务会收到上方预览和问题。",
                    "Sending shares the preview and question with your chat service.",
                  )}
                </small>
                <button
                  className="picture-primary"
                  disabled={
                    !src ||
                    !photo ||
                    draft.pending ||
                    draft.saving ||
                    loadingReview
                  }
                  onClick={() => void reviewImage()}
                >
                  {draft.pending
                    ? t("分析中…", "Analyzing…")
                    : t("核对并发送", "Review and send")}
                </button>
              </div>
              {draft.error && <p role="alert">{draft.error}</p>}
              {draft.result && (
                <div className="picture-result">
                  <p className="picture-copy">{draft.result}</p>
                  <button
                    disabled={draft.saving || draft.pending}
                    onClick={() => void save()}
                  >
                    {t("保存描述并用于检索", "Save description for search")}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {review &&
        review.id === id &&
        photo &&
        createPortal(
          <ConfirmChatImage
            photo={photo}
            catalog={review.catalog} initialReference={review.reference}
            endpoint={review.endpoint}
            defaultModel={review.model}
            imageQuestion={review.question}
            onClose={() => setReview(undefined)}
            onConfirm={(model, hash,target) => void analyze(model, hash,target)}
          />,
          document.body,
        )}
    </section>
  );
}
