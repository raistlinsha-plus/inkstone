import {
  answerSourceUrl,
  parseAnswerSourceUrl,
  type AnswerSourceLink,
} from "./answerSourceLink";
import { normalized, readingSource } from "./readingNotes";
import { parseMarkdown, textOf } from "./blocks";
import { translate as t } from "../i18n";

export type CopyMode = "follow" | "snapshot" | "text";
export type CardPart = {
  start: number;
  excerpt: string;
  raw?: string;
  line: number;
  heading: boolean;
};
export type Reference = {
  start: number;
  end: number;
  excerpt: string;
  mode: Exclude<CopyMode, "text">;
  source: AnswerSourceLink;
  url: string;
  label: string;
};
export const isCard = (name: string) => /\.card(?: 副本\d+)?\.md$/i.test(name);
export function modeName(mode: CopyMode) {
  if (mode === "follow") return t("跟随原文", "Follow source");
  if (mode === "snapshot") return t("保留快照", "Keep snapshot");
  return t("复制为正文", "Copy as text");
}
// Use a literal quote even for pasted task markers, HTML, tool links or embeds.
// Newlines and list prefixes must never become commands in the destination.
function literal(value: string) {
  return value
    .replace(/[\\\x60*_{}\[\]<>#!|~$&]/g, "\\$&")
    .replace(/^(\s*)([-+]) /gm, "$1\\$2 ")
    .replace(/^(\s*\d+)([.)]) /gm, "$1\\$2 ");
}
// Captured quotes have already been escaped once by readingBlock. Show the
// literal text, but compute the source anchor over the exact saved spelling.
const quoteText = (value: string) =>
  value.replace(/\\([\\\x60*_{}\[\]<>#!|~$&+.)-])/g, "$1");
export function cardParts(content: string): CardPart[] {
  const body = normalized(content);
  if (body.length > 300000)
    throw Error(
      t(
        "长文请先选段存为卡片。",
        "Save a passage from the long document as a card first.",
      ),
    );
  const parts: CardPart[] = [];
  for (const node of parseMarkdown(body).children ?? []) {
    if (!["heading", "paragraph", "blockquote", "list"].includes(node.type))
      continue;
    const from = node.position.start.offset;
    let raw = body.slice(from, node.position.end.offset);
    if (node.type === "blockquote") {
      // A reading card's quoted passage can itself be referenced without its private URL.
      if (raw.includes("\n")) {
        let pos = from,
          line = node.position.start.line;
        for (const entry of raw.split("\n")) {
          const excerpt = entry.replace(/^> ?/, "").trim();
          if (
            excerpt &&
            excerpt.length <= 16000 &&
            !/inkstone-source:|!\[|<!--/i.test(excerpt)
          )
            parts.push({
              start: pos + entry.indexOf(excerpt),
              raw: excerpt,
              excerpt: quoteText(excerpt),
              line,
              heading: false,
            });
          pos += entry.length + 1;
          line++;
        }
        continue;
      }
      raw = raw.replace(/^> ?/, "");
    }
    if (node.type === "heading") raw = raw.replace(/^#{1,6}\s+/, "");
    const excerpt = raw.trim();
    if (
      !excerpt ||
      excerpt.length > 16000 ||
      /inkstone-source:|!\[|<!--|(?:^|\n)\s{4}/i.test(excerpt)
    )
      continue;
    const start =
      from + body.slice(from, node.position.end.offset).indexOf(excerpt);
    parts.push({
      start,
      raw: excerpt,
      excerpt: node.type === "blockquote" ? quoteText(excerpt) : excerpt,
      line: node.position.start.line,
      heading: node.type === "heading",
    });
  }
  return parts;
}

export async function cardBlock(
  title: string,
  id: string,
  hash: string,
  body: string,
  part: CardPart,
  mode: CopyMode,
) {
  const quote = literal(part.excerpt);
  if (mode === "text") return quote;
  const source = await readingSource(
    id,
    hash,
    normalized(body),
    part.start,
    part.raw ?? part.excerpt,
  );
  const url = answerSourceUrl(source);
  const label = literal(title.replace(/[\r\n]+/g, " "));
  return (
    quote
      .split("\n")
      .map((l) => "> " + l)
      .join("\n") +
    "\n\n" +
    label +
    " · [" +
    modeName(mode) +
    "](" +
    url +
    ")"
  );
}
// Preserve the v2 source protocol so export/redaction and older versions work.
// Only accept paired, top-level Markdown blocks. Never resolve code or links
// embedded in another quote. Positions refer to the unmodified (possibly CRLF) draft.
export function references(markdown: string): Reference[] {
  try {
    return parseReferences(markdown);
  } catch {
    return [];
  }
}

function parseReferences(markdown: string): Reference[] {
  if (markdown.length > 300000 || !markdown.includes("inkstone-source:v2/"))
    return [];
  const blocks = parseMarkdown(markdown).children ?? [];
  const result: Reference[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const quote = blocks[i - 1],
      label = blocks[i],
      link = label.children?.at(-1);
    if (
      quote.type !== "blockquote" ||
      label.type !== "paragraph" ||
      link?.type !== "link" ||
      !link.url
    )
      continue;
    const source = parseAnswerSourceUrl(link.url);
    if (!source?.reading) continue;
    const text = textOf(link);
    const mode = ["跟随原文", "Follow source"].includes(text)
      ? "follow"
      : ["保留快照", "Keep snapshot"].includes(text)
        ? "snapshot"
        : undefined;
    if (
      !mode ||
      !textOf(label).slice(0, -text.length).endsWith(" · ") ||
      label.position.start.line !== label.position.end.line ||
      quote.position.end.line + 2 !== label.position.start.line
    )
      continue;
    const start = quote.position.start.offset,
      end = label.position.end.offset;
    const excerpt = normalized(markdown.slice(start, quote.position.end.offset))
      .replace(/^> ?/gm, "")
      .replace(/\\([\\\x60*_{}\[\]<>#!|~$&+.)-])/g, "$1");
    result.push({
      start,
      end,
      mode,
      source,
      excerpt,
      url: link.url,
      label: textOf(label)
        .slice(0, -text.length)
        .replace(/\s*·\s*$/, ""),
    });
  }
  return result;
}

// Recover a changed paragraph only with BOTH unchanged surroundings.
// A matching line number or title alone would allow silently linking a replacement.
export async function resolvePart(
  item: Reference,
  body: string,
  hash: string,
  parts: CardPart[],
) {
  const anchor = item.source.reading!;
  const exact = parts.filter((p) => p.excerpt === item.excerpt);
  if (exact.length > 1) return;
  const possible = exact.length
    ? exact
    : parts.filter(
        (p) => p.start === anchor.offset || p.line === item.source.startLine,
      );
  if (possible.length > 8) return;
  const matches: CardPart[] = [];
  for (const part of possible) {
    const now = await readingSource(
      item.source.documentId,
      hash,
      normalized(body),
      part.start,
      part.raw ?? part.excerpt,
    );
    if (
      now.reading.before === anchor.before &&
      now.reading.after === anchor.after &&
      (item.excerpt !== part.excerpt || now.reading.quote === anchor.quote)
    )
      matches.push(part);
  }
  if (matches.length === 1) return matches[0];
}
