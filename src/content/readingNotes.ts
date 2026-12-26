import {
  answerSourceUrl,
  parseAnswerSourceUrl,
  type AnswerSourceLink,
} from "./answerSourceLink";
import { headingOutline } from "./blocks";
import { isTaskNote } from "../library/mediaTypes";
import type { LibraryDocument } from "../library";
import { translate as t } from "../i18n";

export type Passage = {
  body: string;
  start: number;
  excerpt: string;
  chapter: string;
};
export const normalized = (s: string) => s.replace(/\r\n/g, "\n");

export function passageAt(
  content: string,
  selected: string,
  head?: number,
  anchor?: number,
): Passage | undefined {
  const body = normalized(content);
  const raw = normalized(selected);
  const excerpt = raw.trim();
  if (!excerpt || excerpt.length > 16000) return;
  const exact =
    head == null
      ? -1
      : anchor != null && Math.abs(anchor - head) === raw.length
        ? Math.min(anchor, head)
        : -1;
  const first = body.indexOf(raw);
  const index =
    exact >= 0 && body.startsWith(raw, exact)
      ? exact
      : first >= 0 && first === body.lastIndexOf(raw)
        ? first
        : -1;
  if (index < 0) return;
  const start = index + raw.length - raw.trimStart().length;
  // Large documents stay source-only. Avoid constructing their entire syntax tree here.
  const line = body.slice(0, start).split("\n").length;
  const chapter =
    body.length > 300000
      ? [
          ...body
            .slice(Math.max(0, start - 30000), start)
            .matchAll(/^#{1,6}\s+(.+)$/gm),
        ].at(-1)?.[1]
      : headingOutline(body)
          .filter((h) => h.line <= line)
          .at(-1)?.label;
  return { body, start, excerpt, chapter: chapter ?? "" };
}

async function digest(s: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(s),
  );
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

export async function readingSource(
  documentId: string,
  hash: string,
  body: string,
  offset: number,
  excerpt: string,
) {
  if (offset < 0 || !excerpt.trim() || !body.startsWith(excerpt, offset))
    throw Error(t("请重新选取原文。", "Select the passage again."));
  const end = offset + excerpt.length;
  const [quote, before, after] = await Promise.all([
    digest(excerpt),
    digest(body.slice(Math.max(0, offset - 48), offset)),
    digest(body.slice(end, end + 48)),
  ]);
  const startLine = body.slice(0, offset).split("\n").length;
  const source = {
    documentId,
    hash,
    startLine,
    endLine: startLine + excerpt.split("\n").length - 1,
    reading: { offset, length: excerpt.length, quote, before, after },
  };
  if (!answerSourceUrl(source))
    throw Error(t("原文版本信息不完整。", "Source version unavailable."));
  return source;
}

// A quote is plain text, including strings that resemble images, tasks or app commands.
const literal = (s: string) =>
  s
    .replace(/[\\\x60*_{}\[\]<>#!|~$]/g, "\\$&")
    .replace(/^(\s*)([-+]) /gm, "$1\\$2 ");
const single = (s: string) => literal(s.replace(/[\r\n]+/g, " ").trim());
export function readingBlock(
  p: Passage,
  source: AnswerSourceLink,
  title: string,
  thought: string,
  now = new Date(),
) {
  const url = answerSourceUrl(source);
  if (!url || !source.reading)
    throw Error(t("出处不完整。", "Incomplete source."));
  const date = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
  const quote = literal(p.excerpt)
    .split("\n")
    .map((s) => "> " + s)
    .join("\n");
  const attribution =
    t("摘自", "From") +
    "《" +
    single(title) +
    "》" +
    (p.chapter ? " ／ " + single(p.chapter) : "") +
    " · " +
    t("摘录于 ", "Captured ") +
    date;
  return [
    quote,
    attribution + " · [" + t("回到原文", "Back to source") + "](" + url + ")",
    thought.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function attachedReadings(text: string) {
  const body = normalized(text);
  const result: {
    source: AnswerSourceLink;
    excerpt: string;
    url: string;
    label: string;
  }[] = [];
  for (const match of body.matchAll(
    /\]\((inkstone-source:v2\/[a-f0-9/-]{1,380})\)/g,
  )) {
    const url = match[1];
    const source = parseAnswerSourceUrl(url);
    if (!source?.reading) continue;
    const start = body.lastIndexOf("\n", match.index) + 1;
    const label = body.slice(start, match.index).split(" · [")[0];
    const lines = body
      .slice(Math.max(0, start - 100000), start)
      .trimEnd()
      .split("\n");
    const quote: string[] = [];
    for (let i = lines.length - 1; i >= 0 && /^>($| )/.test(lines[i]); --i)
      quote.push(lines[i].replace(/^> ?/, ""));
    const excerpt = quote
      .reverse()
      .join("\n")
      .replace(/\\([\\\x60*_{}\[\]<>#!|~$+-])/g, "$1");
    result.push({ source, excerpt, url, label });
  }
  return result;
}

export function sourceDocument(
  docs: LibraryDocument[],
  current: LibraryDocument,
  id: string,
) {
  return docs.find(
    (d) =>
      d.id === id &&
      d.status === "ready" &&
      d.projectId === current.projectId &&
      d.id !== current.id &&
      isTaskNote(d.path),
  );
}

export function candidates(body: string, input: string) {
  const found: { offset: number; line: number; context: string }[] = [];
  if (!input.trim() || input.length > 16000) return found;
  let line = 1,
    counted = 0;
  for (
    let at = body.indexOf(input);
    at >= 0 && found.length < 50;
    at = body.indexOf(input, at + 1)
  ) {
    for (; counted < at; counted++) if (body.charCodeAt(counted) === 10) line++;
    found.push({
      offset: at,
      line,
      context: body
        .slice(Math.max(0, at - 36), at + Math.min(90, input.length + 36))
        .replace(/\s+/g, " "),
    });
  }
  return found;
}

export async function inspectAnchor(
  source: AnswerSourceLink,
  body: string,
  hash: string,
  excerpt: string,
) {
  const a = source.reading!;
  if (hash === source.hash) {
    const actual = body.slice(a.offset, a.offset + a.length);
    if (actual && (await digest(actual)) === a.quote) {
      const verified = await readingSource(
        source.documentId,
        hash,
        body,
        a.offset,
        actual,
      );
      if (answerSourceUrl(verified) === answerSourceUrl(source)) return "exact";
    }
    return "review";
  }
  if (!excerpt || (await digest(excerpt)) !== a.quote) return "review";
  const matches = candidates(body, excerpt);
  if (matches.length !== 1) return "review";
  const next = await readingSource(
    source.documentId,
    hash,
    body,
    matches[0].offset,
    excerpt,
  );
  return next.reading.before === a.before && next.reading.after === a.after
    ? "moved"
    : "review";
}
