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
  contextReceipt?: TransportReceipt | null;
  id: string;
  requestId: string;
  requestedMode?: "keyword" | "hybrid" | "rerank";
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
export interface VisionConsent { previewHash: string; documentId: string; model: string; baseUrl: string }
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
  route: string;
  steps: string[];
  unread: string[];
}
export interface StartQuestion {
  visionConsent?: VisionConsent;
  sources?: AssistantSourcePlan;
  webAccess?: AssistantWebAccess;
  memoryOptions?: { skipPreferences: boolean; history: HistoryRef | null };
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
  let id = conversation.activeLeafId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const t = conversation.turns.find((t) => t.id === id);
    if (!t) break;
    result.unshift(t);
    id = t.parentTurnId;
  }
  return result;
}
