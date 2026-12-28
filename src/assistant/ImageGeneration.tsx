import Storyboard from "./Storyboard";
import { workReady } from "../companion/StudyGifts";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { confirm } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
  BookMarked,
  Check,
  Clapperboard,
  PanelsTopLeft,
  RefreshCw,
  ChevronDown,
  ImagePlus,
  LoaderCircle,
  Settings2,
  X,
} from "lucide-react";
import { systemMessage, translate as t } from "../i18n";
import type { LibraryDocument, LibraryProject } from "../library";
import { layout } from "../library/Organization";
import ModalDialog from "../ModalDialog";
import InsertSavedImage from "./InsertSavedImage";
import ImageEditReference, { type Reference } from "./ImageEditReference";
import ImageRegionEditor from "./ImageRegionEditor";
import { retainImageSurroundings, selectionMask, type ImageRegion } from "./imageRegion";
import "./image-generation.css";
import { DeskTabs, RecentCreations, Recipes, type StudioTab } from "./CreationDesk";
import VideoStudio from "./VideoStudio";
import PromptComposition from "./PromptComposition";
import StudioWorks, { discardWork } from "./StudioWorks";
import { defaults, emptyClip, readRecipe, saveCandidate, type ImageRecord, type Recipe, type VideoRun } from "./creationFlow";

type Config = { modelReference?: string; baseUrl: string; model: string; useChatKey: boolean };
type Settings = {
  config: Config;
  editConfig?: Config | null;
  chatBaseUrl: string;
  chatEnabled: boolean;
  hasKey: boolean;
};
type Receipt = {
  document: LibraryDocument;
  existing: boolean;
  actualFolder: string | null;
  warning: string | null;
};
export interface ImageQuitGuard {
  confirmExit: () => Promise<boolean>;
  cancelGeneration: () => Promise<void>;
  resume?: () => void;
}
interface Origin {
  requestId: string;
  model: string;
  mode: "generate" | "edit";
  referenceName?: string;
  referenceDocument?: string;
  referenceHash?: string;
  parentRequest?: string;
  taskKey?: string;
  topicScope?: { projectId: string; pageId: string; revision: number };
}
interface Version {
  recipe?: Recipe;
  persisted?: boolean;
  url: string;
  prompt: string;
  before: Reference | null;
  origin: Origin;
  receipt?: Receipt;
  reviewFullImage?: boolean;
  region?: ImageRegion;
  rawUrl?: string;
  colorOnly?: boolean;
}
type ImageDraft = {
  prompt: string;
  mode: "generate" | "edit";
  source?: Reference["source"];
  reselectName?: string;
};
// Only user inputs survive closing a tool in the running app. Never cache image bytes or keys.
const imageDrafts = new Map<string, ImageDraft>();

interface Props {
  settingsRevision?: number;
  onOpenSettings?: () => void;
  conversationId?: string;
  documents?: LibraryDocument[];
  initialReference?: LibraryDocument;
  startInEditMode?: boolean;
  inlineReference?: Reference;
  onAnnotate?: () => void;
  onReplaceOccurrence?: (photo: LibraryDocument) => Promise<void>;
  taskKey?: string;
  topicScope?: { projectId: string; pageId: string; revision: number };
  onAttempt?: (mode: "generate" | "edit", requestId: string) => void;
  onSaved?: (receipt: Receipt, requestId: string) => void;
  quitGuard?: RefObject<ImageQuitGuard | null>;
  projects: LibraryProject[];
  projectId?: string;
  initialFolder?: string;
  initialRecord?:import("./creationFlow").CreationRecord;
  initialPrompt?: string;
  onRefresh: () => Promise<unknown>;
  onOpen: (doc: LibraryDocument) => void;
}
export function ImageGenerationTool({ disabled, onOpen }: {disabled: boolean; onOpen: () => void}) {
  return <button className="image-gen-trigger" type="button" disabled={disabled} onClick={onOpen}
    aria-label={t("图片与视频", "Image & video")} title={t("图片、视频与创作流程", "Images, videos and workflows")}>
    <ImagePlus size={16}/><span className="composer-tool-label">{t("图片与视频", "Image & video")}</span>
  </button>;
}

