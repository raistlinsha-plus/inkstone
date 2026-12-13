import { imageName } from "../library/mediaTypes";
import type { LibraryView } from "../library";
import { invoke } from "../platform/ipc";
import type { Conversation } from "./types";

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
