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
  Check,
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
import { retainImageSurroundings, type ImageRegion } from "./imageRegion";
import "./image-generation.css";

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
  url: string;
  prompt: string;
  before: Reference | null;
  origin: Origin;
  receipt?: Receipt;
  reviewFullImage?: boolean;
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
  conversationId?: string;
  documents?: LibraryDocument[];
  initialReference?: LibraryDocument;
  startInEditMode?: boolean;
  inlineReference?: Reference;
  onReplaceOccurrence?: (photo: LibraryDocument) => Promise<void>;
  taskKey?: string;
  topicScope?: { projectId: string; pageId: string; revision: number };
  onAttempt?: (mode: "generate" | "edit", requestId: string) => void;
  onSaved?: (receipt: Receipt, requestId: string) => void;
  quitGuard?: RefObject<ImageQuitGuard | null>;
  projects: LibraryProject[];
  projectId?: string;
  initialFolder?: string;
  initialPrompt?: string;
  onRefresh: () => Promise<unknown>;
  onOpen: (doc: LibraryDocument) => void;
}
export function ImageGenerationTool({ disabled, onOpen }: {disabled: boolean; onOpen: () => void}) {
  return <button className="image-gen-trigger" type="button" disabled={disabled} onClick={onOpen}
    aria-label={t("生成图片", "Create image")} title={t("生成图片", "Create image")}>
    <ImagePlus size={16}/><span className="composer-tool-label">{t("生成图片", "Create image")}</span>
  </button>;
}