export default function ImageGeneration({
  projects,
  projectId,
  initialFolder = "",
  initialRecord,
  initialPrompt = "",
  documents = [],
  initialReference,
  startInEditMode = false,
  inlineReference,
  onAnnotate,
  onReplaceOccurrence,
  conversationId,
  taskKey,
  topicScope,
  onAttempt,
  onSaved,
  onRefresh,
  settingsRevision,
  onOpenSettings,
  onOpen,
  onClose,
  quitGuard,
}: Props & { onClose: () => void }) {
  const [draftKey] = useState(() =>
    JSON.stringify([
      projectId ?? "",
      conversationId ?? "",
      taskKey ?? "",
      initialReference?.id ?? "",
      inlineReference?.noteSource?.target ?? null,
      topicScope?.pageId ?? "",
      topicScope?.revision ?? 0,
      initialRecord?.id, initialPrompt,
      startInEditMode,
    ]),
  );
  const [restored] = useState(() => imageDrafts.get(draftKey));
  const writable = projects.filter((p) => !p.archived);
  const [project, setProject] = useState(
    writable.find((p) => p.id === projectId)?.id ?? writable[0]?.id ?? "",
  );
  // Keep creative history bound to the originating space even when
  // exporting an individual candidate to a different destination.
  const [studioProject] = useState(projectId ?? project);
  const studio = !taskKey && !topicScope && !inlineReference && !onReplaceOccurrence;
  const [tab, setTab] = useState<StudioTab>("image");
  const [activeWork,setActiveWork]=useState("");
  const [workAsset,setWorkAsset]=useState("");
  const workDirty=useRef(false);
  const collect=(id:string)=>{setWorkAsset(id);setTab("works")};
  async function changeTab(next:StudioTab){
    if(next===tab)return;
    if(workDirty.current && !await discardWork())return;
    setWorkAsset("");
    setTab(next);
  }
  const scrollArea=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(scrollArea.current)scrollArea.current.scrollTop=0;},[tab]);
  const [clip, setClip] = useState(emptyClip);
  const [videoBusy, setVideoBusy] = useState(false);
  const [run, setRun] = useState<VideoRun|null>(null);
  const [recipe, setRecipe] = useState<Recipe>(()=>defaults()[0]);
  const [flow, setFlow] = useState<Recipe>();
  const [folder, setFolder] = useState(initialFolder);
  const [destinations, setDestinations] = useState<string[] | null>(null);
  const [folderError, setFolderError] = useState("");
  const [folderAttempt, setFolderAttempt] = useState(0);
  const openAfterDiscard = useRef<LibraryDocument | null>(null);
  const [decision, setDecision] = useState<
    "close" | "replace" | "send-edit" | "send-text" | "stop" | null
  >(null);
  const [mode, setMode] = useState<"generate" | "edit">(
    inlineReference || startInEditMode || initialReference ? "edit" : restored?.mode ?? "generate",
  );
  const initialReferenceConsumed = useRef(false);
  const [reference, setReference] = useState<Reference | null>(inlineReference ?? null);
  const [loadingReference, setLoadingReference] = useState(false);
  const [invalidRegion, setInvalidRegion] = useState(false);
  const [insertions, setInsertions] = useState<Record<string,string>>({});
  const [region, setRegion] = useState<ImageRegion | null>(null);
  useEffect(() => setRegion(null), [reference?.url]);
  const [minimized, minimize] = useState(false);
  const [attempt, setAttempt] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [recoloring, setRecoloring] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [versionId, setVersionId] = useState("");
  const [actualSize, setActualSize] = useState(false);
  const [compareId, setCompareId] = useState("");
  const comparison = versions.find(v => v.origin.requestId === compareId && compareId !== versionId);
  const version = versions.find((v) => v.origin.requestId === versionId);
  const [service, setService] = useState<Settings | null>(null);
  const [config, setConfig] = useState<Config>({
    baseUrl: "",
    model: "",
    useChatKey: false,
  });
  const [editConfig, setEditConfig] = useState(false);
  const [key, setKey] = useState("");
  const [prompt, setPrompt] = useState(restored?.prompt ?? initialPrompt);
  const [title, setTitle] = useState("");
  const [preview, setPreview] = useState("");
  const [previewPrompt, setPreviewPrompt] = useState("");
  const [revising, setRevising] = useState(false);
  const [pixels, setPixels] = useState<{url: string; size: string}>();
  const showingPreview = Boolean(preview) && !revising;
  const promptField = useRef<HTMLTextAreaElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [working, setWorking] = useState<"generate" | "save" | "">("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const active = useRef("");
  useEffect(() => {
    if (working !== "generate") return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  },[working]);
  const stopTarget = useRef("");
  const restoredDocument = restored?.source
    ? documents.find(
        (d) =>
          d.id === restored.source!.documentId &&
          d.projectId === restored.source!.projectId &&
          d.status === "ready",
      )
    : undefined;
  const [missingReference, setMissingReference] = useState(
    restored?.reselectName ??
      (restored?.source && !restoredDocument
        ? t("空间图片", "Space image")
        : ""),
  );
  const saving = useRef(false);
  const saveFinished = useRef<Promise<void> | null>(null);
  const unsavedPreview = useRef(false);
  useLayoutEffect(() => {
    if (!quitGuard) return;
    let confirmedRequest = "";
    const guard: ImageQuitGuard = {
      resume: () => minimize(false),
      async confirmExit() {
        await saveFinished.current;
        if(workDirty.current && !await discardWork())return false;
        if (!active.current && !unsavedPreview.current) return true;
        confirmedRequest = active.current;
        const generating = !!confirmedRequest;
        return confirm(
          generating
            ? t(
                "退出后将无法保留本次生图结果。",
                "Quitting will discard the result of this generation.",
              )
            : t(
                "这张图片尚未保存到空间。退出后将丢失预览。",
                "This image has not been saved to a space. Quitting will discard the preview.",
              ),
          {
            title: t("退出 Inkstone？", "Quit Inkstone?"),
            kind: "warning",
            okLabel: t("放弃并退出", "Discard and quit"),
            cancelLabel: generating
              ? t("继续生成", "Keep generating")
              : t("返回预览", "Back to preview"),
          },
        );
      },
      async cancelGeneration() {
        const requestId = active.current;
        if (requestId && requestId === confirmedRequest) {
          active.current = "";
          await invoke("image_generation_cancel", { requestId }).catch(
            () => {},
          );
        }
      },
    };
    quitGuard.current = guard;
    return () => {
      if (quitGuard.current === guard) quitGuard.current = null;
    };
  }, [quitGuard]);
  const destinationName =
    projects.find((p) => p.id === (receipt?.document.projectId ?? project))
      ?.title ?? "";
  const describeError = (err: unknown) =>
    systemMessage(String(err instanceof Error ? err.message : err));

  useEffect(() => {
    let current = true;
    // A manually entered key is valid only for the currently visible service.
    setKey("");
    setService(null);
    setConfig({ baseUrl: "", model: "", useChatKey: false });
    invoke<Settings>("image_generation_settings")
      .then((value) => {
        if (!current) return;
        setService(value);
        const preferred=mode==="edit" ? value.editConfig ?? value.config : value.config;
        setConfig(preferred);
        setEditConfig(!preferred.model && !onOpenSettings);
      })
      .catch((err) => current && setError(describeError(err)));
    return () => {
      current = false;
    };
  }, [reload,mode,settingsRevision]);
  useEffect(
    () => () => {
      const requestId = active.current;
      active.current = "";
      if (requestId)
        void invoke("image_generation_cancel", { requestId }).catch(() => {});
    },
    [],
  );
  useEffect(() => {
    let current = true;
    setDestinations(null);
    setFolderError("");
    if (project)
      layout(project)
        .then((value) => {
          if (!current) return;
          setDestinations(value.folders);
          setFolder((existing) =>
            value.folders.includes(existing) ? existing : "",
          );
        })
        .catch((err) => current && setFolderError(describeError(err)));
    return () => {
      current = false;
    };
  }, [project, folderAttempt]);
  async function generate() {
    if (
      active.current ||
      saving.current ||
      !service ||
      (mode === "edit" && (!reference || loadingReference || invalidRegion)) ||
      !prompt.trim() ||
      !config.model.trim() ||
      !config.baseUrl.trim()
    )
      return;
    const requestId = crypto.randomUUID();
    active.current = requestId;
    setAttempt(requestId);
    const began = Date.now();
    setElapsed(0);
    let stopListening: (() => void) | undefined;
    setWorking("generate");
    setError("");
    try {
      const input = mode === "edit" ? reference : null;
      let inputHash = input?.source?.hash;
      if (input && !inputHash) {
        const bytes = Uint8Array.from(
          atob(input.url.slice(input.url.indexOf(",") + 1)),
          (c) => c.charCodeAt(0),
        );
        inputHash = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");
      }
      if (active.current !== requestId) return;
      const origin: Origin = {
        requestId,
        mode,
        model: config.model.trim(),
        referenceName: input?.name.replace(/[\\/]/g, " ").slice(0, 240),
        referenceDocument: input?.source?.documentId,
        referenceHash: inputHash,
        parentRequest: input?.parentRequest,
        taskKey: taskKey ?? (conversationId ? `chat-image:${conversationId}` : undefined),
        topicScope,
      };
      if (onAttempt) {
        stopListening = await listen<string>(
          "image-request-started",
          (event) => {
            if (event.payload === requestId) onAttempt(mode, requestId);
          },
        );
        if (active.current !== requestId) return;
      }
      const mask = input && region?.sendMask ? await selectionMask(input.url, region) : undefined;
      if (active.current !== requestId) return;
      let image = await invoke<string>("image_generation_preview", {
        ...(mask ? {mask} : {}),
        requestId,
        config,
        apiKey: config.useChatKey ? null : key || null,
        prompt: prompt.trim(),
        ...(topicScope ? { topicScope } : {}),
        ...(input
          ? {
              reference: input.noteSource
                ? { kind: "note", ...input.noteSource }
                : input.source
                ? { kind: "managed", ...input.source }
                : { kind: "pixels", url: input.url },
            }
          : {}),
      });
      if (active.current !== requestId) return;
      const rawUrl = image;
      let reviewFullImage = false;
      if (input && region) {
        try {
          image = await retainImageSurroundings(input.url, image, region);
        } catch {
          if (active.current !== requestId) return;
          reviewFullImage = true;
        }
        if (active.current !== requestId) return;
      }
      const result:Version = {
        url:image, prompt:prompt.trim(), before:input, origin, reviewFullImage, recipe:flow,
        ...(input && region ? {region,rawUrl} : {}),
      };
      if(studio) result.persisted=await saveCandidate(studioProject,result);
      if (active.current !== requestId) return;
      unsavedPreview.current ||= !result.persisted;
      setVersions((old) => [...old,result]);
      setCompareId("");
      setVersionId(requestId);
      if (studio && result.persisted) workReady({projectId:studioProject,id:requestId,kind:"image"});
      setReceipt(null);
      setPreview(image);
      setPreviewPrompt(prompt.trim());
      setRevising(false);
      setKey("");
      setEditConfig(false);
      setTitle(
        Array.from(
          prompt
            .trim()
            .replace(/[\\/\n\r]/g, " ")
            .replace(/^\.+/, ""),
        )
          .slice(0, 24)
          .join("")
          .trim() || t("生成的图片", "Generated image"),
      );
    } catch (err) {
      if (active.current === requestId) {
        const message = describeError(err);
        const disconnected = /请求已发出|等待图片编辑结果时连接中断/.test(String(err));
        const uncertain = disconnected || /响应读取未完成|超时|模型响应超过限制|无效的 JSON|服务需返回 b64_json/.test(String(err));
        const seconds = Math.floor((Date.now() - began) / 1000);
        const duration = t("等待 " + seconds + " 秒。", "Waited " + seconds + " seconds. ");
        const guidance = disconnected
          ? t("未收到响应头。若反复在相近时间中断，请核对服务或代理的等待时限。","No response headers arrived. If it keeps failing after a similar delay, check service or proxy time limits. ")
          : "";
        setError(uncertain ? duration + message + " " + guidance +
          t("未自动重发。请先核对服务端结果和费用，再决定是否重新生成。",
            "No retry was sent. Check the provider’s results and charges before generating again.") : message);
      }
    } finally {
      stopListening?.();
      if (active.current === requestId) {
        active.current = "";
        setDecision((current) => (current === "stop" ? null : current));
        setWorking("");
      }
    }
  }
  async function toggleColorOnly() {
    if (recoloring || !version?.region || !version.before || !version.rawUrl || receipt || working) return;
    setRecoloring(true);
    setError("");
    try {
      const colorOnly = !version.colorOnly;
      const url = await retainImageSurroundings(version.before.url, version.rawUrl, {...version.region, colorOnly});
      const changed = {...version,colorOnly,url};
      if(studio)changed.persisted=await saveCandidate(studioProject,changed);
      unsavedPreview.current = !changed.persisted || versions.some(v=>v!==version && !v.receipt && !v.persisted);
      setVersions(all => all.map(v => v === version ? changed : v));
      setPreview(url);
    } catch {
      setError(t("选区过大或颜色变化不明显，已保留原预览。","The area is too large or the color change is unclear. The previous preview has been kept."));
    } finally { setRecoloring(false); }
  }
  async function save(replace = false) {
    if (
      saving.current || recoloring || version?.reviewFullImage ||
      !preview ||
      !project ||
      !title.trim() ||
      destinations === null
    )
      return;
    saving.current = true;
    let finishSave!: () => void;
    saveFinished.current = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    setWorking("save");
    setError("");
    try {
      const result = receipt ?? await invoke<Receipt>("image_generation_save", {
        projectId: project,
        folder,
        title: title.trim(),
        preview,
        origin: version?.origin,
      });
      unsavedPreview.current = versions.some(
        (v) => v.origin.requestId !== versionId && !v.receipt && !v.persisted,
      );
      setVersions((old) =>
        old.map((v) =>
          v.origin.requestId === versionId ? { ...v, receipt: result, rawUrl:undefined } : v,
        ),
      );
      setReceipt(result);
      onSaved?.(result, versionId);
      window.dispatchEvent(new Event("inkstone-folders"));
      await onRefresh();
      if (replace && onReplaceOccurrence) await onReplaceOccurrence(result.document);
    } catch (err) {
      setError(describeError(err));
    } finally {
      saving.current = false;
      saveFinished.current = null;
      finishSave();
      setWorking("");
    }
  }
  useEffect(() => {
    if (minimized || tab!=="image") return;
    if (working === "generate") cancelButton.current?.focus();
    else if (receipt) openButton.current?.focus();
    else if (showingPreview) nameField.current?.focus();
    else promptField.current?.focus();
  }, [working, showingPreview, receipt, minimized, tab]);

  const close = async () => {
    openAfterDiscard.current = null;
    if (saving.current || recoloring || videoBusy) return;
    if(workDirty.current && !await discardWork())return;
    if (active.current) {
      stopTarget.current = active.current;
      setDecision("stop");
    } else if (unsavedPreview.current) setDecision("close");
    else {
      if (!showingPreview) rememberInputs();
      else imageDrafts.delete(draftKey);
      onClose();
    }
  };
  function rememberInputs() {
    imageDrafts.set(draftKey, {
      prompt,
      mode,
      source: reference?.source,
      reselectName:
        reference && !reference.source ? reference.name : missingReference,
    });
  }
  async function startFlow(){
    if (prompt.trim() && prompt !== recipe.image && !await confirm(
      t("将以模板替换图片描述，取消可保留草稿。","Replace the image prompt with this template? Cancel to keep your draft.") + "\n" + recipe.image,
      {okLabel:t("替换描述","Replace prompt"),cancelLabel:t("保留草稿","Keep draft")}
    )) return;
    setReference(null);
    setFlow(recipe);
    setTab("image");
    setMode(recipe.edit?"edit":"generate");
    setPrompt(recipe.image);
    setRegion(null);
    setRevising(Boolean(preview));
    setError("");
  }
  function animateImage(v:Version){
    setRun(null);
    setClip({
      ...emptyClip, prompt:v.recipe?.video ?? "",
      duration:v.recipe?.duration ?? emptyClip.duration,
      size:v.recipe?.size ?? emptyClip.size,
      image:{url:v.url,name:title||v.prompt,parentRequest:v.origin.requestId}, useImage:true,
    });
    setTab("video");
  }
  function removeImage(id:string){
    const remaining=versions.filter(v=>v.origin.requestId!==id);
    setVersions(remaining);
    unsavedPreview.current=remaining.some(v=>!v.receipt&&!v.persisted);
    if (versionId===id) {
      if(remaining.length)viewVersion(remaining[remaining.length-1]);
      else {
        setVersionId("");setPreview("");setPreviewPrompt("");setReceipt(null);setCompareId("");setRevising(false);setFlow(undefined);
      }
    }
  }
  useEffect(()=>{
    if (!initialRecord) return;
    let live=true;
    if(initialRecord.kind==="video"){setRun(initialRecord);setTab("video");}
    else void invoke("creation_get",{id:initialRecord.id, projectId:studioProject}).then(data=>{
      if(live) restoreImage(initialRecord,data);
    }).catch(e=>{if(live)setError(describeError(e))});
    return ()=>{live=false};
  },[initialRecord,studioProject]);
  function restoreImage(item:ImageRecord,data:unknown){
    const stored=data as Version;
    if(!stored || !/^data:image\/(?:png|jpeg|webp);base64,/.test(stored.url) ||
       stored.prompt!==item.prompt || stored.origin?.requestId!==item.id || stored.origin?.model!==item.model)
      throw Error(t("记录与候选图不匹配。","The candidate does not match the record."));
    const known=versions.find(v=>v.origin.requestId===item.id);
    const result:Version=known??{
      url:stored.url, origin:stored.origin, prompt:stored.prompt, before:null, persisted:true,
      recipe:readRecipe(stored.recipe), reviewFullImage:!!stored.reviewFullImage,
    };
    if(!known)setVersions(existing=>[...existing,result]);
    viewVersion(result);
    setTab("image");
    return result;
  }
  function viewVersion(v: Version) {
    setFlow(v.recipe);
    setCompareId("");
    setVersionId(v.origin.requestId);
    setPreview(v.url);
    setPreviewPrompt(v.prompt);
    setReceipt(v.receipt ?? null);
    setTitle(
      v.receipt?.document.title.replace(/\.md$/i, "") ??
        Array.from(v.prompt).slice(0, 24).join(""),
    );
    setRevising(false);
    setError("");
  }
  function editThisVersion() {
    if (!version) return;
    setMode("edit");
    setReference({
      url: version.url,
      name: title || t("当前版本", "Current version"),
      parentRequest: versionId,
    });
    setPrompt("");
    setRevising(true);
    setError("");
  }
  async function cancelEdit(requestId: string) {
    if (!requestId || requestId !== active.current) return;
    active.current = "";
    setWorking("");
    setError(
      t(
        "本次请求已停止，服务可能已处理。",
        "Request stopped. The provider may have processed it.",
      ),
    );
    await invoke("image_generation_cancel", { requestId }).catch(() => {});
  }
  const path = [destinationName, receipt ? receipt.actualFolder : folder]
    .filter(Boolean)
    .join(" / ");
  const decisionTitle =
    decision === "stop"
      ? t("图片仍在生成", "Image generation is in progress")
      : decision === "close"
        ? t("放弃未保存的预览？", "Discard unsaved preview?")
        : decision === "send-text"
          ? t("发送专题配图提示？", "Send this topic prompt?")
          : decision === "send-edit"
            ? t("发送这张参考图？", "Send this reference image?")
            : t("重新生成图片？", "Generate a replacement?");
  if (minimized) {
    // Keep the running request and unsaved versions in this component, not the
    // new foreground conversation. A restored preview never invokes the model.
    return createPortal(
      <button className="image-background" type="button" onClick={() => minimize(false)}>
        {working ? <LoaderCircle size={16}/> : <ImagePlus size={16}/>}
        <span aria-live="polite">
          {working ? t("配图生成中", "Creating image") :
            error ? t("配图未完成", "Image incomplete") : t("配图已就绪", "Image ready")}
        </span>
        <small>{t("查看", "View")}</small>
      </button>, document.body);
  }
  const scopeHint = !region || mode !== "edit"
    ? t("整张参考图与修改要求", "Full reference and instructions")
    : region.sendMask
      ? t("整张参考图、区域遮罩与修改要求", "Full reference, mask and instructions")
      : t("整张参考图与修改要求，选区仅在本机合成", "Full reference and instructions. The selection is composited locally.");
  return createPortal(
    <ModalDialog
      label={studio && tab!=="image" ? t("创作室","Studio") : t("生成图片", "Create image")}
      className={studio ? "image-generation studio-shell" : showingPreview ? "image-generation image-generation-result" : "image-generation"}
      onClose={close}
      busy={working === "save" || recoloring || videoBusy}
    >
      <header className="image-gen-header">
        <h2>
          <ImagePlus size={21} />
          {studio ? t("创作室","Studio") : t("生成图片", "Create image")}
        </h2>
        {onAnnotate && !working && !showingPreview && !recoloring && !prompt && <button className="button small" type="button" onClick={onAnnotate}>{t("本地批注","Annotate locally")}</button>}
        {tab==="image" && conversationId && !recoloring && (working === "generate" || (showingPreview && !working)) &&
          <button type="button" className="image-gen-minimize" onClick={() => minimize(true)}>
            {working ? t("后台生成", "Run in background") : t("暂时收起", "Minimize")}
          </button>}
        <button
          type="button"
          className="image-gen-close"
          aria-label={t("关闭", "Close")}
          onClick={close}
          disabled={working === "save" || videoBusy}
        >
          <X size={18} />
        </button>
      </header>
      {studio&&<DeskTabs tab={tab} change={next=>void changeTab(next)} disabled={!!working || videoBusy || recoloring || loadingReference}/>}
      <div ref={scrollArea} className={studio?"studio-body":undefined} style={studio?undefined:{display:"contents"}}>
      {tab==="shots"?<Storyboard projectId={studioProject} dirty={workDirty} busy={videoBusy} setBusy={setVideoBusy} clip={clip} start={draft=>{setRun(null);setClip(draft);setTab("video")}} inspect={job=>{setRun(job);setTab("video")}}/>:
       tab==="flow"?<Recipes projectId={studioProject} recipe={recipe} setRecipe={setRecipe} apply={startFlow}/>:
       tab==="works"?<StudioWorks projectId={studioProject} space={projects.find(p=>p.id===studioProject)?.title??t("本机","This device")}
        focus={activeWork} add={workAsset} select={setActiveWork} busy={videoBusy} setBusy={setVideoBusy} unsaved={workDirty}
        onVideo={v=>{setRun(v);setTab("video")}}
        onImage={(item,data,branch,other)=>{
          if(other)restoreImage(other.item,other.version);
          const restored=restoreImage(item,data);
          if(other)setCompareId(other.item.id);
          if(branch){
            setMode("edit");
            setReference({url:restored.url,name:item.prompt,parentRequest:item.id});
            setPrompt("");setRevising(true);setRegion(null);setError("");
          }
        }}/>:
       tab==="history"?<RecentCreations projectId={studioProject} space={projects.find(p=>p.id===studioProject)?.title??t("本机","This device")}
        onOpenImage={restoreImage} onRemoveImage={removeImage} onRemoveVideo={id=>{if(run?.id===id)setRun(null);}} onOpenVideo={v=>{setRun(v);setTab("video");}}/>:
       tab==="video"?<VideoStudio projectId={studioProject} documents={documents} run={run} setRun={setRun} onCollect={collect}
        busy={videoBusy} setBusy={setVideoBusy} draft={clip} setDraft={setClip} openHistory={()=>setTab("history")}
        onOpenSettings={onOpenSettings} settingsRevision={settingsRevision}/>:<>
      {studio && flow && <div className="studio-service">
        <small><strong>{flow.name}</strong> · {showingPreview?t("挑选画面","Choose image"):t("准备画面","Prepare image")}</small>
        <button type="button" disabled={!!working || recoloring} onClick={()=>setFlow(undefined)}>{t("退出流程","Leave workflow")}</button>
      </div>}
      {working === "generate" && <small className="image-gen-scope">
        {t("已等待 " + elapsed + " 秒 · 正在等待图片服务返回", "Waiting for the image service · " + elapsed + "s")}
      </small>}
      {!showingPreview ? (
        <>
          <div className="image-gen-mode">
            <button
              type="button"
              aria-pressed={mode === "generate"}
              disabled={!!working || recoloring}
              hidden={!!inlineReference}
              onClick={() => {
                setMode("generate");
                setLoadingReference(false);
              }}
            >
              {t("文字生图", "From text")}
            </button>
            <button
              type="button"
              aria-pressed={mode === "edit"}
              disabled={!!working || recoloring}
              onClick={() => setMode("edit")}
            >
              {t("参考图改图", "Edit an image")}
            </button>
          </div>
          {inlineReference && mode === "edit" && reference && <figure className="image-gen-preview"><img src={reference.url} alt={reference.name}/><figcaption>{reference.name}</figcaption></figure>}
          {mode === "edit" && !inlineReference && (
            <ImageEditReference
              documents={documents.filter(
                (d) => !projectId || d.projectId === projectId,
              )}
              initial={
                version || initialReferenceConsumed.current
                  ? undefined
                  : initialReference ?? restoredDocument
              }
              initialHash={!initialReference || restored?.source?.documentId === initialReference.id ? restored?.source?.hash : undefined}
              reference={reference}
              disabled={!!working || recoloring}
              onChange={(value) => {
                setReference(value);
                if (value) setMissingReference("");
              }}
              onLoading={(loading) => {
                if (loading) initialReferenceConsumed.current = true;
                setLoadingReference(loading);
              }}
              onError={setError}
            />
          )}
          {mode === "edit" && reference && <ImageRegionEditor url={reference.url} onInvalid={setInvalidRegion} value={region} disabled={!!working || recoloring} change={setRegion}/>}
          {mode === "edit" && !reference && missingReference && (
            <p role="status">
              {t("请重新选择参考图", "Choose the reference again")} ·{" "}
              {missingReference}
            </p>
          )}
          <label>
            {mode === "edit"
              ? t("修改要求", "Edit instructions")
              : t("图片描述", "Image prompt")}
            <textarea
              ref={promptField}
              data-autofocus
              rows={4}
              maxLength={12000}
              value={prompt}
              disabled={!!working || recoloring}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t(
                "描述画面内容、风格和用途…",
                "Describe the subject, style and intended use…",
              )}
            />
          </label>
          {studio && mode === "generate" && (
            <PromptComposition space={studioProject} prompt={prompt} setPrompt={setPrompt} busy={!!working || recoloring} />
          )}
          {studio && onOpenSettings && <div className="studio-service">
            <small>{config.model?t("在模型设置中切换默认服务。","Change defaults in model settings."):
              t("添加生图模型，或在下方单独填写。","Add an image model or enter a service below.")}</small>
            <button type="button" disabled={!!working || recoloring} onClick={onOpenSettings}><Settings2 size={15}/>{t("模型设置","Models")}</button>
            <button type="button" aria-label={t("刷新模型","Refresh models")} disabled={!!working || recoloring} onClick={()=>setReload(n=>n+1)}><RefreshCw size={15}/></button>
          </div>}
          {service && (
            <section className="image-gen-settings">
              <button
                type="button"
                className="image-gen-settings-toggle"
                aria-expanded={editConfig}
                disabled={!!working || recoloring}
                onClick={() => setEditConfig(!editConfig)}
              >
                <Settings2 size={15} />
                <span>
                  {config.model || t("手动配置生图服务", "Set up image service manually")}
                </span>
                <ChevronDown size={14} />
              </button>
              {editConfig && (
                <div className="image-gen-fields">
                  <label>
                    {t("服务", "Service")}
                    <select
                      aria-label={t("服务", "Service")}
                      value={config.useChatKey ? "chat" : "custom"}
                      disabled={!!working || recoloring}
                      onChange={(e) => {
                        const useChatKey = e.target.value === "chat";
                        setKey("");
                        setConfig({
                          ...config,
                          modelReference: undefined,
                          useChatKey,
                          baseUrl: useChatKey
                            ? service.chatBaseUrl
                            : config.baseUrl,
                        });
                      }}
                    >
                      {service.chatEnabled && (
                        <option value="chat">
                          {t(
                            "使用问答服务及其密钥",
                            "Use chat service and its key",
                          )}
                        </option>
                      )}
                      <option value="custom">
                        {t("独立生图服务", "Separate image service")}
                      </option>
                    </select>
                  </label>
                  <label>
                    API Base URL
                    <input
                      value={config.baseUrl}
                      placeholder="https://…/v1"
                      disabled={!!working || config.useChatKey}
                      onChange={(e) => {
                        setKey("");
                        setConfig({ ...config, modelReference:undefined, baseUrl: e.target.value });
                      }}
                    />
                  </label>
                  <label>
                    {t("模型 ID", "Model ID")}
                    <input
                      value={config.model}
                      placeholder="gpt-image-1"
                      disabled={!!working || recoloring}
                      onChange={(e) =>
                        setConfig({ ...config, modelReference:undefined, model: e.target.value })
                      }
                    />
                  </label>
                  {!config.useChatKey && !config.modelReference && (
                    <label>
                      API Key
                      <input
                        type="password"
                        autoComplete="off"
                        value={key}
                        disabled={!!working || recoloring}
                        onChange={(e) => setKey(e.target.value)}
                        placeholder={
                          service.config.baseUrl === config.baseUrl &&
                          service.hasKey
                            ? t(
                                "已保存，可输入新密钥替换",
                                "Saved · enter a new key to replace",
                              )
                            : t("本机服务可留空", "Optional for local services")
                        }
                      />
                    </label>
                  )}
                </div>
              )}
            </section>
          )}
          {service && (
            <small className="image-gen-scope">
              {mode === "edit" ? scopeHint : t("仅发送图片描述", "Only the prompt is sent")}
              {config.baseUrl && <><br />{config.baseUrl}</>}
              {studio && <><br/>{t("候选图与描述会保存在本机，可在「最近创作」删除。","Images and prompts are stored locally. Remove them in Recent.")}</>}
            </small>
          )}
        </>
      ) : (
        <>
          {versions.length > 1 && <div className="image-gen-versions" role="group" aria-label={t("选择候选图", "Choose an image")}>
            {versions.map((v, i) => <button type="button" key={v.origin.requestId}
              aria-pressed={v.origin.requestId === versionId} disabled={!!working || recoloring} title={v.prompt}
              aria-label={t("候选图 ", "Image ")+(i+1)+" · "+v.prompt}
              onClick={() => viewVersion(v)}>
              <img src={v.url} alt="" />
              <span>{i+1}{v.receipt && <Check size={13} aria-label={t("已保存", "Saved")}/>}</span>
            </button>)}
          </div>}
          {versions.length > 1 && (
            <label>
              {t("结果版本", "Result version")}
              <select
                disabled={!!working || recoloring}
                value={versionId}
                onChange={(e) => {
                  const v = versions.find(
                    (v) => v.origin.requestId === e.target.value,
                  );
                  if (v) viewVersion(v);
                }}
              >
                {versions.map((v, i) => (
                  <option key={v.origin.requestId} value={v.origin.requestId}>
                    {i + 1} · {v.prompt}
                  </option>
                ))}
              </select>
            </label>
          )}
          {versions.length > 1 && <label>{t("对照图片", "Compare with")}
            <select value={compareId} disabled={!!working || recoloring} onChange={e => setCompareId(e.target.value)}>
              <option value="">{version?.before ? t("本次参考图", "Input reference") : t("仅看当前图片", "Current image only")}</option>
              {versions.map((v, i) => v.origin.requestId !== versionId && <option key={v.origin.requestId} value={v.origin.requestId}>{i + 1} · {v.prompt}</option>)}
            </select>
          </label>}
          <button type="button" className="image-gen-zoom" aria-pressed={actualSize} onClick={()=>setActualSize(!actualSize)}>
            {actualSize ? t("适应窗口","Fit to window") : t("查看原始大小","View at actual size")}
          </button>
          <div data-actual-size={actualSize} className={comparison || version?.before ? "image-gen-compare" : ""}>
            {comparison && <figure className="image-gen-preview"><img src={comparison.url} alt={comparison.prompt}/><figcaption>{t("对照候选", "Comparison")}</figcaption></figure>}
            {!comparison && version?.before && (
              <figure className="image-gen-preview">
                <img src={version.before.url} alt={version.before.name} />
                <figcaption>{t("参考图", "Reference")}</figcaption>
              </figure>
            )}
            <figure className="image-gen-preview">
              <img src={preview} alt={previewPrompt} onLoad={({currentTarget: image}) => {
                if (preview && image.naturalWidth) setPixels({url: preview, size: image.naturalWidth + " × " + image.naturalHeight + " px"});
              }} />
              {pixels && pixels.url === preview && <small>{pixels.size}</small>}
              {version?.before && (
                <figcaption>{t("修改结果", "Edited image")}</figcaption>
              )}
            </figure>
          </div>
          {version?.region && !version.reviewFullImage && !receipt && version.rawUrl && (
            <div className="image-gen-recolor">
              <button type="button" disabled={!!working || recoloring} aria-pressed={!!version.colorOnly}
                onClick={() => void toggleColorOnly()}>
                {recoloring ? t("正在本机处理…", "Working locally…") :
                  version.colorOnly ? t("恢复区域合成", "Restore region blend") : t("保留轮廓换色", "Recolor original shapes")}
              </button>
              <small>{t("适用于单色图案。只在选区内套用主要色彩变化，保留原图细节。无需再次请求。","For flat graphics. Apply the main color change inside the selection without moving details or contacting the provider.")}</small>
            </div>
          )}
          {version?.region && !version.reviewFullImage && <small className="image-gen-scope">
            {version.colorOnly ? t("已在本机保留轮廓换色", "Recolored locally") : version.region.sendMask ? t("遮罩改图 · 已在本机合成选区", "Masked edit · composited locally") :
              t("本机合成选区", "Locally composited selection")}
            {" · "}{t("保存前请放大检查边缘和颜色。","Zoom in to check edges and colors before saving.")}
          </small>}
          {version && <small className="image-gen-scope" aria-live="polite">
            {version.persisted ? t("已存最近创作","Saved in Recent") : t("当前候选","Current candidate")}
            {" · "}{receipt ? t("已存空间","Saved to space") : t("仅候选","Candidate only")}
            {studio && version.persisted && <button type="button" disabled={!!working||recoloring} onClick={()=>collect(versionId)}>
              <BookMarked size={15}/>{t("加入作品","Add to work")}
            </button>}
            {insertions[versionId] && <> · {t("已插入笔记","Appended to note")} · {insertions[versionId]}</>}
          </small>}
          {studio && version && !receipt && <div className="studio-service">
            <small aria-live="polite">{version.persisted ? t("已留在本机「最近创作」中。","Kept locally in Recent."):
              t("本机记录未能写入，请在关闭前保存到空间。","Local history could not be saved. Save to a space before closing.")}</small>
            <button type="button" disabled={!!working||recoloring} onClick={()=>{
              setRecipe({...defaults()[0],...version.recipe,image:version.prompt,edit:version.origin.mode==="edit",name:version.recipe?.name??t("我的创作","My creation"),video:version.recipe?.video??""});
              setTab("flow");
            }}><PanelsTopLeft size={15}/>{t("制作模板","Make template")}</button>
          </div>}
          {receipt ? (
            <p role="status" className="image-gen-location">
              <Check size={15} />
              {receipt.existing
                ? t("已在", "Already in")
                : t("已保存到", "Saved to")}{" "}
              {path} · {receipt.document.title.replace(/\.md$/i, "")}
            </p>
          ) : (
            <div className="image-gen-fields destination">
              <label>
                {t("图片名称", "Image name")}
                <input
                  ref={nameField}
                  value={title}
                  maxLength={100}
                  disabled={!!working || recoloring}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label>
                {t("空间", "Space")}
                <select
                  aria-label={t("空间", "Space")}
                  value={project}
                  disabled={!!working || recoloring}
                  onChange={(e) => {
                    setFolder("");
                    setDestinations(null);
                    setError("");
                    setProject(e.target.value);
                  }}
                >
                  {writable.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("文件夹", "Folder")}
                <select
                  aria-label={t("文件夹", "Folder")}
                  value={folder}
                  disabled={!!working || destinations === null}
                  onChange={(e) => setFolder(e.target.value)}
                >
                  <option value="">
                    {destinations !== null
                      ? t("空间根目录", "Space root")
                      : folderError
                        ? t("目录不可用", "Folders unavailable")
                        : t("正在读取目录…", "Loading folders…")}
                  </option>
                  {destinations?.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </>
      )}
      {folderError && showingPreview && !receipt && (
        <p role="alert" className="image-gen-error">
          {t("无法读取保存目录", "Could not load destination folders")} ·{" "}
          {folderError}{" "}
          <button type="button" onClick={() => setFolderAttempt((n) => n + 1)}>
            {t("重试目录", "Retry folders")}
          </button>
        </p>
      )}
      {(error || receipt?.warning) && (
        <p role="alert" className="image-gen-error">
          {error || receipt?.warning}
          {error && attempt && !showingPreview && <small className="image-gen-attempt">
            {t("本机请求编号", "Local request ID")} {attempt}
          </small>}
          {error && !showingPreview && !working && versions.length > 0 &&
            <button type="button" onClick={()=>viewVersion(version ?? versions[versions.length-1])}>
              {t("返回已有候选","Return to existing image")}
            </button>}
        </p>
      )}
      {showingPreview && version?.reviewFullImage && <div role="alert">
        <p>{t("图片尺寸或格式不一致，框外未能保留。当前显示模型返回的整图。", "The images could not be composited. This preview shows the full model output.")}</p>
        <button type="button" onClick={() => setVersions(all => all.map(v =>
          v.origin.requestId === versionId ? {...v, reviewFullImage:false} : v))}>{t("采用整图", "Use full image")}</button>
      </div>}
      <footer>
        {!showingPreview && service && (
          <small className="studio-submit-scope">
            <strong title={config.model}>{t("模型 · ", "Model · ")}{config.model || t("未选择", "Not selected")}</strong>
            {[config.baseUrl.split(/[?#]/)[0],
              t("生成 1 张，可能计费", "One image, charges may apply"),
            ].filter(Boolean).join(" · ")}
          </small>
        )}
        {studio && showingPreview && version && <button type="button" className="studio-animate" disabled={!!working || recoloring || !!version.reviewFullImage} onClick={()=>animateImage(version)}>
            <Clapperboard size={15}/>{t("让这版动起来","Animate this image")}
          </button>}
        {showingPreview && (
          <button type="button" disabled={!!working || recoloring || !!version?.reviewFullImage} onClick={editThisVersion}>
            {t("基于这版继续改", "Edit this version")}
          </button>
        )}
        {receipt && showingPreview ? (
          <>
            {onReplaceOccurrence ? <button type="button" disabled={!!working || recoloring} onClick={() => void save(true)}>{t("只替换这里","Replace this occurrence")}</button> : <InsertSavedImage key={versionId} photo={receipt.document} documents={documents} onInserted={note => setInsertions(old=>({...old,[versionId]:note.path}))} />}
            <button type="button" onClick={close}>
              {t("完成", "Done")}
            </button>
            <button
              type="button"
              className="primary"
              ref={openButton}
              onClick={() => {
                if (unsavedPreview.current) {
                  openAfterDiscard.current = receipt.document;
                  setDecision("close");
                  return;
                }
                onClose();
                onOpen(receipt.document);
              }}
            >
              {t("打开图片", "Open image")}
            </button>
          </>
        ) : (
          <>
            <button
              ref={cancelButton}
              type="button"
              disabled={working === "save"}
              onClick={close}
            >
              {t("取消", "Cancel")}
            </button>
            {revising && !working && (
              <button
                type="button"
                onClick={() => {
                  setRevising(false);
                  setError("");
                }}
              >
                {t("返回预览", "Back to preview")}
              </button>
            )}
            {showingPreview ? (
              <>
                {onReplaceOccurrence && <button type="button" className="primary" disabled={!!working || recoloring || !!version?.reviewFullImage || !project || !title.trim() || destinations === null} onClick={() => void save(true)}>{t("只替换这里","Replace this occurrence")}</button>}
                <button
                  type="button"
                  disabled={!!working || recoloring}
                  onClick={() => {
                    setMode(version?.origin.mode ?? "generate");
                    if(version?.origin.mode==="edit" && !version.before)setMissingReference(version.origin.referenceName || t("原参考图","Original reference"));
                    setReference(version?.before ?? null);
                    setRegion(version?.region ?? null);
                    setPrompt(previewPrompt);
                    setRevising(true);
                    setError("");
                  }}
                >
                  {t("修改描述", "Edit prompt")}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={
                    !!working || recoloring || !!version?.reviewFullImage ||
                    !project ||
                    !title.trim() ||
                    destinations === null
                  }
                  onClick={() => void save()}
                >
                  {working === "save"
                    ? t("正在保存…", "Saving…")
                    : onReplaceOccurrence ? t("另存为素材","Save as an asset") : t("保存到空间", "Save to space")}
                </button>
              </>
            ) : !service && error ? (
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setReload((n) => n + 1);
                }}
              >
                {t("重试", "Retry")}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                onClick={() =>
                  mode === "edit"
                    ? setDecision("send-edit")
                    : topicScope
                      ? setDecision("send-text")
                      : preview
                        ? setDecision("replace")
                        : void generate()
                }
                disabled={
                  !service ||
                  (mode === "edit" && (!reference || loadingReference || invalidRegion)) ||
                  !!working ||
                  !config.baseUrl.trim() ||
                  !config.model.trim() ||
                  !prompt.trim() ||
                  !writable.length
                }
              >
                {working && <LoaderCircle size={15} />}{" "}
                {working
                  ? t("正在生成…", "Generating…")
                  : mode === "edit"
                    ? t("核对参考图与服务", "Review edit request")
                    : t("发送并生成 1 张", "Send and generate 1 image")}
              </button>
            )}
          </>
        )}
      </footer>
      </>}
      </div>
      {decision &&
        createPortal(
          <ModalDialog
            label={decisionTitle}
            className="image-generation"
            onClose={() => setDecision(null)}
          >
            <header className="image-gen-header">
              <h2>{decisionTitle}</h2>
            </header>
            {decision === "send-edit" && reference && (
              <figure className="image-gen-preview">
                <img src={reference.url} alt={reference.name} />
                <figcaption>{reference.name}</figcaption>
              </figure>
            )}
            <p>
              {decision === "stop" ? (
                t(
                  "继续等待可以查看结果。停止后保留输入，服务商可能已经处理请求。",
                  "Keep waiting to see the result. Stopping keeps your inputs; the provider may have processed this request.",
                )
              ) : decision === "send-edit" || decision === "send-text" ? (
                <>
                  {decision === "send-edit" && <>{scopeHint}<br /></>}
                  {t("生成 1 张，可能计费","One image, charges may apply")}
                  <br />
                  {prompt.trim()}
                  <br />
                  {config.model} · {config.baseUrl.replace(/\/+$/, "")}/images/
                  {decision === "send-edit" ? "edits" : "generations"}
                </>
              ) : decision === "close" ? (
                t(
                  "关闭后将丢失这张图片。你也可以返回预览并保存到空间。",
                  "Closing will discard this image. Return to the preview to save it to a space.",
                )
              ) : (
                t(
                  "将再次请求生成 1 张图片，可能计费。已有候选图会保留在本次预览中。",
                  "Creating another image may incur a charge. Existing candidates remain in this preview.",
                )
              )}
            </p>
            <footer>
              <button
                type="button"
                data-autofocus
                onClick={() => setDecision(null)}
              >
                {decision === "stop"
                  ? t("继续等待", "Keep waiting")
                  : t("继续编辑", "Keep editing")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDecision(null);
                  if (decision === "stop") void cancelEdit(stopTarget.current);
                  else if (decision === "close") {
                    rememberInputs();
                    onClose();
                    if (openAfterDiscard.current)
                      onOpen(openAfterDiscard.current);
                  } else void generate();
                }}
              >
                {decision === "stop"
                  ? t("停止本次生成", "Stop this generation")
                  : decision === "close"
                    ? t("放弃预览", "Discard preview")
                    : decision === "send-edit"
                      ? t("确认发送并改图", "Send and edit")
                      : decision === "send-text"
                        ? t("确认发送并生成", "Send and generate")
                        : t("重新生成", "Generate again")}
              </button>
            </footer>
          </ModalDialog>,
          document.body,
        )}
    </ModalDialog>,
    document.body,
  );
}
