export type Page = {
  from: number;
  to: number;
  line: number;
  label: string;
  literal: boolean;
};
export type Title = {
  depth: number;
  line: number;
  label: string;
  offset: number;
};
const pageSize = 24000;
export function segmented(source: string) {
  if (source.length > 300000) return true;
  // A short string can still contain thousands of empty paragraphs.
  if (source.length <= 4500) return false;
  let n = 0,
    from = 0;
  for (let i = source.indexOf("\n"); i !== -1; i = source.indexOf("\n", from)) {
    if (++n > 4500 || i - from > 48000) return true;
    from = i + 1;
  }
  return source.length - from > 48000;
}

// Preserve every byte at a seam, including CRLF and surrogate pairs. Oversized
// fences and physical lines stay literal instead of reinterpreting their body.
export function pagesOf(text: string) {
  const pages: Page[] = [];
  const titles: Title[] = [];
  let line = 1,
    pos = 0,
    start = 0,
    startLine = 1,
    label = "",
    fence = "",
    literal = false;
  function cut(at: number) {
    if (at > start)
      pages.push({
        from: start,
        to: at,
        line: startLine,
        label,
        literal: literal || !!fence,
      });
    start = at;
    startLine = line;
    literal = !!fence;
  }
  while (pos < text.length) {
    const next = text.indexOf("\n", pos);
    const end = next === -1 ? text.length : next + 1;
    const row = text.slice(pos, Math.min(end, pos + 512));
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(row)?.[1];
    const title = !fence && /^ {0,3}(#{1,6})[ \t]+(.+)/.exec(row);
    if (
      (title && pos - start > 2200) ||
      end - start > pageSize ||
      line - startLine >= 500
    )
      cut(pos);
    if (title) {
      label = title[2].trim().slice(0, 110);
      titles.push({ label, depth: title[1].length, line, offset: pos });
    }
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence) && /^ {0,3}(`+|~+)\s*$/.test(row))
        fence = "";
    }
    while (end - start > pageSize) {
      let at = start + pageSize;
      if (
        /[\uDC00-\uDFFF]/.test(text[at]) ||
        (text[at] === "\n" && text[at - 1] === "\r")
      )
        at--;
      literal = true;
      cut(at);
      literal = true;
    }
    pos = end;
    line++;
  }
  cut(text.length);
  return { pages, titles };
}

export function moveSection(
  text: string,
  titles: Title[],
  from: number,
  to: number,
) {
  if (
    !titles[from] ||
    !titles[to] ||
    from === to ||
    titles[from].depth !== titles[to].depth
  )
    return;
  const lo = Math.min(from, to),
    hi = Math.max(from, to),
    depth = titles[from].depth;
  if (titles.slice(lo + 1, hi).some((h) => h.depth < depth)) return;
  const end = (index: number) =>
    titles.findIndex((h, i) => i > index && h.depth <= depth);
  const last = end(from),
    start = titles[from].offset,
    stop = titles[last]?.offset ?? text.length;
  const target =
    to < from ? titles[to].offset : (titles[end(to)]?.offset ?? text.length);
  const part = text.slice(start, stop);
  const join = (a: string, b: string) =>
    !a || !b || a.endsWith("\n")
      ? a + b
      : a + (text.includes("\r\n") ? "\r\n" : "\n") + b;
  const next =
    target < start
      ? text.slice(0, target) +
        join(part, text.slice(target, start)) +
        text.slice(stop)
      : text.slice(0, start) +
        join(text.slice(stop, target), part) +
        text.slice(target);
  return { next, count: (last < 0 ? titles.length : last) - from };
}

export function findLiteral(text: string, needle: string) {
  const offsets: number[] = [];
  if (needle)
    for (let i = 0; i <= text.length - needle.length;) {
      i = text.indexOf(needle, i);
      if (i < 0) break;
      offsets.push(i);
      i += needle.length;
      if (offsets.length > 10000) break;
    }
  return offsets;
}
