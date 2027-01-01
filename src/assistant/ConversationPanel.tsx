import { WebReadReceipt } from "./WebLinks";
import { recallCopy } from "./recallCopy";
import { useLocale } from "../i18n";
import { writingActions } from "./WritingStart";
import { draftSources } from "./DraftEvidence";
import RevisionDesk from "./RevisionDesk";
import { revisionTarget } from "./revisionDraft";
import "./transcript.css";
import { InlineQuestionEditor, type EditQuestion } from "./InlineQuestionEditor";
import { ThreadFind, CompareAnswers } from "./ThreadTools";
import LookupReceipt from "./LookupReceipt";
import SpaceReview from "./SpaceReview";
import LocalIdentity from "./LocalIdentity";
import ChatGraphChoice from "./ChatGraphChoice";
import { capturePassage, type PassageSelection } from "./passageSelection";
import { dismissOnOutside } from "../platform/menu";
import { AnswerFollowup, type RevisionProvider } from "./AnswerFollowup";
import HistorySources, { topicVersion, type SourceReuse } from "./HistorySources";
import FailureRecovery from "./FailureRecovery";
import ContextReceipt from "./ContextReceipt";
import { msg, systemMessage, translate, type Message } from "../i18n";
import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  BriefcaseBusiness,
  CircleAlert,
  ChevronLeft, ChevronRight,
  ListTodo,
  Pencil,
  RotateCcw,
  FilePlus2,
  BookMarked,
  MoreHorizontal,
} from "lucide-react";
import { reviewContinuation } from "./continueReading";
import Answer from "../Answer";
import CopyTextButton from "../CopyTextButton";
import { retrievalLabel, rerankLabel } from "../knowledge/retrievalLabels";
import type { AnswerSnapshot } from "../answerContent";
import type { SearchResult } from "../types";
import { answerCitations } from "./sourceDisplay";
import {
  branchTurns,
  selectedCandidate,
  type Candidate,
  type CitationCheck,
  type Conversation,
  type ExternalSource,
  type MemoryUsage,
  type RetrievalTrace,
  type Turn,
} from "./types";

const legacyWebNotice =
  "联网搜索暂不可用，公开资料未核验。所选范围未找到足够证据。请检查资料、索引或联网设置。";

const preferenceLabels: Record<string, Message> = {
  structure: "回答结构",
  language: "回答语言",
  length: "回答篇幅",
  original_units: "资料单位",
};

export interface AnswerRecord {
  question: string;
  text: string;
  sources: SearchResult[];
  externalSources?: ExternalSource[];
  trace?: RetrievalTrace;
  memory?: MemoryUsage;
  citationChecks?: CitationCheck[];
  snapshot: AnswerSnapshot | null;
  complete: boolean;
  rejectedCharts: number[];
  chartWarnings: string[];
  warning: string;
}
const noRejectedCharts:number[] = [];
const noSources:SearchResult[] = [];
export function answerRecord(
  conversation: Conversation,
  turn: Turn,
  candidate: Candidate,
  root: string,
  mode: "keyword" | "hybrid" | "rerank" | "bridges" | "deep",
): AnswerRecord {
  const r = candidate.response;
  return {
    question: turn.question,
    text: r?.text ?? "",
    sources: r?.sources ?? noSources,
    externalSources: r?.externalSources,
    trace: r?.trace,
    memory: r?.memory,
    citationChecks: r?.citationChecks,
    complete:
      candidate.status === "complete" &&
      ["stop", "no_evidence"].includes(r?.finishReason ?? ""),
    rejectedCharts: r?.rejectedCharts ?? noRejectedCharts,
    chartWarnings: r?.chartWarnings ?? [],
    warning:
      candidate.status === "stopped"
        ? [msg("已停止，以下为未完成内容。"), candidate.error || r?.warning]
            .filter(Boolean)
            .join("\n")
        : candidate.error || r?.warning || "",
    snapshot: {
      id: candidate.id,
      workspaceRoot: root,
      scopeLabel: conversation.scopeLabel,
      scopePath: conversation.scope,
      mode:
        candidate.requestedMode ??
        (r?.retrievalMode === "bm25"
          ? "keyword"
          : r?.retrievalMode === "deep" || r?.retrievalMode === "bridges"
            ? r.retrievalMode
          : r?.rerankStatus === "applied"
            ? "rerank"
            : r?.retrievalMode === "hybrid"
              ? "hybrid"
              : mode),
      model: r?.model ?? "",
      createdAt: candidate.createdAt,
      finishReason: r?.finishReason,
      retrievalMode: r?.retrievalMode,
      rerankStatus: r?.rerankStatus,
    },
  };
}
export { ConversationHeader } from "./ConversationHeader";

function answerBasis(record: AnswerRecord, choices: SearchResult[]) {
  if (!record.complete || record.trace?.inventory && !choices.length) return;
  if (record.trace?.inventory && choices.length) return { label: translate("本轮原文", "Source text"), missing: false };
  if (record.trace?.route === "history-clarification")
    return { label: translate("选择要继续使用的回答", "Choose an earlier answer"), missing: true };
  if (record.trace?.graphRevision)
    return { label: translate("同名记录待区分", "Choose a matching record"), missing: true };
  if (record.snapshot?.finishReason === "no_evidence")
    return { label: msg("本轮未能核实"), missing: true };
  if (record.snapshot?.retrievalMode === "local-decision")
    return { label: retrievalLabel("local-decision"), missing: record.trace?.lookup?.outcome !== "complete" };
  if (record.snapshot?.retrievalMode === "local-link")
    return { label: translate("本轮关联 · 未写入图谱", "One-time link · Not saved to graph"), missing: false };
  if (record.snapshot?.retrievalMode === "local-compare")
    return { label: translate("临时比较表 · 本机整理", "One-time comparison · On device"), missing: false };
  if(record.trace?.reading && !record.trace.reading.sentChars)return {label:translate("本机原文核对","Local source check"),missing:false};
  if (record.trace?.reading) {
    const reading = record.trace.reading;
    const coverage = reading.selection ? translate("仅选区", "Selection only")
      : reading.full ? translate("已读全文", "Full document") : translate("分段阅读", "Partial reading");
    const label = record.trace.route === "mixed"
      ? [retrievalLabel(record.trace.route, true), coverage].join(" · ") : coverage;
    return { label, missing: false };
  }
  if (choices.length) {
    const web = choices.some((source) => source.external?.kind === "web");
    const local = choices.some((source) => source.external?.kind !== "web");
    return {
      label:
        local && web
          ? msg("本地资料与网页")
          : web
            ? msg("公开网页")
            : msg("所选资料"),
      missing: false,
    };
  }
  if (record.trace?.route === "app-info") return {label:translate("来自本机 Inkstone","From this installation of Inkstone"), missing:false};
  if (record.trace?.route === "direct")
    return { label: msg("直接回答 · 本轮未附来源"), missing: false };
}

// Keep the reading position when the timeline unmounts between workspaces.
const timelinePositions = new Map<string, number>();
function rememberPosition(id: string, top: number, bottom: boolean) {
  timelinePositions.delete(id);
  if (bottom) return;
  timelinePositions.set(id, top);
  if (timelinePositions.size > 80) timelinePositions.delete(timelinePositions.keys().next().value!);
}

