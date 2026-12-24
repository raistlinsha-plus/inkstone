import {
  branchTurns,
  selectedCandidate,
  type Conversation,
  type Turn,
} from "../assistant/types";

export interface Discussion {
  question: string;
  askedAt: string;
  answer: string;
  answeredAt: string;
}

// Only the visible branch, up to (but not including) the chosen answer.
// Earlier text is an attributed excerpt. It never becomes a source anchor.
export function priorDiscussion(
  conversation: Conversation | null | undefined,
  current: Turn,
  project: string,
  general: boolean,
): Discussion[] {
  if (!conversation || conversation.archived) return [];
  const branch = branchTurns(conversation);
  const end = branch.findIndex((turn) => turn.id === current.id);
  if (end < 1) return [];
  const allowed = new Set(current.sources?.documentIds ?? []);
  return branch
    .slice(0, end)
    .reverse()
    .flatMap((turn) => {
      const scope = turn.sources;
      const selected = selectedCandidate(turn);
      const answer = selected?.response;
      if (
        !answer ||
        selected?.status !== "complete" ||
        answer.finishReason !== "stop" ||
        !answer.text.trim() ||
        answer.warning ||
        scope?.image ||
        scope?.attachments?.length ||
        scope?.topic ||
        ((general || scope?.projectId) && scope?.projectId !== project) ||
        answer.externalSources?.length ||
        answer.sources.some((s) => s.external) ||
        (allowed.size &&
          (!scope?.documentIds?.length ||
            scope.documentIds.some((id) => !allowed.has(id)) ||
            answer.sources.some(
              (s) => !s.documentId || !allowed.has(s.documentId),
            )))
      )
        return [];
      return [
        {
          question: turn.question,
          askedAt: turn.createdAt,
          answer: answer.text,
          answeredAt: selected.createdAt,
        },
      ];
    });
}
