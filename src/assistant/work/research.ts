import type { SearchResult } from "../../types";
import { documentCitation, publicCitationUrl } from "../sourceDisplay";
import type { WorkAttachment, WorkEvidence } from "./api";

// Preserve the numbering shown in this particular answer, including gaps.
// The checkboxes are deliberately local. Sending only begins at Start.
export function chatSources(
  entries: (SearchResult | undefined)[],
  workspace?: {
    root: string;
    project: string;
    document: (id: string) => string | undefined;
  },
) {
  return entries.flatMap((entry, i) => {
    const text = entry?.text;
    if (!text?.trim() || !entry) return [];
    const x = entry.external;
    const path =
      x?.documentId && x.projectId === workspace?.project
        ? workspace?.document(x.documentId)
        : undefined;
    const doc = x ? (path ? documentCitation(x, path) : undefined) : entry;
    const managed =
      workspace &&
      doc?.path &&
      doc.documentId &&
      /^[a-f0-9]{64}$/.test(doc.hash) &&
      workspace.document(doc.documentId) === doc.path;
    const link = publicCitationUrl(x?.url);
    const label = [
      "[" + (i + 1) + "] " + (entry.title || entry.path || x?.label || "摘录"),
      link?.slice(0, 140),
      x?.capturedAt,
    ]
      .filter(Boolean)
      .join(" · ");
    const attachment: WorkAttachment = {
      label: Array.from(label).slice(0, 240).join(""),
      text,
      line: doc?.startLine || 1,
      ...(managed && doc && workspace
        ? {
            root: workspace.root,
            path: doc.path,
            version: doc.hash,
            documentId: doc.documentId || undefined,
          }
        : {}),
    };
    return [{ attachment, checked: false }];
  });
}

export function pageAt(before: string) {
  const last = Array.from(
    before.matchAll(
      /^## (?:第 (\d+) 页(?: · 识别文字)?|Page (\d+) · OCR)\s*$/gm,
    ),
  ).at(-1);
  return last ? Number(last[1] || last[2]) : undefined;
}

export function answerEntries(entries?: WorkEvidence[]) {
  const results: SearchResult[] = [];
  for (const x of entries || []) {
    if (x.id < 1 || x.id > 128) continue;
    results[x.id - 1] = {
      id: x.id,
      title: x.label,
      path: x.path || x.label,
      hash: x.version || "",
      heading: "",
      text: x.quotes.map((q) => q.text).join("\n"),
      startLine: x.quotes[0]?.line || 1,
      endLine: x.quotes.at(-1)?.line || 1,
      score: 1,
    };
  }
  return results;
}

type Picked = { attachment: WorkAttachment; checked: boolean };
export function mergePassages(initial: Picked[], extra: Picked[]) {
  const merged = initial.slice();
  for (const item of extra) {
    const a = item.attachment;
    const index = merged.findIndex(
      ({ attachment: b }) =>
        a.text === b.text &&
        (a.bookId
          ? a.bookId === b.bookId &&
            a.chapter === b.chapter &&
            a.paragraph === b.paragraph
          : !!a.root &&
            a.root === b.root &&
            a.path === b.path &&
            a.version === b.version &&
            a.line === b.line),
    );
    if (index < 0) merged.push(item);
    else if (item.checked) merged[index] = item;
  }
  return merged;
}
