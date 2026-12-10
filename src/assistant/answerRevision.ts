export interface TextRange {
  start: number;
  end: number;
}

// Track offsets into the original string, including CRLFs and identical paragraphs.
export function paragraphs(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  const separator = /(?:\r?\n)[ \t]*(?:\r?\n)(?:[ \t]*\r?\n)*/g;
  let start = 0;
  for (const match of text.matchAll(separator)) {
    if (match.index > start) ranges.push({ start, end: match.index });
    start = match.index + match[0].length;
  }
  if (start < text.length) ranges.push({ start, end: text.length });
  return ranges;
}

export function replaceRange(text: string, range: TextRange, revised: string) {
  return text.slice(0, range.start) + revised + text.slice(range.end);
}

export function measureText(value: string) {
  return {
    chars: Array.from(value.trim()).length,
    sentences: Array.from(
      new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(value),
    ).filter(({ segment }) => segment.trim()).length,
  };
}