export default function ImageGeneration({
  projects,
  projectId,
  initialFolder = "",
  initialPrompt = "",
  documents = [],
  initialReference,
  startInEditMode = false,
  inlineReference,
  onReplaceOccurrence,
  conversationId,
  taskKey,
  topicScope,
  onAttempt,
  onSaved,
  onRefresh,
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
      initialPrompt,
      startInEditMode,
    ]),
  );
  const [restored] = useState(() => imageDrafts.get(draftKey));
  const writable = projects.filter((p) => !p.archived);
  const [project, setProject] = useState(
    writable.find((p) => p.id === projectId)?.id ?? writable[0]?.id ?? "",
  );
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
  const [region, setRegion] = useState<ImageRegion | null>(null);
  useEffect(() => setRegion(null), [reference?.url]);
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
      async confirmExit() {
        await saveFinished.current;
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
    invoke<Settings>("image_generation_settings")
      .then((value) => {
        if (!current) return;
        setService(value);
        const preferred=mode==="edit" ? value.editConfig ?? value.config : value.config;
        setConfig(preferred);
        setEditConfig(!preferred.model);
      })
      .catch((err) => current && setError(describeError(err)));
    return () => {
      current = false;
    };
  }, [reload,mode]);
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
      (mode === "edit" && (!reference || loadingReference)) ||
      !prompt.trim() ||
      !config.model.trim() ||
      !config.baseUrl.trim()
    )
      return;
    const requestId = crypto.randomUUID();
    active.current = requestId;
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
      let image = await invoke<string>("image_generation_preview", {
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
      unsavedPreview.current = true;
      setVersions((old) => [
        ...old,
        { url: image, prompt: prompt.trim(), before: input, origin, reviewFullImage },
      ]);
      setCompareId("");
      setVersionId(requestId);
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
        const uncertain = /请求已发出|响应读取未完成|等待图片编辑结果时连接中断/.test(String(err));
        setError(uncertain ? message + " " + t("未取得完整图片。服务可能已计费，重新生成会发送新请求。", "No complete image was received. The service may have charged you. Generating again sends a new request.") : message);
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
  async function save(replace = false) {
    if (
      saving.current || version?.reviewFullImage ||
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
        (v) => v.origin.requestId !== versionId && !v.receipt,
      );
      setVersions((old) =>
        old.map((v) =>
          v.origin.requestId === versionId ? { ...v, receipt: result } : v,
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
    if (working === "generate") cancelButton.current?.focus();
    else if (receipt) openButton.current?.focus();
    else if (showingPreview) nameField.current?.focus();
    else promptField.current?.focus();
  }, [working, showingPreview, receipt]);

  const close = () => {
    openAfterDiscard.current = null;
    if (saving.current) return;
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
  function viewVersion(v: Version) {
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
  return createPortal(
    <ModalDialog
      label={t("生成图片", "Create image")}
      className="image-generation"
      onClose={close}
      busy={working === "save"}
    >
      <header className="image-gen-header">
        <h2>
          <ImagePlus size={21} />
          {t("生成图片", "Create image")}
        </h2>
        <button
          type="button"
          className="image-gen-close"
          aria-label={t("关闭", "Close")}
          onClick={close}
          disabled={working === "save"}
        >
          <X size={18} />
        </button>
      </header>
      {!showingPreview ? (
        <>
          <div className="image-gen-mode">
            <button
              type="button"
              aria-pressed={mode === "generate"}
              disabled={!!working}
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
              disabled={!!working}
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
              disabled={!!working}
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
          {mode === "edit" && reference && <ImageRegionEditor url={reference.url} value={region} disabled={!!working} change={setRegion}/>}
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
              disabled={!!working}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t(
                "描述画面内容、风格和用途…",
                "Describe the subject, style and intended use…",
              )}
            />
          </label>
          {service && (
            <section className="image-gen-settings">
              <button
                type="button"
                className="image-gen-settings-toggle"
                aria-expanded={editConfig}
                disabled={!!working}
                onClick={() => setEditConfig(!editConfig)}
              >
                <Settings2 size={15} />
                <span>
                  {config.model || t("设置生图服务", "Set up image service")}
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
                      disabled={!!working}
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
                      disabled={!!working}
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
                        disabled={!!working}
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
            <small>
              {t("生成时将图片描述发送至", "Generating sends your prompt to")}{" "}
              {config.baseUrl || t("所选服务", "the selected service")}
            </small>
          )}
        </>
      ) : (
        <>
          {versions.length > 1 && (
            <label>
              {t("结果版本", "Result version")}
              <select
                disabled={!!working}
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
            <select value={compareId} disabled={!!working} onChange={e => setCompareId(e.target.value)}>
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
              <img src={preview} alt={previewPrompt} />
              {version?.before && (
                <figcaption>{t("修改结果", "Edited image")}</figcaption>
              )}
            </figure>
          </div>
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
                  disabled={!!working}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label>
                {t("空间", "Space")}
                <select
                  aria-label={t("空间", "Space")}
                  value={project}
                  disabled={!!working}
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
        {showingPreview && (
          <button type="button" disabled={!!working || !!version?.reviewFullImage} onClick={editThisVersion}>
            {t("基于这版继续改", "Edit this version")}
          </button>
        )}
        {receipt && showingPreview ? (
          <>
            {onReplaceOccurrence ? <button type="button" disabled={!!working} onClick={() => void save(true)}>{t("只替换这里","Replace this occurrence")}</button> : <InsertSavedImage photo={receipt.document} documents={documents} />}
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
                {onReplaceOccurrence && <button type="button" className="primary" disabled={!!working || !!version?.reviewFullImage || !project || !title.trim() || destinations === null} onClick={() => void save(true)}>{t("只替换这里","Replace this occurrence")}</button>}
                <button
                  type="button"
                  disabled={!!working}
                  onClick={() => {
                    setMode(version?.before ? "edit" : "generate");
                    setReference(version?.before ?? null);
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
                    !!working || !!version?.reviewFullImage ||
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
                  (mode === "edit" && (!reference || loadingReference)) ||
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
                    : t("生成预览", "Generate preview")}
              </button>
            )}
          </>
        )}
      </footer>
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
                  "将再次请求生图服务。新图片生成成功后会替换当前预览。",
                  "The image service will be called again. The new image will replace this preview when ready.",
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