export function ConversationTimeline({
  conversation,
  root,
  mode,
  busy,
  switching: navigating = false,
  progress,
  live,
  onOpen: openPreview,
  allowInsert = true,
  workbench = false,
  general = false,
  onCopy,
  onTransfer,
  onClip,
  onCreateTasks,
  onOrganize,
  prepareTopic,
  prepareDecision,
  revisionProvider,
  reviewProvider,
  onIllustrate,
  onWork,
  onContinue,
  onNextBatch,
  onSummarizeMatches,
  onVerifyClaim,
  onTestSpaceQuestion,
  rulesProject,
  reuse,
  onRetry,
  onRecoverDraft,
  onModelSettings,
  retryModels = [],
  onEdit,
  editLocalOnly,
  onQuestionEditChange,
  onSelect,
  onBranch,
  onRemember,memoryCards,
  onError,
}: {
  conversation: Conversation | null;
  root: string;
  mode: "keyword" | "hybrid" | "rerank" | "bridges" | "deep";
  busy: boolean;
  switching?: boolean;
  progress?: string;
  live: AnswerRecord | null;
  onOpen: (
    source: SearchResult,
    choices: SearchResult[],
    trigger?: HTMLButtonElement,
    graphProjectId?: string,
  ) => void;
  workbench?: boolean;
  general?: boolean;
  allowInsert?: boolean;
  onCopy: (answer: AnswerRecord) => void;
  onClip?: (turn:Turn,candidate:Candidate,text:string,selected:boolean)=>void;
  onTransfer: (kind: "save" | "insert", answer: AnswerRecord) => void;
  onCreateTasks?: (
    turn: Turn,
    candidate: Candidate | null,
    selection: string,
  ) => void;
  prepareDecision?: (turn:Turn, choices:SearchResult[], record:AnswerRecord) => (()=>void)|undefined;
  prepareTopic?: (turn: Turn, choices:SearchResult[]) => (()=>void) | undefined;
  onOrganize?: (turn: Turn, candidate: Candidate, record: AnswerRecord) => void;
  revisionProvider?: RevisionProvider;
  reviewProvider?: RevisionProvider;
  onIllustrate?: (text: string) => void;
  onWork?: (text:string,selected:boolean,sources:(SearchResult|undefined)[])=>void;
  reuse?: SourceReuse;
  onContinue?:()=>void;
  onNextBatch?:(turnId: string, aggregate?: boolean)=>void;
  onSummarizeMatches?: (excerpts:string[])=>void;
  onVerifyClaim?: (claim: string) => void;
  onTestSpaceQuestion?: (question: string, project: string, originalAnswer: string) => void;
  rulesProject?: string;
  onRetry: (turn: Turn, model?: string, skipCards?:boolean) => void;
  onRecoverDraft?: (instruction: string, answer: string) => void;
  onModelSettings?: (reference?: string) => void;
  retryModels?: { reference: string; label: string }[];
  onEdit: EditQuestion;
  editLocalOnly?: boolean;
  onQuestionEditChange?: (dirty: boolean) => void;
  onSelect: (turn: Turn, c: Candidate) => void;
  onBranch: (turn: Turn) => void;
  onRemember?:(turn:Turn)=>void;
  memoryCards?: import("./PersonalMemory").Card[];
  onError: (e: unknown) => void;
}) {
  const {language}=useLocale();
  const scroll = useRef<HTMLDivElement>(null),
    atBottom = useRef(true),
    lastScroll = useRef(0),
    [unread, setUnread] = useState(false);
  const { path, byId, siblingsByParent } = useMemo(()=>{
    const byId = new Map<string, Turn>();
    const siblingsByParent = new Map<string|null, Turn[]>();
    for (const turn of conversation?.turns ?? []) {
      byId.set(turn.id,turn);
      const siblings = siblingsByParent.get(turn.parentTurnId);
      if (siblings) siblings.push(turn);
      else siblingsByParent.set(turn.parentTurnId,[turn]);
    }
    return {path:conversation?branchTurns(conversation):[],byId,siblingsByParent};
  }, [conversation?.turns, conversation?.activeLeafId]);
  const [edit, setEdit] = useState<{ conversation: string; turn: Turn } | null>(null);
  const activeEdit = edit && conversation?.id === edit.conversation &&
    path.some(item => item.id === edit.turn.id) ? edit.turn : null;
  const switching = navigating || !!activeEdit;
  useLayoutEffect(() => {
    if (!edit || activeEdit) return;
    // A newly accepted branch can replace the edited row before the send
    // promise resolves. Follow it, but never move a different conversation.
    if (conversation?.id === edit.conversation) atBottom.current = true;
    setEdit(null);
  }, [conversation?.id, edit, activeEdit]);
  const requestedBranch = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!conversation || requestedBranch.current !== conversation.activeLeafId) return;
    const target = document.getElementById("review-turn-" + requestedBranch.current);
    if (!target) return;
    requestedBranch.current = undefined;
    atBottom.current = false;
    target.focus({preventScroll:true});
    target.scrollIntoView?.({block:"nearest"});
  }, [conversation?.activeLeafId]);
  useLayoutEffect(() => {
    const position = conversation && timelinePositions.get(conversation.id);
    atBottom.current = position == null;
    if (position != null && scroll.current) scroll.current.scrollTop = position;
  }, [conversation?.id]);
  useEffect(() => {
    if (atBottom.current) {
      scroll.current?.scrollTo?.({ top: scroll.current.scrollHeight });
      setUnread(false);
    } else setUnread(true);
  }, [
    conversation?.id,
    conversation?.activeLeafId,
    live?.text,
    conversation?.revision,
  ]);
  // A saved turn owns its selected space, even after the composer resets.
  const openForTurn = (turn?: Turn) =>
    (source: SearchResult, choices: SearchResult[], trigger?: HTMLButtonElement) => {
      if (general && choices.some((s) => s.matchKind === "graph"))
        openPreview(source, choices, trigger, turn?.sources?.projectId ?? undefined);
      else openPreview(source, choices, trigger);
    };
  const renderAnswer = (
    record: AnswerRecord,
    key: string,
    active = false,
    turn?: Turn,
    candidate?: Candidate,
  ) => {
    const onOpen = openForTurn(turn);
    const citations = answerCitations(
      record.sources,
      record.externalSources ?? [],
    );
    const choices = citations.filter((source): source is SearchResult =>
      Boolean(source),
    );
    const directRead = record.trace?.steps?.some(step => /^(读取链接|读取仓库) · /.test(step));
    const linkedPages = directRead && !active && choices.some(s => s.external?.kind === "web");
    const steps = writingActions(turn?.question ?? "");
    const draftEvidence = draftSources(citations, record.citationChecks);
    const transferGroundedDraft = (kind: "save" | "insert", text: string, selected?: number[]) => {
      const sources = draftEvidence.filter(item => selected?.includes(item.number)).map(item => ({...item.source, text: item.excerpt}));
      onTransfer(kind, {...record, text, sources, externalSources: [], citationChecks: [], rejectedCharts: []});
    };
    const first = choices[0];
    const basis = !active ? answerBasis(record, choices) : undefined;
    const review = record.trace?.inventory;
    const initial = review?.job && path.find(item =>
      selectedCandidate(item)?.response?.trace?.inventory?.job === review.job);
    const checkProject = turn?.sources?.projectId;
    // Earlier releases stored this boilerplate as the whole answer. A detailed
    // warning already explains the outcome; keep history intact and export the visible reason.
    const useNoticeAsAnswer =
      basis?.missing &&
      !!record.warning.trim() &&
      record.text.trim() === "未能从本轮指定资料核实请求。";
    const conciseWebNotice =
      useNoticeAsAnswer &&
      turn?.webAccess !== "local-only" &&
      !conversation?.scope &&
      !turn?.sources?.projectId &&
      !turn?.sources?.documentIds?.length &&
      !turn?.sources?.attachments?.length &&
      !choices.length &&
      record.warning.replace(/\s+/g, "") === legacyWebNotice;
    const notice = conciseWebNotice
      ? translate(
          "暂时无法联网核实。请稍后重试，或添加可供核对的资料。",
          "Web verification is temporarily unavailable. Try again later or add a source to check.",
        )
      : systemMessage(record.warning);
    const transferable = useNoticeAsAnswer
      ? { ...record, text: notice }
      : record;
    const lookup = record.snapshot?.retrievalMode;
    const saveDecision = prepareDecision && !active && turn && candidate?.status==="complete" && record.complete && record.snapshot?.finishReason==="stop" && !conversation?.archived
      ? prepareDecision(turn,choices,record) : undefined;
    const linked = lookup === "local-link" && record.snapshot?.finishReason === "stop";
    const compare = lookup === "local-compare" && record.complete;
    const pathStart = linked ? record.text.indexOf("\n\n") : -1;
    const earlierAnswers = turn && onRecoverDraft && record.trace?.route === "history-clarification"
      ? path.slice(0, path.findIndex(item => item.id === turn.id)).map((item, index) => ({
          item, index, reply: selectedCandidate(item)?.response,
        })).filter(({ reply }) => reply?.finishReason === "stop" && reply.trace?.route === "direct"
          && reply.text && !reply.sources?.length && !reply.externalSources?.length)
      : [];
    const retry =
      turn && candidate?.status === "complete" && record.text
        ? () => onRetry(turn)
        : undefined;
    const testedSpace = general ? turn?.sources?.projectId : rulesProject;
    const mayTestSpace = turn && rulesProject && testedSpace === rulesProject && onTestSpaceQuestion &&
      (choices.length > 0 || record.snapshot?.finishReason === "no_evidence") && !active;
    const interrupted = candidate?.status === "failed" || candidate?.status === "stopped";
    const alternatives = retryModels.filter(model => model.reference !== candidate?.modelReference);
    const switchModel = turn && alternatives.length > 0 && (
      <label>
        {translate("改用其他模型重答", "Regenerate with a different model")}
        <select
          value=""
          disabled={busy || switching || conversation?.archived}
          onChange={event => {
            if (event.target.value) onRetry(turn, event.target.value);
          }}
        >
          <option value="">{translate("选择模型…", "Choose model…")}</option>
          {alternatives.map(model => (
            <option key={model.reference} value={model.reference}>{model.label}</option>
          ))}
        </select>
      </label>
    );
    const technical = (record.snapshot ||
      record.trace ||
      record.memory ||
      turn) && (
      <details className="assistant-evidence assistant-technical">
        <summary>{msg("技术详情")}</summary>
        {turn && conversation && (
          <TurnSources
            turn={turn}
            candidate={candidate}
            conversation={conversation}
          />
        )}
        {useNoticeAsAnswer && <p>{record.text}</p>}
        {conciseWebNotice && <p>{record.warning}</p>}
        {record.snapshot && (
          <>
            <p>
              {record.snapshot.scopeLabel} ·{" "}
              {record.snapshot.model || msg("未调用问答模型")}
            </p>
            {record.snapshot.retrievalMode && (
              <p>
                {msg("实际检索 ·")}{" "}
                {retrievalLabel(record.snapshot.retrievalMode, !!record.trace?.reading)}
                {record.snapshot.rerankStatus &&
                  ` · ${rerankLabel(record.snapshot.rerankStatus)}`}
              </p>
            )}
          </>
        )}
        {record.trace && (
          <section aria-label={msg("本轮查阅")}>
            <p>{msg("本轮查阅")}</p>
            <small>{retrievalLabel(record.trace.route, !!record.trace.reading)}</small>
            {record.trace.steps?.map((step, index) => (
              <small key={index}>{/^(读取链接|读取仓库) · 已取得 [0-9]+ 份资料$/.test(step)
                ? msg(step.replace(/[0-9]+/, "{0}") as Message).replace("{0}", step.match(/[0-9]+/)![0])
                : systemMessage(step)}</small>
            ))}
            {record.trace.unread?.map((step, index) => (
              <small key={`unread-${index}`}>
                {msg("未核验 ·")} {systemMessage(step)}
              </small>
            ))}
          </section>
        )}
        {record.memory && (
          <section aria-label={msg("本轮上下文")}>
            <p>
              {msg("本轮上下文 · 已应用")} {record.memory.preferences.length}{" "}
              {msg("项表达偏好")}
            </p>
            {record.memory.cards?.map(({id,revision})=><small key={id}>{translate("本轮记忆","Memory")} · {memoryCards?.find(c=>c.id===id&&c.revision===revision)?.body??translate("已变更或不在当前范围","Changed or outside this scope")}</small>)}
            {turn&&!!record.memory.cards?.length&&<button type="button" className="memory-search-link"
              disabled={busy||switching||conversation?.archived} onClick={()=>onRetry(turn,undefined,true)}>
              <RotateCcw size={14}/>{recallCopy(language,"retry")}</button>}
            {record.memory.preferences.map((preference) => (
              <small key={preference.id}>
                {preferenceLabels[preference.key]
                  ? msg(preferenceLabels[preference.key])
                  : preference.key}{" "}
                ·{" "}
                {preference.scope === "space"
                  ? msg("当前空间")
                  : msg("全部空间")}
              </small>
            ))}
            {record.memory.history && (
              <small>{msg("已发送 1 条历史问题背景。")}</small>
            )}
            {record.memory.notes.map((note) => (
              <small key={note}>{note}</small>
            ))}
          </section>
        )}
      </details>
    );
    return (
      <div
        className="chat-reply"
        data-unverified={basis?.missing || undefined}
        data-notice-only={useNoticeAsAnswer || undefined}
        data-comparison={compare || undefined}
      >
        {linkedPages && (
          <WebReadReceipt sources={choices} onOpen={(source, trigger) => onOpen(source, choices, trigger)} />
        )}
        {basis && (!linkedPages || choices.some(s => s.external?.kind !== "web")) && (
          <div
            className="assistant-answer-basis"
            data-missing={basis.missing || undefined}
            data-direct={!basis.missing && !first && record.trace?.route==="direct" || undefined}
          >
            {basis.missing ? (
              <CircleAlert size={14} aria-hidden="true" />
            ) : (
              <BookOpen size={14} aria-hidden="true" />
            )}
            <span
              className={
                basis.missing && record.text ? "turn-sr-only" : undefined
              }
            >
              {basis.label}
            </span>
            {first && (
              <button
                type="button"
                title={lookup?.startsWith("local-")
                  ? translate("查看本机查到的原文", "View original passages")
                  : msg("查看本轮提供给模型的资料")}
                onClick={(event) => onOpen(first, choices, event.currentTarget)}
              >
                {msg("本轮依据 ·")} {choices.length}
              </button>
            )}
          </div>
        )}
        {mayTestSpace && (
          <button type="button" className="sm-link" disabled={busy || switching}
            onClick={() => onTestSpaceQuestion(turn.question, rulesProject, record.text || record.warning)}>
            {translate("在空间中试查这道问题", "Test this question in the space")}
          </button>
        )}
        {!active && record.snapshot?.finishReason==="provider_error" && choices.length > 0 && <div role="status" className="sr-progress">{translate("模型未能作答，以下为原文摘录。","The model could not respond. Source excerpts follow.")}</div>}
        {!active && record.trace?.historyContext && <details className="assistant-evidence assistant-history-context">
          <summary>{translate("已参考前文","Earlier context")} · {record.trace.historyContext.used} / {record.trace.historyContext.available} {translate("轮","turns")}</summary>
          <p>{translate("当前分支从近到远选取，按原顺序发送。","Recent turns from this branch were sent in conversation order.")} {record.trace.historyContext.characters.toLocaleString()} {translate("字","characters")}{record.trace.historyContext.excerpted ? translate("，较长消息已节选。", ". Longer messages were excerpted.") : ""}</p>
        </details>}
        {!active && record.trace?.inventory && (
          <SpaceReview trace={record.trace}
            provider={reviewProvider} excerptCount={choices.length}
            history={path}
            onAggregate={onNextBatch && turn && candidate?.id===turn.selectedCandidateId && reviewContinuation(conversation,general,turn.id,true)
              ? ()=>onNextBatch(turn.id,true): undefined} disabled={busy || switching || !!conversation?.archived}
            onCheck={checkProject && reuse?.refine && initial && initial.sources?.projectId === checkProject
              ? id => {
                const ids = initial.sources?.documentIds;
                if (!ids?.length || ids.includes(id)) reuse.refine?.(checkProject, [id], initial.question);
              } : undefined}
            onSummarize={onSummarizeMatches && choices.length && record.complete && choices.every(item =>
                item.text && item.external?.kind === "document" && item.external.projectId === checkProject)
              ? () => onSummarizeMatches(choices.map(item => (item.title || "") + " · " + item.text)) : undefined}
            onNext={onNextBatch && turn && candidate?.id === turn.selectedCandidateId && reviewContinuation(conversation, general, turn.id)
              ? () => onNextBatch(turn.id) : undefined} />
        )}
        {!active && !!record.trace?.reading?.sentChars && <div className="sr-progress">
          <span>{translate("本轮读取","Read this turn")} {record.trace.reading.sentChars.toLocaleString()} / {record.trace.reading.totalChars.toLocaleString()} {translate("字","characters")}</span>
          {record.trace.outline && (
            <details>
              <summary>{translate("本轮涉及章节", "Sections touched")} {record.trace.outline.reached}/{record.trace.outline.total}</summary>
              {record.trace.outline.gaps.length > 0 && <>
                {translate("本轮未涉及的章节起始行（前四处）", "First four untouched section offsets")}
                <ul>{record.trace.outline.gaps.map(line => <li key={line}>L{line}</li>)}</ul>
                {record.trace.outline.total - record.trace.outline.reached > record.trace.outline.gaps.length && <small>
                  {translate("本轮记录只保留部分未读起始行，列表未覆盖全部未读章节。","The record contains only some starting lines. More sections remain unread.")}
                </small>}
              </>}
            </details>
          )}
          {record.trace.reading.lines && <span>{translate("原文行号", "Source lines")} {record.trace.reading.lines[0]}–{record.trace.reading.lines[1]}</span>}
          {record.trace.reading.nextHeading && <span>{translate("接着读", "Next passage")} · {record.trace.reading.nextHeading}</span>}
          {record.trace.reading.next != null && !busy && !switching && !onContinue && <small>
            {turn?.id !== conversation?.activeLeafId
              ? translate("此处为历史断点，可从当前分支最后一轮继续。","Historical reading point. Resume from the last turn in this branch.")
              : translate("请先保留草稿并核对原文版本和资料范围，必要时重新选择文档。","Keep your draft and check the source version and scope. Reselect the document if it changed.")}
          </small>}
          {record.trace.reading.next!=null && turn?.id===conversation?.activeLeafId && onContinue &&
            <button type="button" disabled={busy||switching} onClick={onContinue}>{translate("继续阅读","Continue reading")}</button>}
        </div>}
        {record.text && !useNoticeAsAnswer && (
          <Answer
            startTable={compare}
            visualQuestion={!active && record.complete && record.snapshot?.finishReason==="stop" && !record.citationChecks?.length && !record.rejectedCharts.length ? record.question:undefined}
            text={directRead && record.trace?.route === "web-unavailable"
              ? systemMessage(record.text)
              : pathStart > 0 ? record.text.slice(0, pathStart) : record.text}
            sources={record.sources}
            externalSources={record.externalSources}
            citationChecks={record.citationChecks}
            onOpen={(source, trigger) => onOpen(source, choices, trigger)}
            pending={active || !record.complete}
            rejectedCharts={record.rejectedCharts}
            viewKey={key}
            onError={(message) => onError(message)}
          />
        )}
        {!active && record.complete && record.trace?.lookup &&
          <LookupReceipt key={key} lookup={record.trace.lookup} />}
        {pathStart > 0 && (
          <details className="lookup-path">
            <summary>{translate("如何关联", "How these notes connect")}</summary>
            <Answer
              text={record.text.slice(pathStart + 2)}
              sources={record.sources}
              externalSources={record.externalSources}
              onOpen={(source, trigger) => onOpen(source, choices, trigger)}
              viewKey={key + "-path"}
            />
          </details>
        )}
        {lookup === "local-choice" && record.complete && !active && !live && turn && conversation &&
          candidate && conversation.activeLeafId === turn.id && turn.selectedCandidateId === candidate.id &&
          !conversation.archived && !busy && !switching && choices.length > 1 && (
            <LocalIdentity key={JSON.stringify([root, conversation.id, candidate.id, general])}
              conversationId={conversation.id} candidateId={candidate.id} general={!!general}
              rows={choices} onOpen={onOpen} />
          )}
        {lookup === "local-missing" && !active && onModelSettings && (
          <button type="button" className="lookup-save" onClick={() => onModelSettings()}>
            {msg("连接问答模型")}
          </button>
        )}
        {compare && saveDecision && choices.length>=2 && choices.length<=5 &&
          <button type="button" className="lookup-save" disabled={busy||switching} onClick={saveDecision}>{translate("保存比较条件","Save comparison")}</button>}
        {compare && !active && !conversation?.archived && (
          <button type="button" className="lookup-save" disabled={busy || switching}
            onClick={() => onTransfer("save", transferable)}>
            <FilePlus2 size={15} aria-hidden="true" />
            {translate("把比较表存为笔记", "Save comparison as a note")}
          </button>
        )}
        {record.trace?.graphRevision && record.complete && !active && !live &&
          turn && conversation && candidate && conversation.activeLeafId === turn.id &&
          turn.selectedCandidateId === candidate.id && !conversation.archived && !busy && !switching && (
            <ChatGraphChoice key={JSON.stringify([root, conversation.id, candidate.id, general])}
              conversationId={conversation.id} candidateId={candidate.id}
              general={general} onOpen={onOpen} />
          )}
        {turn && onRecoverDraft && earlierAnswers.length > 0 && (
          <label className="assistant-recover-draft">
            {translate("把原回答带入草稿", "Bring an answer into the draft")}
            <select value="" disabled={busy || switching || conversation?.archived}
              onChange={event => {
                const selected = earlierAnswers.find(({ item }) => item.id === event.target.value);
                if (selected?.reply?.text) onRecoverDraft(turn.question, selected.reply.text);
              }}>
              <option value="">{translate("选择本会话的回答…", "Select a chat answer…")}</option>
              {earlierAnswers.map(({ item, index }) => <option key={item.id} value={item.id}>
                {index + 1} · {item.question.slice(0, 64)}
              </option>)}
            </select>
          </label>
        )}
        {candidate && <FailureRecovery candidate={candidate} onSettings={onModelSettings} onError={onError} />}
        {record.warning &&
          (useNoticeAsAnswer ||
            record.warning.trim() !== record.text.trim()) && (
            <div className="chat-reply-notice">{notice}</div>
          )}
        {record.chartWarnings.map((w, i) => (
          <div className="panel-warning" key={i}>
            {w}
          </div>
        ))}
        {turn && interrupted && (
          <div className="assistant-retry-actions" role="group" aria-label={translate("恢复本轮回答", "Recover this reply")}>
            <button type="button" disabled={busy || switching || conversation?.archived} onClick={() => onRetry(turn)}>
              {msg("重新生成")}
            </button>
            {switchModel}
          </div>
        )}
        {!!record.citationChecks?.length && (
          <section
            className="assistant-citation-checks"
            aria-label={msg("引用核对结果")}
          >
            <h4>{msg("部分结论需要核对")}</h4>
            <ul>
              {record.citationChecks.map((check, index) => (
                <li key={index} data-review={check.status}>
                  <strong>
                    {check.status === "conflict"
                      ? msg("与来源不一致")
                      : msg("待核对")}
                  </strong>{" "}
                  {check.excerpt}
                  {check.citations.map((number) => {
                    const source = citations[number - 1];
                    return source ? (
                      <button
                        key={number}
                        type="button"
                        className="assistant-check-source"
                        aria-label={msg("查看引用")+" "+number+" · "+(source.title||source.path)+" L"+source.startLine}
                        title={source.title ?? undefined}
                        onClick={(event) =>
                          onOpen(source, choices, event.currentTarget)
                        }
                      >
                        {msg("查看引用")} {number}
                      </button>
                    ) : null;
                  })}
                </li>
              ))}
            </ul>
          </section>
        )}
        {first && !basis && (
          <button
            className="chat-source-link"
            type="button"
            onClick={(event) => onOpen(first, choices, event.currentTarget)}
          >
            {msg("本轮依据 ·")} {choices.length}
          </button>
        )}
        {!active && turn?.sources && candidate?.status === "complete" && (
          <HistorySources
            key={JSON.stringify([conversation?.id,turn.id,candidate.id])}
            plan={turn.sources}
            question={!record.trace?.inventory && record.trace?.route === "local" ? turn.question : undefined}
            text={record.text}
            citations={citations}
            disabled={busy || switching || !!conversation?.archived}
            reuse={reuse}
          />
        )}
        {!active && turn && candidate?.status==="complete" && record.complete && record.snapshot?.finishReason==="stop" && !conversation?.archived &&
          ((steps.image && onIllustrate)||(steps.task && onCreateTasks)) && <div className="writing-actions">
          {steps.image && onIllustrate && <button type="button" disabled={busy||switching} onClick={()=>onIllustrate(record.text)}>
            {translate("根据此稿配图","Illustrate this draft")}</button>}
          {steps.task && onCreateTasks && <button type="button" disabled={busy||switching} onClick={()=>onCreateTasks(turn,candidate,"")}>
            {translate("核对并创建待办","Review tasks")}</button>}
        </div>}
        {active && record.text && (
          <div className="chat-action-row">
            <CopyTextButton text={record.text} label={translate("复制当前回答", "Copy answer so far")} />
          </div>
        )}
        {!active && (
          <ReplyActions
            key={key}
            versions={turn && candidate && turn.candidates.length>1 ?
              <AnswerVersions turn={turn} candidate={candidate} disabled={busy||!!switching||!!conversation?.archived} onSelect={onSelect}/> : undefined}
            comparison={turn && candidate && turn.candidates.length>1 ?
              <CompareAnswers turn={turn} current={candidate} disabled={busy||switching||!!conversation?.archived}
                choose={c=>onSelect(turn,c)} onOpen={openForTurn(turn)}/> : undefined}
            source={transferable.text}
            hasText={!!transferable.text}
            retryDisabled={busy || switching || conversation?.archived}
            onInspect={first && choices.some(item => !item.external || item.external.kind === "document")
              ? button => onOpen(first, choices, button) : undefined}
            onCopy={() => onCopy(transferable)}
            onSave={() => onTransfer("save", transferable)}
            onWork={onWork && record.complete && (!candidate || candidate.status==="complete") && record.text.trim()
              ? (selection)=>onWork(selection || record.text, !!selection, citations) : undefined}
            onClipError={onError}
            onClip={turn&&candidate&&onClip&&record.complete&&record.text.trim()
             ? (text,selected)=>onClip(turn,candidate,text,selected):undefined}
            onInsert={
              allowInsert ? () => onTransfer("insert", transferable) : undefined
            }
            onDecision={!compare ? saveDecision : undefined}
            onTopic={prepareTopic && turn && candidate?.status==="complete" && record.snapshot?.finishReason==="stop"
              && choices.length && !record.trace?.graphRevision && !conversation?.archived ? prepareTopic(turn,choices) : undefined}
            onOrganize={onOrganize && turn && candidate?.status === "complete" && record.text
              ? () => onOrganize(turn, candidate, transferable) : undefined}
            revision={
              conversation && turn && candidate && record.complete &&
              record.snapshot?.finishReason === "stop" && record.trace?.route === "direct" &&
              !record.memory?.history && !choices.length && !record.sources.length &&
              !record.externalSources?.length && !record.citationChecks?.length &&
              !turn.sources?.projectId && !turn.sources?.attachments?.length &&
              !turn.sources?.image && !turn.sources?.topic && !turn.sources?.documentIds?.length &&
              record.text.trim() && Array.from(record.text).length <= 12000 ? (
                <RevisionDesk
                  key={JSON.stringify([conversation.id,conversation.activeLeafId,turn.id,candidate.id])}
                  target={revisionTarget(conversation, path, turn, candidate.id, general)}
                  text={record.text}
                  question={record.question}
                  provider={revisionProvider}
                  onIllustrate={onIllustrate}
                  disabled={busy || switching || conversation.archived}
                  onSave={text => onTransfer("save", {...record, text})}
                  onInsert={allowInsert ? text=>onTransfer("insert", {...record,text}) : undefined}
                />
              ) : conversation && turn && candidate?.status === "complete" && record.complete && record.snapshot?.finishReason === "stop" && record.text.trim() && draftEvidence.length ? (
                <RevisionDesk key={JSON.stringify([conversation.id, conversation.activeLeafId, turn.id, candidate.id])}
                  target={{...revisionTarget(conversation, path, turn, candidate.id, general), grounded: true}}
                  question={record.question} text={record.text} evidence={draftEvidence} provider={revisionProvider}
                  disabled={busy || switching || conversation.archived} onIllustrate={onIllustrate}
                  onSave={(text, selected)=>transferGroundedDraft("save", text, selected)}
                  onInsert={allowInsert ? (text, selected)=>transferGroundedDraft("insert",text,selected) : undefined}/>
              ) : null
            }
            switchModel={interrupted ? null : switchModel}
            onRetry={retry}
            onCreateTask={
              onCreateTasks &&
              turn &&
              candidate?.status === "complete" &&
              record.text
                ? (selection) => onCreateTasks(turn, candidate, selection)
                : undefined
            }
            followup={selection => <AnswerFollowup record={record} provider={revisionProvider} selection={selection}
              sources={citations} disabled={busy || switching} onSave={text => onTransfer("save", {...record, text})}
              onInspect={source => onOpen(source, choices)} onVerify={onVerifyClaim} />}
            taskDisabled={busy || switching}
            workbench={workbench}
          >
            {technical}
            {turn && candidate && (
              <ContextReceipt
                candidate={candidate}
                turn={turn}
                parent={turn.parentTurnId ? byId.get(turn.parentTurnId) : undefined}
              />
            )}
          </ReplyActions>
        )}
      </div>
    );
  };
  return (
    <div
      className={`assistant-timeline ${workbench ? "workbench-timeline" : ""}`}
      ref={scroll}
      onScroll={() => {
        const el = scroll.current;
        if (el) {
          const gap=el.scrollHeight-el.scrollTop-el.clientHeight;
          atBottom.current=gap<=2 || (gap<48 && el.scrollTop>lastScroll.current);
          lastScroll.current=el.scrollTop;
          setUnread(!atBottom.current);
          if (conversation) rememberPosition(conversation.id, el.scrollTop, atBottom.current);
        }
      }}
    >
      <ThreadFind key={conversation?.id} container={scroll} conversation={conversation?.id} revision={conversation?.revision}
        pause={()=>{atBottom.current=false}} restore={top=>{
          const el=scroll.current;
          if(!el) return;
          el.scrollTop=top;
          lastScroll.current=el.scrollTop;
          atBottom.current=el.scrollHeight-el.clientHeight-el.scrollTop<=2;
          setUnread(!atBottom.current);
          if(conversation) rememberPosition(conversation.id,el.scrollTop,atBottom.current);
        }} />
      {path.length > 1 && (
        <p className="assistant-path turn-sr-only" aria-label={msg("当前会话分支")}>
          {msg("当前分支 ·")} {path.length}
          {msg("轮 · 每轮展示选中的回答")}
        </p>
      )}
      {path.map((turn, index) => {
        const candidate = selectedCandidate(turn);
        const siblings = siblingsByParent.get(turn.parentTurnId) ?? [];
        const parent = turn.parentTurnId ? byId.get(turn.parentTurnId) : undefined;
        if (candidate?.requestId && candidate.requestId === live?.snapshot?.id) return null;
        return (
          <section className="assistant-turn" tabIndex={-1} id={"review-turn-"+turn.id} key={turn.id}>
            {siblings.length > 1 && <small className="assistant-fork">
              {translate("问题分支","Question branch")} {siblings.indexOf(turn)+1}/{siblings.length}
              {parent && " · " + parent.question.slice(0,42)}
              {candidate && " · " + translate("回答版本","Answer version") + " " + (turn.candidates.indexOf(candidate)+1) + "/" + turn.candidates.length}
            </small>}
            {activeEdit?.id === turn.id ? (
              <InlineQuestionEditor
                turn={activeEdit}
                localOnly={editLocalOnly}
                locked={busy || navigating || !!conversation?.archived}
                onEdit={onEdit}
                onDirty={onQuestionEditChange}
                onClose={sent => {
                  setEdit(null);
                  if (sent) {
                    atBottom.current = true;
                    scroll.current?.scrollTo?.({ top: scroll.current.scrollHeight });
                  } else {
                    requestAnimationFrame(() => {
                      const action = document.getElementById("review-turn-" + turn.id)
                        ?.querySelector<HTMLButtonElement>(".chat-edit-trigger");
                      action?.focus({ preventScroll: true });
                      action?.scrollIntoView?.({ block: "nearest" });
                    });
                  }
                }}
              />
            ) : (
              <div className="chat-question-group">
                <div
                  className="assistant-question"
                  role="group"
                  aria-label={translate(`你 · 第${index + 1}轮`, `You · Turn ${index + 1}`)}
                >
                  <p>{turn.question}</p>
                </div>
                <div className="chat-question-actions has-edit-trigger">
                  <CopyTextButton text={turn.question} label={translate("复制问题", "Copy question")} />
                  {onRemember&&<button type="button" title={translate("记住这条","Remember this")} aria-label={translate("记住这条","Remember this")} disabled={busy||switching} onClick={()=>onRemember(turn)}><BookMarked size={14}/></button>}
                  <button
                    type="button"
                    title={msg("修改问题并分支")}
                    aria-label={msg("修改问题并分支")}
                    disabled={busy || switching || conversation?.archived}
                    className="chat-edit-trigger"
                    onClick={() => {
                      atBottom.current = false;
                      setEdit({ conversation: conversation!.id, turn });
                    }}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    {translate("修改问题", "Edit question")}
                  </button>
                  {onCreateTasks && (
                    <button
                      type="button"
                      title={msg("将原话转为任务")}
                      aria-label={msg("将原话转为任务")}
                      disabled={busy || switching}
                      onClick={() =>
                        onCreateTasks(
                          turn,
                          null,
                          window.getSelection()?.toString() ?? "",
                        )
                      }
                    >
                      <ListTodo size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}
            {candidate &&
              renderAnswer(
                answerRecord(conversation!, turn, candidate, root, mode),
                candidate.id,
                false,
                turn,
                candidate,
              )}
            {candidate &&
              (candidate.status !== "complete" ||
                !candidate.response?.text) && (
                <div className="assistant-branches">
                  <span>
                    {candidate.status === "stopped"
                      ? msg("已停止")
                      : candidate.status === "failed"
                        ? msg("生成失败")
                        : candidate.status === "source_changed"
                          ? msg("来源已变化")
                          : null}
                  </span>
                  {(candidate.status === "source_changed" ||
                    (candidate.status === "complete" && !candidate.response?.text)) && (
                    <button
                      disabled={busy || switching || conversation?.archived}
                      onClick={() => onRetry(turn)}
                    >
                      {msg("重新生成")}
                    </button>
                  )}
                </div>
              )}
          </section>
        );
      })}
      {live && (
        <section className="assistant-turn assistant-live">
          <div className="chat-question-group">
            <div className="assistant-question" role="group" aria-label={msg("你")}>
              <p>{live.question}</p>
            </div>
            <div className="chat-question-actions">
              <CopyTextButton text={live.question} label={translate("复制问题", "Copy question")} />
            </div>
          </div>
          {!live.text && <p
            className="assistant-run-progress"
            role="status"
            aria-atomic="true"
          >
            {progress || msg("正在准备本轮资料…")}
          </p>}
          {renderAnswer(live, live.snapshot?.id || "live", busy)}
        </section>
      )}
      {conversation &&
        conversation.turns.some((t) => !path.some((p) => p.id === t.id)) && (
          <details className="assistant-branch-list">
            <summary>{msg("其他问题分支")}</summary>
            {conversation.turns
              .filter((t) => !path.some((p) => p.id === t.id))
              .map((t) => (
                <button
                  key={t.id}
                  disabled={busy || switching}
                  onClick={() => { requestedBranch.current = t.id; onBranch(t); }}
                >
                  {t.question}
                  <small> · #{conversation.turns.indexOf(t)+1} · {conversation.turns.find(x=>x.id===t.parentTurnId)?.question.slice(0,42) ?? translate("起点","Start")}</small>
                </button>
              ))}
          </details>
        )}
      {unread && !activeEdit && (
        <button
          className="assistant-latest"
          onClick={() => {
            atBottom.current = true;
            setUnread(false);
            scroll.current?.scrollTo?.({
              top: scroll.current.scrollHeight,
              behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches?"auto":"smooth",
            });
          }}
        >
          {msg("回到最新回答")}
        </button>
      )}
    </div>
  );
}
function AnswerVersions({turn,candidate,disabled,onSelect}:{
  turn:Turn; candidate:Candidate; disabled:boolean; onSelect:(turn:Turn,candidate:Candidate)=>void;
}) {
  const index = turn.candidates.indexOf(candidate);
  return <span className="answer-versions">
    <button type="button" disabled={disabled||index<=0} title={translate("上一版","Previous version")}
      aria-label={translate("上一版","Previous version")} onClick={()=>onSelect(turn,turn.candidates[index-1])}>
      <ChevronLeft size={15}/>
    </button>
    <span className="answer-version-picker" title={translate("选择回答版本","Choose answer version")}>
      <span aria-hidden="true">{index+1} / {turn.candidates.length}</span>
      <span className="turn-sr-only">{translate(
        `当前选择 ${index+1}/${turn.candidates.length}`,
        `Selected ${index+1} of ${turn.candidates.length}`
      )}</span>
                    <select
                      aria-label={translate(`回答候选 ${turn.question}`, `Answer alternatives for ${turn.question}`)}
                      disabled={disabled}
                      value={candidate.id}
                      onChange={(e) => {
                        const c = turn.candidates.find(
                          (c) => c.id === e.target.value,
                        );
                        if (c) onSelect(turn, c);
                      }}
                    >
                      {turn.candidates.map((c, i) => (
                        <option value={c.id} key={c.id}>
                          {i + 1}/{turn.candidates.length} ·{" "}
                          {
                            {
                              complete: msg("已完成"),
                              stopped: msg("已停止"),
                              failed: msg("生成失败"),
                              generating: msg("生成中"),
                              source_changed: msg("来源已变化"),
                            }[c.status]
                          }
                        </option>
                      ))}
                    </select>
    </span>
    <button type="button" disabled={disabled||index>=turn.candidates.length-1} title={translate("下一版","Next version")}
      aria-label={translate("下一版","Next version")} onClick={()=>onSelect(turn,turn.candidates[index+1])}>
      <ChevronRight size={15}/>
    </button>
  </span>
}

// The transcript can contain hundreds of answers. Selection changes only
// concern the answer containing the current range and the previous owner.
const selectionOwners = new Map<Element, (inside:boolean)=>void>();
let selectedAnswer: Element | null = null;
function notifyAnswerSelection() {
  const range = window.getSelection();
  const anchor = range?.anchorNode;
  const hit = anchor instanceof Element ? anchor : anchor?.parentElement;
  const answer = !range?.isCollapsed && hit?.closest(".answer-text");
  const next = answer && range && answer.contains(range.focusNode) ? answer : null;
  if (selectedAnswer && selectedAnswer !== next) selectionOwners.get(selectedAnswer)?.(false);
  selectedAnswer = next;
  if (next) selectionOwners.get(next)?.(true);
}

function ReplyActions({
  versions,
  comparison,
  source,
  hasText,
  retryDisabled,
  switchModel,
  taskDisabled,
  workbench,
  onCopy,
  onInspect,
  onSave,
  onWork,
  onClip,
  onClipError,
  onOrganize,
  onTopic,
  onDecision,
  onInsert,
  onRetry,
  onCreateTask,
  followup,
  revision,
  children,
}: {
  versions?: ReactNode;
  comparison?: ReactNode;
  source: string;
  hasText: boolean;
  retryDisabled?: boolean;
  switchModel?: React.ReactNode;
  taskDisabled: boolean;
  workbench: boolean;
  onCopy: () => void;
  onInspect?: (button: HTMLButtonElement) => void;
  onSave: () => void;
  onWork?: (selection:string)=>void;
  onClip?: (text:string, selected:boolean)=>void;
  onClipError: (e:unknown)=>void;
  onOrganize?: () => void;
  onDecision?: () => void;
  onTopic?: () => void;
  onInsert?: () => void;
  onRetry?: () => void;
  onCreateTask?: (selection: string) => void;
  revision?: ReactNode;
  followup: (selection: () => PassageSelection) => ReactNode;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const area = useId();
  const holder = useRef<HTMLDivElement>(null);
  const passage = useRef<PassageSelection>({ text: "" });
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!expanded) return;
    return dismissOnOutside(
      (event) =>
        !!holder.current && event.composedPath().includes(holder.current),
      () => setExpanded(false),
    );
  }, [expanded]);

  const [passageReady, setPassageReady] = useState(false);
  useEffect(() => {
    const reply = holder.current?.closest(".chat-reply");
    const answer = reply?.querySelector(".answer-text");
    if (!answer) return;
    if (selectionOwners.size===0) document.addEventListener("selectionchange",notifyAnswerSelection);
    selectionOwners.set(answer, inside=>{
      if (inside) passage.current = capturePassage(answer, source);
      setPassageReady(inside);
    });
    return ()=>{
      selectionOwners.delete(answer);
      if (selectedAnswer === answer) selectedAnswer = null;
      if (!selectionOwners.size) document.removeEventListener("selectionchange",notifyAnswerSelection);
    };
  },[source]);

  // Native button focus can clear the selected passage before a click fires.
  function rememberPassage() {
    const answer = holder.current?.closest(".chat-reply")?.querySelector(".answer-text");
    passage.current = capturePassage(answer ?? null, source);
  }

  function choose(action: () => void) {
    setExpanded(false);
    trigger.current?.focus();
    action();
  }
  return (
    <div
      className="chat-reply-actions"
      ref={holder}
      onKeyDown={(event) => {
        if (expanded && event.key === "Escape") {
          event.stopPropagation();
          setExpanded(false);
          trigger.current?.focus();
        }
      }}
    >
      <div hidden={!passageReady} className="selection-actions" onMouseDown={e=>e.preventDefault()}>
        {followup(() => passage.current)}
      </div>
      <div
        className="chat-action-row"
        role="group"
        aria-label={translate("回答操作", "Answer actions")}
      >
        {versions}
        {hasText && (
          <>
            <CopyTextButton text={source} label={translate("复制回答", "Copy answer")} />
            {onInspect && <button type="button" title={translate("核对原句", "Check sources")}
              aria-label={translate("核对原句", "Check sources")} onClick={e => onInspect(e.currentTarget)}>
              <BookOpen size={15} aria-hidden />
            </button>}
            <button
              type="button"
              aria-label={msg("保存为文档")}
              title={translate("整篇保存为文档，保留来源","Save full answer with sources")}
              onClick={onSave}
            >
              <FilePlus2 size={16} aria-hidden="true" />
            </button>
            {onWork && <button type="button" className="reply-to-work"
              disabled={retryDisabled}
              onPointerDown={rememberPassage}
              onKeyDown={e=>{if(e.key==="Enter"||e.key===" ")rememberPassage()}}
              onClick={()=>onWork(passage.current.insideAnswer ? passage.current.text : "")}
              title={translate("只带入此回答或选中的文字，开始前可修改","Use only this answer or selection. Edit before starting.")}>
              <BriefcaseBusiness size={15} aria-hidden="true" />
              {translate("转为工作","To work")}</button>}
            {workbench && onRetry && (
              <button
                type="button"
                aria-label={msg("重新生成")}
                title={translate("重新生成 · 将再次请求服务","Regenerate · Sends another request")}
                disabled={retryDisabled}
                onClick={onRetry}
              >
                <RotateCcw size={15} aria-hidden="true" />
              </button>
            )}
          </>
        )}
        <button
          ref={trigger}
          type="button"
          aria-label={msg("更多回答操作")}
          title={msg("更多回答操作")}
          onPointerDown={rememberPassage}
          onKeyDown={(event) => {
            if (!expanded && (event.key === "Enter" || event.key === " "))
              rememberPassage();
          }}
          aria-controls={area}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <MoreHorizontal size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="chat-reply-details" id={area} hidden={!expanded}>
        {comparison}
        {(hasText || onCreateTask || (!workbench && onRetry)) && (
          <div className="chat-secondary-actions">
            {hasText && <>
            {onClip&&<button type="button" aria-label={translate("摘录到笔记","Clip to note")}
              title={translate("摘录到笔记 · 可先选中回答中的一段","Clip to note · select a passage first if desired")}

              onClick={()=>{
                const selected=passage.current;
                passage.current={text:""};
                if(selected.text&&!selected.insideAnswer){onClipError(translate("请选择同一条回答内的文字。","Select text within one answer."));return;}
                choose(()=>onClip(selected.text.trim()||source,!!selected.text.trim()));
              }}><BookMarked size={16} aria-hidden="true"/>{translate("摘录到笔记","Clip to note")}</button>}
            {onInspect && onCreateTask && <button type="button" disabled={taskDisabled}
              title={translate("记任务", "Create task")} aria-label={translate("记任务", "Create task")}
              onClick={() => {
                choose(()=>onCreateTask(passage.current.insideAnswer ? passage.current.text : ""));
                passage.current = {text:""};
              }}><ListTodo size={15} aria-hidden />{translate("记任务","Create task")}</button>}
            {Array.from(source).length > 12000 && <small>{translate("长文请选段后定向改写","Select a passage to revise a long answer")}</small>}
            {revision}
            {onOrganize && (
              <button type="button" className="organize-answer" disabled={taskDisabled} onClick={onOrganize}>
                <ListTodo size={15} aria-hidden="true" />{translate("整理到工作台", "Organize answer")}
              </button>
            )}
            </>}
            {hasText && (
              <button type="button" onClick={() => choose(onCopy)}>
                {translate("复制 Markdown 与来源", "Copy Markdown with sources")}
              </button>
            )}
            {hasText && (onDecision || onTopic || onCreateTask) && <small>{translate("保存到…","Save to…")}</small>}
            {hasText && onDecision && <button type="button" disabled={taskDisabled} onClick={()=>choose(onDecision)}>
              {translate("记下这次决定","Record a decision")}
            </button>}
            {hasText && onTopic && <button type="button" disabled={taskDisabled} onClick={()=>choose(onTopic)}>
              {translate("用回答来源创建专题","Create topic from answer sources")}
            </button>}
            {hasText && followup(() => passage.current)}
            {hasText && onInsert && (
              <button type="button" onClick={() => choose(onInsert)}>
                {msg("插入正文")}
              </button>
            )}

            {!onInspect && onCreateTask && (
              <button
                type="button"
                disabled={taskDisabled}
                onClick={() => choose(() => onCreateTask(passage.current.insideAnswer ? passage.current.text : ""))}
              >
                {msg("从回答创建任务")}
              </button>
            )}
            {!workbench && onRetry && (
              <button
                type="button"
                disabled={retryDisabled}
                onClick={() => choose(onRetry)}
              >
                {msg("重新生成")}
              </button>
            )}
          </div>
        )}
        {switchModel}
        {children}
      </div>
    </div>
  );
}

