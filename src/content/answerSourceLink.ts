export interface ReadingAnchor {
  offset: number;
  length: number;
  quote: string;
  before: string;
  after: string;
}

export interface AnswerSourceLink {
  bookMark?: string;
  reading?: ReadingAnchor;
  documentId: string;
  hash: string;
  startLine: number;
  endLine: number;
}

const prefix = "inkstone-source:v1/";
const documentIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hashPattern = /^[0-9a-f]{64}$/;
const maxLine = 10_000_000;

export function answerSourceUrl(source: AnswerSourceLink): string | undefined {
  const { documentId, hash, startLine, endLine } = source;
  if (source.bookMark) {
    if (!hashPattern.test(hash) || !documentIdPattern.test(source.bookMark)) return;
    return "inkstone-source:epub/" + hash + "/" + source.bookMark;
  }
  if (
    documentId.length !== 36 ||
    !documentIdPattern.test(documentId) ||
    hash.length !== 64 ||
    !hashPattern.test(hash) ||
    !Number.isInteger(startLine) ||
    !Number.isInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine ||
    endLine > maxLine
  )
    return;
  if (source.reading) {
    const { offset, length, quote, before, after } = source.reading;
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 ||
        length < 1 || length > 16000 || offset + length > 32 * 1024 * 1024 ||
        ![quote, before, after].every(value => hashPattern.test(value))) return;
    return `inkstone-source:v2/${documentId}/${hash}/${startLine}-${endLine}/${offset}-${length}/${quote}/${before}/${after}`;
  }
  return `${prefix}${documentId}/${hash}/${startLine}-${endLine}`;
}

export function usesAnswerSourceProtocol(url: string): boolean {
  return /^inkstone-source:/i.test(url);
}

export function parseAnswerSourceUrl(
  url: string,
): AnswerSourceLink | undefined {
  if (url.length > 400) return;
  if (url.startsWith("inkstone-source:epub/")) {
    const [,hash,bookMark] = url.split("/");
    if (!hashPattern.test(hash || "") || !documentIdPattern.test(bookMark || "")) return;
    const record = {documentId:"", hash, bookMark, startLine:1, endLine:1};
    return answerSourceUrl(record) === url ? record : undefined;
  }
  if (url.startsWith("inkstone-source:v2/")) {
    const [, documentId, hash, range, span, quote, before, after] = url.split("/");
    if (!documentId || !hash || !range || !span || !quote || !before || !after) return;
    const [startLine, endLine] = range.split("-").map(Number);
    const [offset, length] = span.split("-").map(Number);
    const source = { documentId, hash, startLine, endLine, reading: { offset, length, quote, before, after } };
    return answerSourceUrl(source) === url ? source : undefined;
  }
  if (!url.startsWith(prefix)) return;
  const [documentId, hash, range] = url.slice(prefix.length).split("/");
  const lines = range?.match(/^(\d{1,8})-(\d{1,8})$/);
  if (!documentId || !hash || !lines) return;
  const source = {
    documentId,
    hash,
    startLine: Number(lines[1]),
    endLine: Number(lines[2]),
  };
  if (answerSourceUrl(source) === url) return source;
}
