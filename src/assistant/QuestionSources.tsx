import ModalDialog from "../ModalDialog";
import { msg, translate } from "../i18n";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { createPortal } from "react-dom";
import { ChatImagePicker } from "./ChatImagePicker";
import { imageName, label as mediaLabel } from "../library/mediaTypes";
import { exclusionHint, localLookup, narrowSelection, propertyLookup } from "./sourceIntent";
import { Search, ImagePlus, Paperclip, Plus, X } from "lucide-react";
import type { LibraryDocument, LibraryView } from "../library";
import { isImeEvent } from "../platform/ime";
import { dismissOnOutside } from "../platform/menu";
import type { AssistantAttachment, AssistantSourcePlan } from "./types";

export default function QuestionSources({
  view,
  currentDocument,
  currentProjectId,
  conversationId,
  disabled,
  selected,
  onChange: updateSelection,
  ensureConversation,
  onBusy,
  controls,
  publishedTopic,
  onViewTopic,
  chooseRequest,
  localOnly,
  question = "",
  modelName,
  onFill,
}: {
  view: LibraryView;
  currentDocument?: LibraryDocument;
  currentProjectId?: string;
  conversationId?: string;
  disabled: boolean;
  selected: AssistantSourcePlan;
  onChange: (value: AssistantSourcePlan) => void;
  ensureConversation: () => Promise<string>;
  onBusy: (busy: boolean) => void;
  controls?: ReactNode;
  publishedTopic?: { title?: string; valid: boolean };
  chooseRequest?: number;
  localOnly?: boolean;
  question?: string;
  modelName?: string;
  onFill?: (question: string) => void;
  onViewTopic?: () => void;
}) {
  const [files, setFiles] = useState<AssistantAttachment[]>([]);
  const [inventoryOwner, setInventoryOwner] = useState<string>();
  const [revision, refresh] = useState(0);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [showRemovalHistory, setShowRemovalHistory] = useState(false);
  const [browsingId, setBrowsingId] = useState("");
  type Topic = { id:string; title:string; revision:number; stale:boolean };
  const [topicList,setTopicList]=useState<{project:string;rows:Topic[]}>();
  const [replacement, setReplacement] = useState<{ previous: string; next: AssistantSourcePlan; conversation?: string }>();
  const [deleting, setDeleting] = useState<AssistantAttachment>();
  const selectedTitle = publishedTopic?.title;
  const selectionKey = JSON.stringify(selected);
  const [topicQuery,setTopicQuery]=useState("");
  useEffect(()=>{
    let live=true;
    if(adding && browsingId) void invoke<Topic[]>("wiki_topics",{projectId:browsingId}).then(rows=>{
      if(live) setTopicList({project:browsingId,rows:Array.isArray(rows)?rows:[]});
    },()=>{if(live)setTopicList(undefined);});
    return ()=>{live=false;};
  },[adding,browsingId]);
  const [documentQuery, setDocumentQuery] = useState("");
  const [imageProjectId, setImageProjectId] = useState("");
  const imageReturnFocus = useRef<HTMLElement | null>(null);
  const imageProject = view.projects.find((p) => p.id === imageProjectId);
  const pickerId = useId();
  const handled = useRef(chooseRequest);
  useEffect(() => {
    if (!chooseRequest || handled.current === chooseRequest) return;
    handled.current = chooseRequest;
    if (disabled || working) return;
    setBrowsingId(selected.projectId ?? currentProjectId ?? "");
    setDocumentQuery("");
    setAdding(true);
    requestAnimationFrame(() => pickerButton.current?.focus());
  }, [chooseRequest, selected.projectId, currentProjectId, disabled, working]);
  const pickerButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!adding || replacement) return;
    return dismissOnOutside(
      (event) =>
        event
          .composedPath()
          .some(
            (node) => node === pickerButton.current || node === picker.current ||
              (node instanceof Element && !!node.closest('[role="dialog"]')),
          ),
      () => setAdding(false),
    );
  }, [adding, replacement]);
  useEffect(() => {
    if (disabled) setAdding(false);
  }, [disabled]);
  const project = view.projects.find((item) => item.id === selected.projectId);
  const browsing = view.projects.find((item) => item.id === browsingId);
  const documentIds = selected.documentIds ?? [];
  const attachedIds = selected.attachments ?? [];
  const docs = view.documents.filter(
    (doc) => doc.projectId === project?.id && doc.status === "ready",
  );
  const availableDocuments = documentIds.filter((id) =>
    docs.some((doc) => doc.id === id),
  );
  const availableAttachments =
    inventoryOwner === conversationId && conversationId
      ? attachedIds.filter((id) => files.some((file) => file.id === id))
      : attachedIds;
  const photo = docs.find((doc) => doc.id === selected.image?.documentId);
  const remainingDocumentIds = documentIds.filter((id) => id !== photo?.id);
  const chosen = docs.filter(doc => remainingDocumentIds.includes(doc.id));
  const local = localLookup(question);
  const supportsLookup = !attachedIds.length && !selected.image && !selected.topic;
  const conflict = !local && !!project && exclusionHint(question);
  const narrowing = conflict && supportsLookup && chosen.length === documentIds.length
    ? narrowSelection(question, chosen) : undefined;
  function removeDocument(id: string) {
    const remaining = documentIds.filter(item => item !== id);
    onChange({ ...selected, projectId: remaining.length ? selected.projectId : null, documentIds: remaining });
  }
  function lookup(projectId: string) {
    if (!onFill || !supportsLookup || local) return;
    if (!selected.projectId) onChange({ projectId, documentIds: [] });
    setAdding(false);
    onFill(translate("精确查找 ", "Exact search ") + question.trim());
  }
  const selectedFiles = files.filter((file) => attachedIds.includes(file.id));
  const staleDocumentScope =
    (!!selected.projectId && !project) ||
    availableDocuments.length < documentIds.length;
  const staleAttachments = availableAttachments.length < attachedIds.length;
  const browsingDocs = view.documents.filter(
    (doc) =>
      doc.projectId === browsing?.id && doc.status === "ready",
  );
  const browsingSelection = browsingId === project?.id ? documentIds : [];
  const filter = documentQuery.trim().toLocaleLowerCase();
  const visibleDocs = browsingDocs.filter((doc) =>
    !imageName(doc.path) && doc.title.toLocaleLowerCase().includes(filter),
  );

  useEffect(() => {
    let active = true;
    if (!conversationId) {
      setFiles([]);
      setInventoryOwner(undefined);
      return;
    }
    void invoke<AssistantAttachment[]>("assistant_attachment_list", {
      conversationId,
    }).then(
      (next) => {
        if (active && Array.isArray(next)) {
          setFiles(next);
          setInventoryOwner(conversationId);
        }
      },
      (reason) => {
        if (active) setError(String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [conversationId, revision]);

  useEffect(() => {
    setDeleting(undefined);
    setShowRemovalHistory(false);
  }, [conversationId]);

  function describe(plan: AssistantSourcePlan) {
    const space = view.projects.find(p => p.id === plan.projectId)?.title;
    return [
      space,
      plan.topic && ((plan.topic.pageId === selected.topic?.pageId ? selectedTitle : topicList?.rows.find(row => row.id === plan.topic?.pageId)?.title) || translate("专题","Topic")) + " v" + plan.topic.revision,
      !plan.topic && space && !plan.documentIds?.length && translate("整个空间","Entire space"),
      ...plan.documentIds?.map(id => view.documents.find(doc => doc.id === id)?.path ?? id) ?? [],
      ...plan.attachments?.map(id => files.find(f => f.id === id)?.title ?? id) ?? [],
    ].filter(Boolean).join(" · ");
  }
  const scopeLifetime = selected.topic
    ? publishedTopic && !publishedTopic.valid
      ? translate("请重新选择有效的专题版本。","Select a current topic publication. ")
      : translate("后续提问沿用"+(selectedTitle?"《"+selectedTitle+"》":"已选专题")+" v"+selected.topic.revision+"，持续沿用至移除。","Following questions keep this topic at v"+selected.topic.revision+" until removed. ")
    : documentIds.length && !selected.image && !attachedIds.length
      ? translate("本轮使用 "+documentIds.length+" 篇，发送后清空。","Using "+documentIds.length+" document(s) for this turn only. ")
      : translate("仅本轮，发送后清除选择。","This turn only. Selection clears on send. ");

  function onChange(next: AssistantSourcePlan) {
    if(next.topic===selected.topic && next.topic && (next.projectId!==selected.projectId || next.documentIds?.length || next.attachments?.length || next.image)) {
      const {topic: _removed, ...remaining}=next;
      next=remaining.attachments?.length && !remaining.documentIds?.length && !remaining.image
        ? {...remaining,projectId:null} : remaining;
    }
    const changesScope = (next.projectId && selected.projectId && next.projectId !== selected.projectId)
      || (next.topic && !selected.topic && (selected.projectId || attachedIds.length))
      || (next.projectId && !next.documentIds?.length && documentIds.length)
      || (next.image && selected.image && next.image.documentId !== selected.image.documentId);
    if (changesScope || (selected.topic && (next.topic?.pageId !== selected.topic.pageId || next.topic.revision !== selected.topic.revision)
      && (next.projectId || next.attachments?.length || next.documentIds?.length || next.image))) {
      setReplacement({ previous: selectionKey, next, conversation: conversationId });
      return;
    }
    applySelection(next);
  }

  function applySelection(next: AssistantSourcePlan) {
    const removed = Boolean(
      (selected.topic && next.topic?.pageId!==selected.topic.pageId) ||
      (selected.projectId && selected.projectId !== next.projectId) ||
      (selected.image && selected.image.documentId !== next.image?.documentId) ||
      documentIds.some(id => !next.documentIds?.includes(id)) ||
      attachedIds.some(id => !next.attachments?.includes(id))
    );
    setShowRemovalHistory(removed);
    updateSelection(next);
  }

  async function attach() {
    setWorking(true);
    onBusy(true);
    setError("");
    try {
      if (files.length >= 12 || attachedIds.length >= 5)
        throw Error("本轮最多 5 个附件，会话最多保留 12 个。");
      const path = await open({
        multiple: true,
        directory: false,
        filters: [
          {
            name: "文本文件",
            extensions: ["md", "markdown", "txt", "json", "mmd"],
          },
        ],
      });
      if (!path) return;
      const paths = [...new Set(Array.isArray(path) ? path : [path])];
      if (!paths.length) return;
      const limit = Math.min(12 - files.length, 5 - attachedIds.length);
      if (paths.length > limit) throw Error(
        translate("未添加文件，请减少选择。超额项", "No files added. Select fewer files. Over limit") +
        " · " + paths.slice(limit).map(p => p.split(/[\\/]/).pop()).join("、")
      );
      const id = conversationId ?? (await ensureConversation());
      const added = new Set(attachedIds);
      const errors: string[] = [];
      for (const path of paths) {
        try {
          const file = await invoke<AssistantAttachment>("assistant_attachment_add", { conversationId: id, path });
          if (!file?.id) throw Error(translate("附件未保存", "Attachment not saved"));
          setFiles(old => [...old.filter(item => item.id !== file.id), file]);
          added.add(file.id);
        } catch (e) { errors.push(path.split(/[\\/]/).pop() + " · " + String(e)); }
      }
      if (errors.length) setError(errors.join(" · "));
      if (added.size !== attachedIds.length) onChange({ ...selected, attachments: [...added] });
      refresh((n) => n + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
      onBusy(false);
    }
  }

  async function remove(file: AssistantAttachment) {
    if (!conversationId) return;
    setWorking(true);
    onBusy(true);
    setError("");
    try {
      await invoke("assistant_attachment_delete", {
        conversationId,
        attachmentId: file.id,
      });
      setFiles((old) => old.filter((item) => item.id !== file.id));
      onChange({
        ...selected,
        attachments: attachedIds.filter((id) => id !== file.id),
      });
      setShowRemovalHistory(true);
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
      onBusy(false);
    }
  }

  const changeAttachments = (id: string) =>
    onChange({
      ...selected,
      attachments: attachedIds.includes(id)
        ? attachedIds.filter((item) => item !== id)
        : [...attachedIds, id],
    });

  return (
    <section
      className="question-sources question-source-chips"
      aria-label={msg("本轮资料与选项")}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || isImeEvent(event.nativeEvent) || !adding)
          return;
        event.stopPropagation();
        setAdding(false);
        pickerButton.current?.focus();
      }}
    >
      {onFill && (project || attachedIds.length > 0) && <div className="turn-source-summary">
        <span title={local ? undefined : modelName}>
          {propertyLookup(question) ? translate("本机查属性 · 不调用模型", "Local properties · No model") :
            local ? translate("本机查原文 · 不调用模型", "Local search · No model") :
            [translate("本轮", "This turn"), modelName || translate("未设置模型", "No model"),
             localOnly ? translate("网页关闭", "Web off") : translate("按需联网", "Web as needed")].join(" · ")}
        </span>
        <span>{scopeLifetime}</span>
        {project && supportsLookup && !conflict && !local && <button type="button" disabled={disabled || working}
          onClick={() => lookup(project.id)}
          title={translate("仅在本机逐行匹配，输入编号或短语", "Match a code or phrase locally, line by line")}>
          <Search size={13} aria-hidden />{translate("查原文", "Find text")}
        </button>}
      </div>}
      {conflict && <div className="turn-scope-conflict" role="status">
        {translate("请只保留允许使用的文档，并移除问题中的排除条件。", "Keep only allowed files and remove exclusions from your question.")}
        {narrowing && onFill && <button type="button" disabled={disabled || working} onClick={() => {
          removeDocument(narrowing.remove.id);
          onFill(narrowing.rest);
        }}>{translate("移除并修改问题", "Remove and edit question")} · {narrowing.remove.title}</button>}
      </div>}
      {selected.topic && <div className="composer-selected-sources topic-selection">
        <button className="question-source-chip" type="button" disabled={disabled||working} onClick={()=>onChange({})} title={translate("移除专题范围","Remove topic scope")}>{translate("专题","Topic")} · {selectedTitle || translate("已选专题","Selected topic")} · v{selected.topic.revision}<X size={14}/></button>
        {publishedTopic && !publishedTopic.valid && <span role="alert">{translate("专题资料已变化或暂不可核对。", "Topic sources changed or cannot be verified.")}</span>}
        {onViewTopic && <button type="button" disabled={disabled} onClick={onViewTopic}>{translate("查看专题","View topic")}</button>}
        {publishedTopic && !publishedTopic.valid && <button type="button" disabled={disabled} onClick={() => { setBrowsingId(selected.projectId || ""); setAdding(true); }}>{translate("重新选择已发布版本","Choose a published version")}</button>}
      </div>}
      {!selected.topic && (project || selectedFiles.length > 0) && (
        <div className="composer-selected-sources">
          {project && (!photo || remainingDocumentIds.length > 0) && (
            <button
              type="button"
              className="question-source-chip"
              aria-description={msg("移除当前知识空间范围")}
              title={
                docs
                  .filter((doc) => remainingDocumentIds.includes(doc.id))
                  .map((doc) => doc.title)
                  .join("、") || msg("移除整个空间")
              }
              disabled={disabled || working}
              onClick={() =>
                onChange({
                  ...selected,
                  projectId: photo ? project.id : null,
                  documentIds: photo ? [photo.id] : [],
                })
              }
            >
              <span>
                {project.title}
                {remainingDocumentIds.length
                  ? translate(
                      ` · ${remainingDocumentIds.length} 篇`,
                      ` · ${remainingDocumentIds.length} ${remainingDocumentIds.length === 1 ? "file" : "files"}`,
                    )
                  : msg(" · 整个空间")}
              </span>
              <X size={12} />
            </button>
          )}
          {chosen.map(doc => <button key={doc.id} type="button"
            className="question-source-chip chosen-document"
            disabled={disabled || working} title={doc.path}
            aria-label={translate("移除本轮文档 ", "Remove file ") + doc.title}
            onClick={() => removeDocument(doc.id)}>
            <span>{chosen.some(other => other.title === doc.title && other.id !== doc.id) ? doc.path : doc.title}</span>
            <X size={12} aria-hidden />
          </button>)}
          {photo && (
            <span className="composer-image-chip">
              <button
                type="button"
                disabled={disabled || working}
                title={translate(
                  "更改图片或读取方式",
                  "Change image or reading mode",
                )}
                onClick={(e) => {
                  imageReturnFocus.current = e.currentTarget;
                  setImageProjectId(photo.projectId);
                }}
              >
                <ImagePlus size={14} />
                <span>
                  {mediaLabel(photo.title)} ·{" "}
                  {selected.image?.mode === "vision"
                    ? translate("图片", "Image")
                    : selected.image?.mode === "description"
                      ? translate("描述", "Description")
                      : "OCR"}
                </span>
              </button>
              <button
                type="button"
                disabled={disabled || working}
                aria-label={translate("移除本轮图片", "Remove image from turn")}
                onClick={() =>
                  onChange({
                    ...selected,
                    projectId: remainingDocumentIds.length
                      ? selected.projectId
                      : null,
                    documentIds: remainingDocumentIds,
                    image: undefined,
                  })
                }
              >
                <X size={12} />
              </button>
            </span>
          )}
          {selectedFiles.map((file) => (
            <button
              key={file.id}
              type="button"
              className="question-source-chip"
              disabled={disabled || working}
              onClick={() => changeAttachments(file.id)}
              aria-label={translate(
                `移除本轮附件 ${file.title}`,
                `Remove attachment ${file.title}`,
              )}
              title={file.title}
            >
              <Paperclip size={13} />
              <span>{file.title}</span>
              <X size={12} />
            </button>
          ))}
        </div>
      )}
      {(staleDocumentScope || staleAttachments) && (
        <div role="alert">
          {msg("草稿选定的部分资料已不可用。请重新确认本轮资料。")}
          <button
            type="button"
            disabled={disabled || working}
            onClick={() =>
              onChange({
                projectId:
                  project && (!documentIds.length || availableDocuments.length)
                    ? project.id
                    : null,
                documentIds: availableDocuments,
                image: photo ? selected.image : undefined,
                attachments: availableAttachments,
              })
            }
          >
            {msg("移除失效选择")}
          </button>
        </div>
      )}
      {showRemovalHistory && (
        <small role="status">
          {translate(
            "已发送给模型的内容无法撤回。以往的消息、回答和引用摘录仍保留在会话历史中。",
            "Content already sent to the model cannot be recalled. Earlier messages, answers and quoted excerpts remain in the conversation history.",
          )}
        </small>
      )}
      {working && <p role="status">{msg("正在处理附件…")}</p>}
      {error && <p role="alert">{error}</p>}
      <button
        ref={pickerButton}
        title={adding ? msg("完成选择") : msg("添加资料")}
        aria-label={adding ? msg("完成选择") : msg("添加资料")}
        className="composer-add-source"
        type="button"
        aria-expanded={adding}
        aria-controls={adding ? pickerId : undefined}
        onClick={() => {
          if (!adding) {
            setBrowsingId(project?.id ?? currentProjectId ?? "");
            setDocumentQuery("");
          }
          setAdding(!adding);
        }}
        disabled={disabled || working}
      >
        <Plus size={16} />
        {adding ? msg("完成选择") : msg("添加资料")}
      </button>
      {adding && (
        <div
          id={pickerId}
          ref={picker}
          className="question-source-picker"
          role="group"
          aria-label={msg("选择本轮资料")}
        >
          <div className="question-source-picker-actions">
            <button
              type="button"
              disabled={disabled || working}
              onClick={() => void attach()}
            >
              <Paperclip size={15} />
              {msg("附加临时文件")}
            </button>
            {view.projects.length > 0 && (
              <button
                type="button"
                disabled={disabled || working}
                onClick={() => {
                  imageReturnFocus.current = pickerButton.current;
                  setAdding(false);
                  setImageProjectId(
                    browsing?.id ??
                      project?.id ??
                      currentProjectId ??
                      view.projects[0].id,
                  );
                }}
              >
                <ImagePlus size={15} />
                {translate("从空间选图提问", "Ask about a space image")}
              </button>
            )}
            {currentDocument && (
              <button
                type="button"
                disabled={disabled || working}
                onClick={() => {
                  setBrowsingId(currentDocument.projectId);
                  setDocumentQuery("");
                  const sameSpace = currentDocument.projectId === selected.projectId;
                  const isImage = imageName(currentDocument.path);
                  const keep = sameSpace ? documentIds.filter(id => !isImage || selected.image?.documentId !== id) : [];
                  const ids = [...new Set([...keep, currentDocument.id])];
                  if (ids.length > 5) {
                    setError(translate("最多 5 篇，请先移除一篇再添加。","Remove a document first. You can select up to five."));
                    return;
                  }
                  setError("");
                  onChange({
                    ...selected,
                    projectId: currentDocument.projectId,
                    documentIds: ids,
                    image: isImage
                      ? sameSpace && selected.image?.documentId === currentDocument.id
                        ? selected.image : { documentId: currentDocument.id, mode: "ocr" }
                      : sameSpace ? selected.image : undefined,
                  });
                }}
              >
                {msg("添加当前文档")} · {currentDocument.title}
              </button>
            )}
          </div>
          {!!view.projects.length && (
            <label>
              {msg("知识空间")}
              <select
                value={browsing ? browsingId : ""}
                disabled={disabled || working}
                onChange={(e) => {
                  setBrowsingId(e.target.value);
                  setDocumentQuery("");
                }}
              >
                <option value="">{msg("选择要浏览的空间")}</option>
                {view.projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {browsing && topicList?.project===browsing.id && topicList.rows.length>0 && <section className="topic-picker">
            <label>{translate("查找已发布专题","Find published topics")}<input value={topicQuery} onChange={e=>setTopicQuery(e.target.value)}/></label>
            {topicList.rows.filter(row=>row.title.toLocaleLowerCase().includes(topicQuery.trim().toLocaleLowerCase())).map(row=><button key={row.id} type="button" disabled={disabled||working||row.stale} onClick={()=>{onChange({projectId:browsing.id,topic:{pageId:row.id,revision:row.revision}});setAdding(false);}}>{row.title} · v{row.revision}{row.stale?' · '+translate("待核对","Needs review"):""}</button>)}
          </section>}
          {browsing && (
            <div className="question-source-documents">
              <small>
                {selected.topic && browsingId === project?.id ? translate("本轮使用已发布专题。","This turn uses a published topic.") : browsingId === project?.id
                  ? browsingSelection.length
                    ? translate(
                        `本轮已选 ${browsingSelection.length} 篇，最多 5 篇。`,
                        `${browsingSelection.length} selected for this turn (up to 5).`,
                      )
                    : msg("本轮使用整个空间。勾选文档可缩小范围。")
                  : msg("选择文档或整个空间后才会加入本轮。")}
              </small>
              <div className="turn-scope-actions">
                <button
                  type="button"
                  className="button small"
                  disabled={
                    disabled ||
                    working ||
                    !browsingDocs.length ||
                    (browsingId === project?.id && !documentIds.length && !selected.topic)
                  }
                  onClick={() =>
                    onChange({
                      ...selected,
                      projectId: browsing.id,
                      topic: undefined,
                      documentIds: [],
                      image: undefined,
                    })
                  }
                >
                  {msg("使用整个空间")}
                </button>
                {supportsLookup && !local && !conflict && onFill && (!selected.projectId || selected.projectId === browsing.id) &&
                  <button type="button" className="button small" disabled={disabled || working || !browsingDocs.length}
                    onClick={() => lookup(browsing.id)}>
                    <Search size={13} aria-hidden /> {translate("本机查原文", "Find text locally")}
                  </button>}
              </div>
              {browsingDocs.length > 5 && (
                <input
                  type="search"
                  aria-label={msg("筛选空间文档")}
                  placeholder={msg("筛选文档标题…")}
                  value={documentQuery}
                  onChange={(e) => setDocumentQuery(e.target.value)}
                />
              )}
              {!visibleDocs.length && (
                <small>
                  {filter
                    ? msg("没有匹配的文档。")
                    : browsingDocs.length ? translate("通过「从空间选图」添加图片。","Choose an image to add a picture.") : msg("空间中还没有可用文档。")}
                </small>
              )}
              {visibleDocs.map((doc) => (
                <label key={doc.id}>
                  <input
                    type="checkbox"
                    checked={browsingSelection.includes(doc.id)}
                    disabled={
                      disabled ||
                      working ||
                      (browsingSelection.length >= 5 &&
                        !browsingSelection.includes(doc.id))
                    }
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...browsingSelection, doc.id]
                        : browsingSelection.filter((id) => id !== doc.id);
                      onChange({
                        ...selected,
                        projectId: next.length ? browsing.id : null,
                        documentIds: next,
                        image:
                          selected.image &&
                          next.includes(selected.image.documentId)
                            ? selected.image
                            : undefined,
                      });
                    }}
                  />
                  {mediaLabel(doc.title)}
                </label>
              ))}
            </div>
          )}
          <div className="turn-scope-counts">
            <small>{translate("附件 · 本轮","Attachments · This turn")} {attachedIds.length}/5 · {translate("本会话","Conversation")} {files.length}/12</small>
            {!project && !attachedIds.length && <small>{msg("未添加资料")}</small>}
          </div>
          {!!files.length && (
            <div className="question-source-documents">
              {files.map((file) => (
                <div className="question-source-attachment" key={file.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={attachedIds.includes(file.id)}
                      disabled={
                        disabled ||
                        working ||
                        (attachedIds.length >= 5 &&
                          !attachedIds.includes(file.id))
                      }
                      onChange={() => changeAttachments(file.id)}
                    />
                    {file.title}
                  </label>
                  <button
                    type="button"
                    disabled={disabled || working}
                    onClick={() => setDeleting(file)}
                  >
                    {msg("删除附件")}
                  </button>
                </div>
              ))}
            </div>
          )}
          <small>
            {translate("所选资料可发送给已配置的聊天模型。","Selected sources may be sent to the configured model. ")}
            {scopeLifetime}
            {localOnly ? translate("网页搜索已关闭。","Web search is off.") : translate("允许按需搜索网页，受联网设置限制。","Web search is allowed if enabled in settings.")}
          </small>
        </div>
      )}
      {imageProject &&
        createPortal(
          <ChatImagePicker
            docs={view.documents.filter((d) => d.projectId === imageProject.id)}
            space={imageProject.title}
            selected={
              selected.projectId === imageProject.id
                ? selected.image
                : undefined
            }
            returnFocus={
              imageReturnFocus.current ?? pickerButton.current ?? undefined
            }
            onClose={() => setImageProjectId("")}
            onPick={(image) => {
              const keep =
                selected.projectId === imageProject.id
                  ? documentIds.filter(
                      (id) =>
                        id !== selected.image?.documentId &&
                        id !== image.documentId,
                    )
                  : [];
              if (keep.length >= 5) {
                setError(
                  translate(
                    "本轮最多选择五份空间资料，请先移除一份。",
                    "Remove a source first. A turn can include up to five space items.",
                  ),
                );
                setImageProjectId("");
                return;
              }
              onChange({
                ...selected,
                projectId: imageProject.id,
                documentIds: [...keep, image.documentId],
                image,
              });
              setError("");
              setImageProjectId("");
            }}
          />,
          document.body,
        )}
      {deleting && createPortal(
        <ModalDialog label={msg("删除附件")} onClose={() => setDeleting(undefined)}>
          <h2>{msg("删除附件")} · {deleting.title}</h2>
          <p>{translate("从本会话删除附件，已发送的内容无法撤回。仅取消本轮选择请取消勾选。","Remove this attachment from the conversation. Already sent content cannot be recalled. Uncheck to exclude for one turn.")}</p>
          <div className="modal-actions">
            <button type="button" data-autofocus onClick={() => setDeleting(undefined)}>{msg("取消")}</button>
            <button type="button" className="button danger" onClick={() => { setDeleting(undefined); void remove(deleting); }}>{translate("确认删除","Confirm deletion")}</button>
          </div>
        </ModalDialog>, document.body)}
      {replacement && replacement.previous === selectionKey && replacement.conversation === conversationId && createPortal(
        <ModalDialog label={translate("更换本轮资料？", "Change sources for this turn?")} onClose={() => setReplacement(undefined)}>
          <h2>{translate("更换本轮资料？", "Change sources for this turn?")}</h2>
          <p>{translate("当前资料","Current sources")} · {describe(selected)}</p>
          <p>{translate("更换后","After switching")} · {describe(replacement.next)}</p>
          <div className="modal-actions">
            <button className="button" data-autofocus type="button" onClick={() => setReplacement(undefined)}>{selected.topic ? translate("保留当前专题", "Keep current topic") : translate("保留当前资料","Keep current sources")}</button>
            <button className="button primary" type="button" onClick={() => { applySelection(replacement.next); setReplacement(undefined); }}>{translate("确认更换", "Switch sources")}</button>
          </div>
        </ModalDialog>, document.body)}
      {controls}
    </section>
  );
}