function TurnSources({
  turn,
  candidate,
  conversation,
}: {
  turn: Turn;
  candidate?: Candidate;
  conversation: Conversation;
}) {
  const response = candidate?.response;
  const picked = turn.sources;
  const documents = picked?.documentIds?.length ?? 0;
  const attachments = picked?.attachments?.length ?? 0;
  const selected = picked
    ? [
        picked.topic
          ? topicVersion(picked.topic.revision)
          : picked.projectId
          ? documents
            ? translate(
                `指定 ${documents} 篇文档`,
                `${documents} selected document${documents === 1 ? "" : "s"}`,
              )
            : msg("指定空间")
          : "",
        attachments
          ? translate(
              `${attachments} 份临时文件`,
              `${attachments} temporary file${attachments === 1 ? "" : "s"}`,
            )
          : "",
      ]
        .filter(Boolean)
        .join("、") || msg("未指定本地资料")
    : conversation.scopeLabel;
  const local =
    (response?.sources.length ?? 0) +
    (response?.externalSources?.filter((source) => source.kind !== "web")
      .length ?? 0);
  const publicEvidence = response?.externalSources?.some(
    (source) => source.kind === "web",
  );
  // Older records could mark a search with zero candidates even when it failed.
  const unavailable = response?.warning?.includes("联网搜索暂不可用");
  const searched =
    !unavailable &&
    response?.trace?.steps?.some((step) => step.startsWith("公开网页 · 检查 "));
  const web = publicEvidence
    ? msg("使用公开网页")
    : turn.webAccess === "local-only"
      ? msg("本轮禁止搜索网页")
      : searched
        ? msg("已搜索，未使用网页证据")
        : unavailable || response?.trace?.route === "web-unavailable"
          ? msg("公开网页未核验")
          : msg("未使用网页证据");
  return (
    <div
      className="assistant-turn-context"
      aria-label={msg("本轮资料与网页状态")}
    >
      <span>
        {selected}
        {response
          ? translate(
              ` · ${local} 段本地证据`,
              ` · ${local} local passage${local === 1 ? "" : "s"}`,
            )
          : ""}
      </span>
      {(response || turn.webAccess === "local-only") && <span>{web}</span>}
    </div>
  );
}

