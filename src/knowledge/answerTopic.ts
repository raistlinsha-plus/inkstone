import { documentCitation } from "../assistant/sourceDisplay";
import type { LibraryView } from "../library";
import { imageName } from "../library/mediaTypes";
import type { SearchResult } from "../types";

export interface TopicHint {
  documentId: string;
  hash: string;
  startLine: number;
  endLine: number;
}

// Forward coordinates, never the assistant's prose, a web result, or a file attachment.
export function answerTopicHints(
  project: string,
  view: LibraryView,
  choices: SearchResult[],
): TopicHint[] {
  if (!view.projects.some((p) => p.id === project && !p.archived)) return [];
  const docs = view.documents.filter(
    (doc) =>
      doc.projectId === project &&
      doc.status === "ready" &&
      !imageName(doc.path),
  );
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const byPath = new Map(docs.map((doc) => [doc.path, doc]));
  const selected = new Map<string, TopicHint>();
  for (const item of choices) {
    const external = item.external;
    const doc = external
      ? external.kind === "document" &&
        external.projectId === project &&
        external.documentId
        ? byId.get(external.documentId)
        : undefined
      : item.documentId
        ? byId.get(item.documentId)
        : byPath.get(item.path);
    if (!doc || selected.has(doc.id)) continue;
    const hit = external ? documentCitation(external, doc.path) : item;
    if (
      !hit ||
      hit.path !== doc.path ||
      !/^[a-f0-9]{64}$/.test(hit.hash) ||
      !Number.isSafeInteger(hit.startLine) ||
      !Number.isSafeInteger(hit.endLine) ||
      hit.startLine < 1 ||
      hit.endLine < hit.startLine
    )
      continue;
    selected.set(doc.id, {
      documentId: doc.id,
      hash: hit.hash,
      startLine: hit.startLine,
      endLine: hit.endLine,
    });
  }
  return [...selected.values()];
}
