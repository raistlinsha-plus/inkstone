import type { ChatResponse } from "../types";
export interface TransportReceipt {
  attempts: {
    service:
      | "answer"
      | "webPlan"
      | "reviewPassages"
      | "structured"
      | "embedding"
      | "rerank"
      | "webSearch"
      | "webPage";
    inputChars: number;
    sources?: {
      documents: number;
      wiki: number;
      attachments: number;
      web: number;
    } | null;
    httpStatus: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
  }[];
  overflow: number;
  citedSources?: number | null;
}

export interface Candidate {
  transport?: {
    phase: "queued" | "connecting" | "waiting" | "receiving";
    elapsedMs: number;
    firstTextMs?: number | null;
    httpStatus?: number | null;
    retryAt?: number | null;
  } | null;
  modelReference?: string;
  contextReceipt?: TransportReceipt | null;
  id: string;
  requestId: string;
  requestedMode?: "keyword" | "hybrid" | "rerank" | "bridges" | "deep";
  status: "generating" | "complete" | "stopped" | "failed" | "source_changed";
  createdAt: string;
  error: string | null;
  response: ChatResponse | null;
}
export interface Turn {
  id: string;
  parentTurnId: string | null;
  question: string;
  createdAt: string;
  selectedCandidateId: string | null;
  candidates: Candidate[];
  sources?: AssistantSourcePlan;
  webAccess?: AssistantWebAccess;
}
export interface Conversation {
  id: string;
  title: string;
  scope: string | null;
  scopeLabel: string;
  archived: boolean;
  draft: string;
  draftContext?: AssistantDraftContext;
  revision: number;
  createdAt: string;
  updatedAt: string;
  activeLeafId: string | null;
  turns: Turn[];
}
export interface ConversationSummary {
  id: string;
  title: string;
  scope: string | null;
  scopeLabel: string;
  archived: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
  activeLeafId: string | null;
  turnCount: number;
  pinned?: boolean;
}
export interface HistoryRef {
  conversationId: string;
  turnId: string;
  digest: string;
}
export interface HistoryPreview {
  reference: HistoryRef;
  title: string;
  excerpt: string;
  createdAt: string;
}
export interface MemoryUsage {
  cards?: {id:string;revision:number}[];
  preferences: {
    id: string;
    revision: number;
    key: string;
    scope: "global" | "space";
  }[];
  history: { conversationId: string; turnId: string } | null;
  notes: string[];
}
export interface CitationCheck {
  excerpt: string;
  citations: number[];
  status: "conflict" | "unverified";
}
export interface ChatImage {
  documentId: string;
  mode: "ocr" | "description" | "vision";
}
export interface VisionConsent { reference?:string; previewHash: string; documentId: string; model: string; baseUrl: string }
export interface AssistantSourcePlan {
  topic?: { pageId: string; revision: number };
  image?: ChatImage;
  projectId?: string | null;
  documentIds?: string[];
  attachments?: string[];
}
export type AssistantWebAccess = "auto" | "local-only";
export interface AssistantDraftContext {
  sources?: AssistantSourcePlan;
  webAccess?: AssistantWebAccess;
  branch?: { parentTurnId: string | null };
}
export interface AssistantAttachment {
  id: string;
  title: string;
  size: number;
}
export interface ExternalSource {
  id: string;
  kind: "web" | "attachment" | "document";
  label: string;
  url?: string | null;
  excerpt?: string | null;
  capturedAt?: string | null;
  attachmentId?: string | null;
  projectId?: string | null;
  documentId?: string | null;
  contentHash?: string | null;
  citation: number;
}
export interface RetrievalTrace {
  lookup?: {
    kind: "identity" | "comparison" | "decision";
    searches: number;
    sources: number;
    outcome: "complete" | "partial" | "ambiguous" | "missing" | "limit";
    viaWiki: boolean;
  } | null;
  graphRevision?: string;
  outline?: { reached: number; total: number; gaps: number[] };
  inventory?: {
    job?: string;
    matchingDocuments?: number;
    issueIds?: string[];
    total: number;
    read: number;
    skipped: number;
    failed: number;
    remaining: number;
    batch: number;
    estimate: number;
    characters: number;
    matches?: number;
    shown: number;
  };
  historyContext?: {used:number; available:number; characters:number; excerpted:boolean};
  reading?: {lines?: [number, number]; nextHeading?: string; hash:string; selection?: import("../knowledge/SpaceRules").Excerpt|null; sentChars:number; totalChars:number; start:number; next?:number|null; full:boolean}|null;
  route: string;
  steps: string[];
  unread: string[];
}
export interface StartQuestion {
  visionConsent?: VisionConsent;
  sources?: AssistantSourcePlan;
  webAccess?: AssistantWebAccess;
  memoryOptions?: { decision?:{project:string;model:string;address:string;id:string;revision:number;digest:string}; cards?:{id:string;revision:number}[]; skipPreferences: boolean; history: HistoryRef | null;
    retrievalOverride?: import("../knowledge/SpaceRules").Mode;
    readingMode?: import("../knowledge/SpaceRules").ReadingMode;
    selection?: import("../knowledge/SpaceRules").Excerpt;
    model?: string;
    editedFrom?: string;
    retryModel?: string;
  };
  question: string;
  parentTurnId?: string | null;
  regenerateTurnId?: string | null;
  requestId: string;
  semantic: boolean;
  retrievalMode: string;
}
export function selectedCandidate(turn: Turn) {
  return (
    turn.candidates.find((c) => c.id === turn.selectedCandidateId) ??
    turn.candidates.at(-1)
  );
}
export function branchTurns(conversation: Conversation): Turn[] {
  const result: Turn[] = [],
    seen = new Set<string>();
  const byId = new Map(conversation.turns.map(turn=>[turn.id,turn]));
  let id = conversation.activeLeafId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const t = byId.get(id);
    if (!t) break;
    result.push(t);
    id = t.parentTurnId;
  }
  return result.reverse();
}
