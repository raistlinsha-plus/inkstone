import type { MarkdownNode } from "./blocks";

// Keep the JSON in the v1 checkbox strict. Older clients can still edit the
// title and dates. A top-level annotation follows the task by ID across moves.
export const progressPrefix = "<!--inkstone-progress:v1 ";
export const progressMarker = (id: string) => progressPrefix + id + "-->";

export function progressRecords(tree: MarkdownNode) {
  const records = new Map<string, MarkdownNode[]>();
  for (const node of tree.children ?? []) {
    if (
      node.type !== "html" ||
      !node.value?.startsWith(progressPrefix) ||
      node.position.start.line !== node.position.end.line
    )
      continue;
    const match =
      /^<!--inkstone-progress:v1 ([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})-->$/i.exec(
        node.value.trimEnd(),
      );
    if (!match) continue;
    const id = match[1].toLowerCase();
    const existing = records.get(id);
    if (existing) existing.push(node);
    else records.set(id, [node]);
  }
  return records;
}

// Edit only the annotation lines, never comments inside examples or quotes.
// Multiple identical markers are equivalent and removed together on reset.
export function updateProgress(
  content: string,
  id: string,
  started: boolean,
  root: MarkdownNode,
) {
  const records = progressRecords(root).get(id.toLowerCase());
  if (started) {
    if (records) return content;
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    return content + eol + progressMarker(id);
  }
  if (!records) return content;
  for (const node of records.reverse()) {
    const { start, end } = node.position;
    // Preserve the exact line ending first seen when attaching the marker.
    const from = content.lastIndexOf("\n", start.offset - 1) + 1;
    if (!from) content = content.slice(end.offset).replace(/^[ \t]*\r?\n/, "");
    else {
      const before = from - (content[from - 2] === "\r" ? 2 : 1);
      content =
        content.slice(0, before) +
        content.slice(end.offset).replace(/^[ \t]*/, "");
    }
  }
  return content;
}
