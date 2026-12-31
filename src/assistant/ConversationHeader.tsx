import { MiniTrigger } from "./MiniChat";
import { msg, translate as t } from "../i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Expand,
  Minimize2, Pin, PinOff,
  Search, MessageSquarePlus,
  History,
  MoreHorizontal,
  PanelRightClose, PanelRightOpen,
  ArrowUpRight,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { isImeEvent } from "../platform/ime";
import { dismissDetailsOnOutside, focusMenuButton } from "../platform/menu";
import ModalDialog from "../ModalDialog";
import {
  branchTurns,
  type Conversation,
  type ConversationSummary,
  type HistoryPreview,
} from "./types";
import ConversationActionDialog, { actionFor, type ConversationAction } from "./ConversationActionDialog";
import type { AssistantController } from "./useAssistant";
export function ConversationHeader({
  controller,
  disabled,
  generating = false,
  expanded,
  onExpand,
  onDock,
  onNew,
  onActivate,
  onError,
  onUseHistory,
  onPreferences,
  showNew = true,
  scope = null,
  dock,
}: {
  dock?: {
    modes: ReactNode;
    onClose: () => void;
    onGeneral?: () => void;
    canOpenGeneral: boolean;
  };
  controller: AssistantController;
  disabled: boolean;
  generating?: boolean;
  expanded: boolean;
  onExpand: () => void;
  onDock?: () => void;
  onNew: () => void;
  onActivate: (c: Conversation) => void;
  onError: (e: unknown) => void;
  onPreferences?: () => void;
  showNew?: boolean;
  onUseHistory?: (preview: HistoryPreview) => void;
  scope?: string | null;
}) {
  const [action, setAction] = useState<ConversationAction>();
  const [fullBackup, setFullBackup] = useState(false);
  const [dialog, setDialog] = useState<
      "history" | "background" | "export" | null
    >(null),
    [filter, setFilter] = useState(""),
    [archived, setArchived] = useState(false),
    [exportText, setExportText] = useState(""),
    [working, setWorking] = useState(false);
  const [background, setBackground] = useState<Conversation>();
  const [preview, setPreview] = useState<HistoryPreview>();
  const [previewError, setPreviewError] = useState("");
  const [exportJson, setExportJson] = useState("");
  const [exportData, setExportData] = useState({ current: "", all: "" });
  const [exportScope, setExportScope] = useState("current");
  const [refreshHistory, setRefreshHistory] = useState(0);
  const historyList = useRef<HTMLDivElement>(null);
  const retained = useRef<{key:string; count:number; id:string; index:number} | undefined>(undefined);
  const historyKey = JSON.stringify([controller.workspaceKey,archived,filter]);
  function returnToHistory(id:string) {
    retained.current = {key:historyKey,count:rows.length,id,index:rows.findIndex(r=>r.id===id)};
    setRefreshHistory(i=>i+1);
    setDialog("history");
  }
  async function changeHistory(row: ConversationSummary, attrs: {title?: string; archived?: boolean}) {
    if (row.id === controller.conversation?.id) await controller.update(attrs);
    else {
      await invoke("assistant_update", {
        conversationId: row.id, expectedRevision: row.revision, general: controller.general, ...attrs,
      });
      await controller.list();
    }
    returnToHistory(row.id);
  }
  const [rows, setRows] = useState<ConversationSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [searchError, setSearchError] = useState("");
  const searchSequence = useRef(0);
  useEffect(() => {
    const sequence = ++searchSequence.current;
    if (dialog !== "history") return;
    const restore = retained.current?.key === historyKey ? retained.current : undefined;
    retained.current = undefined;
    setSearching(true);
    setRows([]);
    setSearchError("");
    setHasMore(false);
    async function search() {
      const seen = new Map<string, ConversationSummary>();
      let offset = 0;
      try {
        // A pin or an archive can reorder every page. Re-read the loaded range
        // from the start and restore the edited row or its nearest neighbour.
        do {
          const page = await controller.search(archived, filter, offset);
          if (sequence !== searchSequence.current) return;
          for (const row of page) seen.set(row.id,row);
          offset += page.length;
          setHasMore(page.length === 200);
          if (page.length < 200) break;
        } while (offset < (restore?.count ?? 0));
      } catch (e) {
        if (sequence === searchSequence.current) setSearchError(String(e));
      } finally {
        if (sequence === searchSequence.current) {
          const loaded = Array.from(seen.values());
          setRows(loaded);
          setSearching(false);
          if (restore && loaded.length) {
            const found = loaded.findIndex(r=>r.id===restore.id);
            const index = found >= 0 ? found : Math.max(0,Math.min(restore.index,loaded.length-1));
            requestAnimationFrame(() => {
              if (sequence !== searchSequence.current) return;
              const button = historyList.current?.children[index]?.querySelector("button");
              button?.focus({preventScroll:true});
              button?.scrollIntoView?.({block:"nearest"});
            });
          }
        }
      }
    }
    const timer = setTimeout(() => void search(), restore ? 0 : 200);
    return () => {
      clearTimeout(timer);
      ++searchSequence.current;
    };
  }, [dialog, historyKey, filter, archived, controller.search, refreshHistory]);
  async function loadMore() {
    const sequence = searchSequence.current;
    setSearching(true);
    setSearchError("");
    try {
      const next = await controller.search(archived, filter, rows.length);
      if (sequence !== searchSequence.current) return;
      setRows((old) => [
        ...old,
        ...next.filter((r) => !old.some((x) => x.id === r.id)),
      ]);
      setHasMore(next.length === 200);
    } catch (e) {
      if (sequence === searchSequence.current) setSearchError(String(e));
    } finally {
      if (sequence === searchSequence.current) setSearching(false);
    }
  }
  const c = controller.conversation;
  const parents = new Set(c?.turns?.map(turn => turn.parentTurnId));
  const branchCount = c?.turns?.filter(turn => !parents.has(turn.id)).length ?? 0;
  const firstQuestion = c?.turns?.[0]?.question ?? "";
  const autoTitle = Array.from(firstQuestion).slice(0, 32).join("");
  const namedTitle =
    c?.title && c.title !== autoTitle && c.title !== "新会话" ? c.title : "";
  const conversationTitle = c?.title === "新会话" && !c.turns?.length ? msg("新会话") : c?.title;
  let headerTitle = conversationTitle || msg("新会话");
  if (firstQuestion && c?.title === autoTitle) {
    headerTitle = controller.general ? firstQuestion : msg("当前会话");
  }
  useEffect(() => {
    setBackground(undefined);
    setPreview(undefined);
    setDialog(null);
    setAction(undefined);
  }, [controller.workspaceKey]);
  const backgroundTurn = preview && background?.turns.find(turn => turn.id === preview.reference.turnId);
  async function openBackgroundTurn() {
    if (!backgroundTurn || !background) return;
    const targetId = backgroundTurn.id;
    await (controller.flushForNavigation ?? controller.flushDraft)();
    const next = await controller.load(background.id);
    if (!next) return;
    onActivate(next);
    setDialog(null);
    if (!branchTurns(next).some(turn=>turn.id===targetId)) {
      onError(t("原分支已变化，请从会话中重新选择。","The original branch changed. Select a question again."));
      return;
    }
    requestAnimationFrame(() => {
      const target = document.getElementById("review-turn-"+targetId);
      target?.focus({preventScroll:true});
      target?.scrollIntoView?.({block:"center"});
    });
  }
  async function previewQuestion(turnId: string) {
    if (!background) return;
    setPreview(undefined);
    setPreviewError("");
    setWorking(true);
    try {
      setPreview(
        await invoke<HistoryPreview>("assistant_history_preview", {
          workspaceRoot: controller.workspaceKey,
          scope,
          reference: { conversationId: background.id, turnId, digest: "" },
        }),
      );
    } catch (error) {
      setPreviewError(String(error));
    } finally {
      setWorking(false);
    }
  }
  async function run(fn: () => Promise<void>) {
    setWorking(true);
    try {
      await fn();
    } catch (e) {
      onError(e);
    } finally {
      setWorking(false);
    }
  }
  const expandAction = (
    <button
      type="button"
      onClick={onExpand}
      aria-pressed={expanded}
      aria-label={expanded ? msg("返回编辑") : msg("展开问答")}
      title={expanded ? msg("返回编辑") : msg("展开问答")}
    >
      {expanded ? <Minimize2 size={15} /> : <Expand size={15} />}
      <span>{expanded ? msg("返回编辑") : msg("展开问答")}</span>
    </button>
  );
  return (
    <>
      <div
        className={
          dock ? "panel-tabs contextual-ask-header" : "assistant-toolbar workbench-page-bar"
        }
      >
        {dock ? (
          dock.modes
        ) : (
          <div className="assistant-conversation-title">
            <strong className="workbench-page-title" title={headerTitle}>{headerTitle}</strong>
            {c?.archived && <small>{msg("已归档")}</small>}
          </div>
        )}
        <div className="assistant-toolbar-actions">
          <MiniTrigger/>
          {!!c?.turns?.length&&<button type="button" aria-label={t("查找本次会话","Find in chat")} title={t("查找本次会话","Find in chat")}
            onClick={()=>window.dispatchEvent(new CustomEvent("inkstone-find-in-thread",{detail:c.id}))}>
            <Search size={15}/>
          </button>}
          <button
            disabled={disabled}
            onClick={() => {
              setDialog("history");
            }}
            title={msg("会话历史")}
            aria-label={dock ? msg("会话历史") : msg("会话")}
          >
            <History size={15} />
            <span>{msg("会话")}</span>
          </button>
          {showNew && (
            <button
              disabled={disabled}
              onClick={onNew}
              aria-label={dock ? msg("新建会话") : msg("新建")}
              title={msg("新建会话")}
            >
              <MessageSquarePlus size={15} />
              <span>{msg("新建")}</span>
            </button>
          )}
          {onDock && <button type="button" aria-label={t("在文档旁继续","Dock beside document")} title={t("在文档旁继续","Dock beside document")} onClick={onDock}><PanelRightOpen size={15}/></button>}
          {expandAction}
          {!dock && onPreferences && (
            <button
              disabled={disabled}
              onClick={onPreferences}
              title={msg("回答偏好")}
              aria-label={msg("回答偏好")}
            >
              <SlidersHorizontal size={15} />
              <span>{msg("回答偏好")}</span>
            </button>
          )}
          {(c || dock) && (
            <details
              ref={dismissDetailsOnOutside}
              className="assistant-manage"
              onKeyDown={(event) => {
                if (isImeEvent(event.nativeEvent)) return;
                const details = event.currentTarget;
                const summary = details.querySelector("summary");
                const fromTrigger = event.target === summary;
                const openWithKeyboard = fromTrigger && !details.open &&
                  ["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key);
                if (openWithKeyboard || (details.open && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))) {
                  event.preventDefault();
                  event.stopPropagation();
                  details.open = true;
                  focusMenuButton(details, event.key);
                } else if (details.open && ["Escape", "Tab"].includes(event.key)) {
                  if (event.key === "Escape") event.preventDefault();
                  event.stopPropagation();
                  details.open = false;
                  summary?.focus({ preventScroll: true });
                }
              }}
            >
              <summary
                aria-label={dock ? msg("更多会话操作") : msg("管理当前会话")}
                title={dock ? msg("更多会话操作") : msg("管理当前会话")}
                onClick={(e) => e.currentTarget.focus({ preventScroll: true })}
              >
                <MoreHorizontal size={16} />
              </summary>
              <div
                onClick={(event) => {
                  const details = event.currentTarget.closest("details");
                  if (!details || !(event.target as Element).closest("button")) return;
                  details.open = false;
                  details.querySelector("summary")?.focus();
                }}
              >
                {dock?.onGeneral && (
                  <button
                    disabled={!dock.canOpenGeneral}
                    onClick={dock.onGeneral}
                  >
                    <ArrowUpRight size={15} /> {msg("通用问答")}
                  </button>
                )}
                {dock && onPreferences && (
                  <button disabled={disabled} onClick={onPreferences}>
                    <SlidersHorizontal size={15} /> {msg("回答偏好")}
                  </button>
                )}
                {c && (
                  <>
                    <button
                      disabled={disabled || generating}
                      onClick={() => setAction(actionFor(controller, c, "rename"))}
                    >
                      {msg("重命名会话")}
                    </button>
                    <button
                      disabled={disabled || generating}
                      onClick={() =>
                        void run(async () => {
                          await controller.update({ archived: !c.archived });
                        })
                      }
                    >
                      {c.archived ? msg("取消归档") : msg("归档会话")}
                    </button>
                    <button
                      disabled={disabled || generating}
                      onClick={() =>
                        void run(async () => {
                          const data = await invoke<{
                            markdown: string;
                            allMarkdown: string;
                            json: string;
                          }>("assistant_export", {
                            conversationId: c.id,
                            ...(controller.general ? { general: true } : {}),
                          });
                          setExportText(data.markdown);
                          setExportData({
                            current: data.markdown,
                            all: data.allMarkdown,
                          });
                          setExportScope("current");
                          setFullBackup(false);
                          setExportJson(data.json);
                          setDialog("export");
                        })
                      }
                    >
                      {msg("导出会话")}
                    </button>
                    <button
                      disabled={disabled || generating || working}
                      onClick={() => setAction(actionFor(controller, c, "delete"))}
                    >
                      {msg("删除会话…")}
                    </button>
                  </>
                )}
              </div>
            </details>
          )}
          {dock && (
            <button
              type="button"
              aria-label={msg("收起知识侧栏")}
              title={msg("收起知识侧栏")}
              onClick={dock.onClose}
            >
              <PanelRightClose size={15} />
            </button>
          )}
        </div>
      </div>
      {dock && (namedTitle || c?.archived) && (
        <div className="contextual-thread-title">
          {namedTitle && <strong title={namedTitle}>{namedTitle}</strong>}
          {c?.archived && <span>{msg("已归档")}</span>}
        </div>
      )}
      {controller.error && (
        <div className="panel-warning" role="alert">
          {controller.error}
          {controller.draftFailed && (
            <button
              disabled={disabled || working}
              onClick={() => void run(() => controller.flushDraft())}
            >
              {msg("重试保存草稿")}
            </button>
          )}
        </div>
      )}
      {action && <ConversationActionDialog
        action={action}
        controller={controller}
        disabled={disabled || (action.target.active && generating)}
        onNew={onNew}
        onClose={committed => {
          setAction(undefined);
          if (committed && dialog === "history") returnToHistory(action.target.id);
        }}
      />}
      {dialog && (
        <ModalDialog
          label={
            dialog === "background"
              ? msg("选择历史背景")
              : dialog === "history"
                ? msg("问答会话")
                : msg("导出问答会话")
          }
          className="assistant-history-dialog"
          busy={working}
          onClose={() => setDialog(null)}
        >
          <div className="modal-heading">
            <h2>
              {dialog === "background"
                ? msg("选择历史背景")
                : dialog === "history"
                  ? msg("问答会话")
                  : msg("导出会话 Markdown")}
            </h2>
            <button
              aria-label={msg("关闭会话管理")}
              onClick={() => setDialog(null)}
              disabled={working}
            >
              <X size={18} />
            </button>
          </div>
          {dialog === "history" && (
            <>
              <label>
                {msg("查找会话")}
                <input
                  autoFocus
                  maxLength={200}
                  disabled={working}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t("搜索会话标题或提问…","Search titles or questions…")}
                />
              </label>
              <label className="assistant-archive-toggle">
                <input
                  type="checkbox"
                  disabled={working}
                  checked={archived}
                  onChange={(e) => setArchived(e.target.checked)}
                />
                {msg("显示已归档会话")}
              </label>
              <div className="assistant-history-list" ref={historyList} aria-busy={searching}>
                {rows.map((row) => (
                  <div className="assistant-history-row" key={row.id}>
                    <button
                      disabled={working}
                      aria-current={c?.id === row.id ? "true" : undefined}
                      onClick={() =>
                        void run(async () => {
                          await (controller.flushForNavigation ?? controller.flushDraft)();
                          const next = await controller.load(row.id);
                          if (next) {
                            onActivate(next);
                            setDialog(null);
                          }
                        })
                      }
                    >
                      <strong>{row.title}</strong>
                      <small>
                        {row.scopeLabel} · {row.turnCount}{msg("轮")}
                        {row.archived ? msg(" · 已归档") : ""}
                      </small>
                    </button>
                    <button type="button" className="sr-pin" aria-pressed={!!row.pinned}
                      title={row.pinned?t("取消置顶","Unpin"):t("置顶会话","Pin chat")}
                      aria-label={(row.pinned?t("取消置顶","Unpin"):t("置顶会话","Pin chat"))+" · "+row.title}
                      disabled={working || searching}
                      onClick={()=>void run(async()=>{
                        await invoke("assistant_pin",{conversationId:row.id,pinned:!row.pinned,general:controller.general});
                        returnToHistory(row.id);
                      })}>
                      {row.pinned?<PinOff size={14}/>:<Pin size={14}/>}
                    </button>
                    <div className="history-record-actions">
                      <button type="button" disabled={working || searching || generating || controller.isRunning?.(row.id)}
                        title={t("改名","Rename")} aria-label={t("改名","Rename") + " · " + row.title}
                        onClick={e => setAction(actionFor(controller, row, "rename", e.currentTarget))}>
                        {t("改名","Rename")}
                      </button>
                      <button type="button" disabled={working || searching || generating || controller.isRunning?.(row.id)}
                        aria-label={(row.archived ? t("恢复","Restore") : t("归档","Archive")) + " · " + row.title}
                        onClick={() => void run(() => changeHistory(row, {archived: !row.archived}))}>
                        {row.archived ? t("恢复","Restore") : t("归档","Archive")}
                      </button>
                      <button type="button" className="conversation-delete"
                        disabled={working || searching || generating || controller.isRunning?.(row.id)}
                        aria-label={msg("删除会话…") + " · " + row.title}
                        onClick={e => setAction(actionFor(controller, row, "delete", e.currentTarget))}>
                        {t("删除", "Delete")}
                      </button>
                    </div>
                    {onUseHistory &&
                      !row.archived &&
                      row.turnCount > 0 &&
                      (!scope || row.scope === scope) && (
                        <button
                          className="text-button"
                          disabled={working}
                          onClick={() =>
                            void run(async () => {
                              setBackground(
                                await invoke<Conversation>("assistant_get", {
                                  conversationId: row.id,
                                }),
                              );
                              setPreview(undefined);
                              setPreviewError("");
                              setDialog("background");
                            })
                          }
                        >
                          {msg("选作背景")}
                        </button>
                      )}
                  </div>
                ))}
                {!searching && !searchError && !rows.length && (
                  <p className="muted">
                    {controller.general
                      ? msg("暂无匹配的通用会话。")
                      : msg("本空间暂无匹配会话。")}
                    {!archived && <button type="button" onClick={() => setArchived(true)}>{t("包含已归档会话","Include archived")}</button>}
                  </p>
                )}
              </div>
              {searchError && <p role="alert">{searchError}</p>}
              <p className="muted" role="status">
                {searching
                  ? msg("正在查找…")
                  : `已显示${rows.length}条${hasMore ? "，还有更多会话" : "，已显示全部匹配会话"}`}
              </p>
              {(hasMore || searchError) && (
                <button disabled={searching} onClick={() => void loadMore()}>
                  {searchError ? msg("重试查找") : msg("加载更多会话")}
                </button>
              )}
            </>
          )}
          {dialog === "background" && background && (
            <>
              <p>{background.title} {msg("· 当前分支")}</p>
              <label>
                {msg("选择一个历史问题")}
                <select
                  disabled={working}
                  value={preview?.reference.turnId ?? ""}
                  onChange={(event) => void previewQuestion(event.target.value)}
                >
                  <option value="" disabled>
                    {msg("请选择")}
                  </option>
                  {branchTurns(background)
                    .slice(-200)
                    .map((turn) => (
                      <option key={turn.id} value={turn.id}>
                        {turn.question.slice(0, 100)}
                      </option>
                    ))}
                </select>
              </label>
              {previewError && <p role="alert">{previewError}</p>}
              {preview && (
                <>
                  <p className="muted">
                    {new Date(preview.createdAt).toLocaleString()} {msg("· 最多 400 字")}
                  </p>
                  <blockquote>{preview.excerpt}</blockquote>
                  <p className="muted">
                    {t("仅作背景","Background only")} · {Array.from(preview.excerpt).length}
                    {backgroundTurn && Array.from(backgroundTurn.question).length > Array.from(preview.excerpt).length
                      ? t(" 字，已截断"," characters, truncated") : t(" 字，完整问题"," characters, full question")}
                  </p>
                  {backgroundTurn && <button type="button" disabled={working || generating}
                    className="text-button" onClick={() => void run(openBackgroundTurn)}>
                    {t("打开原轮，不加入本轮","Open original turn without attaching")}
                  </button>}
                </>
              )}
              <p className="muted">
                {msg("确认后，预览片段会随下一次问答发给聊天模型，作为理解问题的背景。检索仍使用你当前输入的问题。")}
              </p>
              <div className="modal-actions">
                <button disabled={working} onClick={() => returnToHistory(background.id)}>
                  {msg("返回会话")}
                </button>
                <button
                  className="primary"
                  disabled={working || !preview}
                  onClick={() => {
                    if (!preview) return;
                    onUseHistory?.(preview);
                    setDialog(null);
                  }}
                >
                  {msg("加入本轮")}
                </button>
              </div>
            </>
          )}
          {dialog === "export" && (
            <>
              <div className="modal-actions">
                <button aria-pressed={!fullBackup} onClick={() => setFullBackup(false)}>{t("导出选定内容","Export selected content")}</button>
                <button aria-pressed={fullBackup} onClick={() => setFullBackup(true)}>{t("备份完整会话","Back up full conversation")}</button>
              </div>
              {fullBackup ? <>
                <p>{t("全部分支", "All branches")} {branchCount} · {t("全部候选及来源快照，含当前未选中的内容。","Includes every candidate and source snapshot, even when unselected.")}</p>
                <label>JSON<textarea className="assistant-export" readOnly value={exportJson} rows={12}/></label>
              </> : <>
              <label>
                {msg("导出范围")}
                <select
                  aria-label={msg("会话导出范围")}
                  value={exportScope}
                  onChange={(e) => {
                    setExportScope(e.target.value);
                    setExportText(
                      e.target.value === "all"
                        ? exportData.all
                        : exportData.current,
                    );
                  }}
                >
                  <option value="current">{msg("当前分支与选中回答")}</option>
                  <option value="all">{msg("全部分支与全部候选")}</option>
                </select>
              </label>
              <label>
                Markdown
                <textarea
                  className="assistant-export"
                  readOnly
                  value={exportText}
                  rows={12}
                />
              </label>
              </>}
              <div className="modal-actions">
                {!fullBackup ? <>
                <button
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(exportText)
                      .catch(onError)
                  }
                >
                  {msg("复制 Markdown")}
                </button>
                <button
                  onClick={() => {
                    const blob = new Blob([exportText], {
                        type: "text/markdown;charset=utf-8",
                      }),
                      url = URL.createObjectURL(blob),
                      a = document.createElement("a");
                    a.href = url;
                    a.download = `${c?.title || "问答会话"}.md`;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  {msg("下载 Markdown")}
                </button>
                </> :
                <button
                  onClick={() => {
                    const blob = new Blob([exportJson], {
                        type: "application/json;charset=utf-8",
                      }),
                      url = URL.createObjectURL(blob),
                      a = document.createElement("a");
                    a.href = url;
                    a.download = "Inkstone-问答会话.json";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  {msg("下载 JSON")}
                </button>}
              </div>
            </>
          )}
        </ModalDialog>
      )}
    </>
  );
}