export function EvidencePreview({
  source,
  busy,
  unavailable = false,
  onClose,
  onOpen,
}: {
  source: SearchResult;
  busy: boolean;
  unavailable?: boolean;

  onClose: () => void;
  onOpen: () => void;
}) {
  return (
    <>
      <p className="muted">
        {source.startLine === source.endLine
          ? translate(`第 ${source.startLine} 行`, `Line ${source.startLine}`)
          : translate(
              `第 ${source.startLine}–${source.endLine} 行`,
              `Lines ${source.startLine}–${source.endLine}`,
            )}
        {" · "}
        {translate(
          "本轮来源快照。打开原文时会核对当前版本。",
          "Snapshot for this turn. Opening the source checks the current version.",
        )}
      </p>
      {unavailable && (
        <p role="status" className="panel-warning">
          {msg(
            "来源已删除、移入回收站或不在当前空间。此处保留历史快照，无法作为当前资料核对。",
          )}
        </p>
      )}
      {source.heading && <h3>{source.heading}</h3>}
      <pre className="assistant-evidence-text">{source.text}</pre>
      <details>
        <summary>{msg("来源版本")}</summary>
        <code>{source.hash}</code>
      </details>
      <div className="modal-actions">
        <button disabled={busy} onClick={onClose}>
          {msg("回到会话")}
        </button>
        <button
          className="primary"
          disabled={busy || unavailable}
          onClick={onOpen}
        >
          {msg("打开原文并核对版本")}
        </button>
      </div>
    </>
  );
}
