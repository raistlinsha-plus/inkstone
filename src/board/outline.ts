import type { Card } from "./board";
import { noteLink, plainLabel } from "../content/noteSnapshot";
import { headingOutline, parseMarkdown } from "../content/blocks";
import { translate as t } from "../i18n";

export function outlineRows(cards: Card[]) {
  return cards
    .filter((card) => card.text.trim() || card.ref)
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((card) => ({
      id: card.id,
      label: card.text.trim() || card.ref?.name || "",
      group: card.kind === "frame",
    }));
}
export function outlineMarkdown(
  cards: ReturnType<typeof outlineRows>,
  boardPath: string,
  targetPath: string,
  depth: number,
) {
  return cards
    .map((card, index) => {
      const source = noteLink(
        targetPath,
        boardPath,
        t("白板原卡", "Board card"),
      ).replace(/\)$/, "#inkstone-card-" + card.id + ")");
      const prefix =
        card.group && depth < 6 ? "#".repeat(depth + 1) + " " : "- ";
      return (
        prefix +
        card.label
          .split(/\r?\n/)
          .map((s) => plainLabel(s))
          .join("  \n  ") +
        " · " +
        source
      );
    })
    .join("\n\n");
}
export function appendOutline(
  source: string,
  section: number,
  content: string,
) {
  const outline = headingOutline(source);
  const header = outline.find((h) => h.line === section);
  if (section && !header)
    throw Error(t("章节已变化，请重新选择。", "Select this section again."));
  const end =
    header && outline.find((h) => h.line > section && h.depth <= header.depth);
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const at = end
    ? source
        .split("\n")
        .slice(0, end.line - 1)
        .join("\n").length + 1
    : source.length;
  const added = eol + eol + content.replace(/\r?\n/g, eol) + eol + eol;
  const after = source.slice(0, at) + added + source.slice(at);
  // Reject insertion inside an open fence, HTML block or comment. Verify actual
  // link nodes, not a substring that might just be literal source.
  let found = 0;
  const walk = (node: ReturnType<typeof parseMarkdown>) => {
    if (
      node.type === "link" &&
      node.position &&
      node.position.start.offset >= at &&
      node.position.end.offset <= at + added.length &&
      node.url?.includes("#inkstone-card-")
    )
      found++;
    node.children?.forEach(walk);
  };
  walk(parseMarkdown(after));
  if (
    !found ||
    found !== (content.match(/#inkstone-card-[\w-]+\)/g) || []).length
  )
    throw Error(
      t(
        "此处无法安全插入，请换一个章节。",
        "Select another section to avoid inserting into an unfinished block.",
      ),
    );
  return after;
}
export function boardCardId(hash: string) {
  return /^#inkstone-card-([\w-]{1,80})$/.exec(hash)?.[1];
}
