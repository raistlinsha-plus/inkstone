import { imageName } from "../library/mediaTypes";
import type { LibraryView } from "../library";
import { invoke } from "../platform/ipc";
import { branchTurns, selectedCandidate, type Conversation } from "./types";

type ReadingSource = { projectId: string; documentId: string; hash: string };

// Match the saved reading receipt to the selected answer on this branch.
// A citation alone does not mean the user chose that document as the scope.
export function continuationSource(conversation: Conversation | null): ReadingSource | undefined {
  if (!conversation?.activeLeafId || conversation.archived || conversation.scope) return;
  const turn = conversation.turns.find(item => item.id === conversation.activeLeafId);
  const plan = turn?.sources;
  if (!plan?.projectId || plan.documentIds?.length !== 1 ||
      plan.attachments?.length || plan.image || plan.topic) return;
  const documentId = plan.documentIds[0];
  const answer = turn?.candidates.find(item => item.id === turn.selectedCandidateId);
  const response = answer?.response;
  const reading = response?.trace?.reading;
  if (!documentId || answer?.status !== "complete" || response?.finishReason !== "stop" ||
      response.scope || response.memory?.history || response.sources?.length ||
      (response.trace?.route !== "direct-document" && response.trace?.route !== "mixed") ||
      !reading?.hash || reading.selection || reading.full || !(reading.sentChars > 0) ||
      reading.next == null || !(reading.next > reading.start)) return;
  const evidence = response.externalSources;
  if (!evidence?.length || !evidence.every(source =>
    source.kind === "document" && source.projectId === plan.projectId &&
    source.documentId === documentId && source.contentHash === reading.hash
  )) return;
  return { projectId: plan.projectId, documentId, hash: reading.hash };
}

export async function verifyReadingSource(source: ReadingSource, view: LibraryView) {
  const { projectId, documentId, hash } = source;
  if (!view.projects.some(project => project.id === projectId && !project.archived) ||
      !view.documents.some(doc => doc.id === documentId && doc.projectId === projectId && doc.status === "ready"))
    return false;
  const version = await invoke("library_answer_source", { documentId });
  return !!version && !version.archived && version.hash === hash &&
    version.document.id === documentId && version.document.projectId === projectId &&
    version.document.status === "ready" && !imageName(version.document.path);
}

// Receipts live on the selected branch. Restore only the newest page of each
// job and only its original scope. Older versions had no job identifier.
export function reviewContinuation(conversation: Conversation | null, general: boolean, turnId = conversation?.activeLeafId, aggregate=false): { job?: string; local?: boolean; projectId?: string; documentIds?: string[] } | undefined {
  if (!turnId || !conversation?.activeLeafId || conversation.archived) return;
  const path = branchTurns(conversation);
  const position = path.findIndex(turn => turn.id === turnId);
  if (position < 0) return;
  const turn = path[position];
  const selected = turn.candidates.find(item => item.id === turn.selectedCandidateId);
  const answer = selected?.response;
  const page = answer?.trace?.inventory;
  if (!page || answer?.finishReason !== "stop" || selected?.status !== "complete" ||
      answer.trace?.route !== "local" || answer.trace.reading || answer.memory?.history ||
      !(aggregate ? page.job && page.batch>1 && page.matches == null && page.remaining===0
        : page.matches != null ? page.shown < page.matches : page.remaining > 0)) return;
  const local = page.matches != null;
  if (conversation.scope && !(local && page.job && !general)) return;
  if (page.job ? !/^[a-f0-9]{12}$/.test(page.job) ||
      path.slice(position + 1).some(later => selectedCandidate(later)?.response?.trace?.inventory?.job === page.job)
    : turnId !== conversation.activeLeafId) return;
  const cursor = page.job ? { job: page.job, local } : {};
  const plan = turn.sources;
  if (!general) return plan?.projectId ? undefined : cursor;
  const ids = plan?.documentIds;
  if (!plan?.projectId || plan.attachments?.length || (ids?.length && !(page.job && local)) ||
      plan.topic || plan.image || answer.sources?.length ||
      answer.externalSources?.some(item => item.kind !== "document" || item.projectId !== plan.projectId ||
        (ids?.length && (!item.documentId || !ids.includes(item.documentId))))) return;
  return { ...cursor, projectId: plan.projectId, ...(ids?.length ? { documentIds: ids } : {}) };
}
