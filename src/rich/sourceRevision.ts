import type { ChangeSet } from "@codemirror/state";
import { parseMarkdown } from "../content/blocks";

// CodeMirror positions use one code unit per end-of-line. Keep the disk source
// authoritative so editing one line never rewrites the surrounding line endings.
export function toView(source: string, offset: number) {
  return source.includes("\r\n")
    ? source.slice(0, offset).replaceAll("\r\n", "\n").length
    : offset;
}
export function toSource(source: string, offset: number) {
  if (!source.includes("\r\n")) return offset;
  let result = offset;
  for (
    let i = source.indexOf("\r\n");
    i >= 0 && i < result;
    i = source.indexOf("\r\n", i + 2)
  )
    result++;
  return result;
}
export function patchSource(source: string, changes: ChangeSet, eol: string) {
  let last = 0,
    value = "";
  changes.iterChanges((a, b, _c, _d, insert) => {
    const from =
      eol === "\n" && !source.includes("\r") ? a : toSource(source, a);
    const to = b === a ? from : toSource(source, b);
    value +=
      source.slice(last, from) + insert.sliceString(0, insert.length, eol);
    last = to;
  });
  return value + source.slice(last);
}

// Keep offsets only. The two source strings here belong to one mounted editor.
// The parsed document and private text are never shared with another pane.
function ranges(text: string) {
  return (parseMarkdown(text).children ?? [])
    .filter((n) => n.type !== "definition")
    .map((n) => ({
      from: n.position.start.offset,
      to: n.position.end.offset,
      plain:
        n.type === "paragraph" &&
        n.children?.length === 1 &&
        n.children[0].type === "text",
    }));
}
type Range = ReturnType<typeof ranges>[number];

// Restrict the shortcut to an entire, non-empty prose line. Punctuation that
// could introduce a Markdown construct, links, indentation, additional lines,
// definitions and table edits all go through the full parser.
const plainLine = /^[\p{L}\p{N}\p{M}，。；？！、《》“”‘’：（）…— ]+$/u;
function simpleEdit(
  original: string,
  baseline: string,
  next: string,
  old: Range[],
  normalized: Range[],
) {
  let first = 0;
  while (
    first < baseline.length &&
    first < next.length &&
    baseline[first] === next[first]
  )
    first++;
  const i = normalized.findIndex((block) => block.to >= first);
  const b = normalized[i];
  const a = old[i];
  if (!b?.plain || !a.plain || first < b.from) return;
  const stop = b.to + next.length - baseline.length;
  if (
    stop <= b.from ||
    stop < first ||
    baseline.slice(b.to) !== next.slice(stop)
  )
    return;
  const value = next.slice(b.from, stop);
  if (
    value.trim() !== value ||
    !plainLine.test(value) ||
    !plainLine.test(baseline.slice(b.from, b.to))
  )
    return;
  return original.slice(0, a.from) + value + original.slice(a.to);
}

// When the serializer has canonicalized unrelated surrounding syntax, transplant
// only changed blocks. Cache the immutable baseline ranges per editor instead of
// reparsing two large, unchanged documents after every compositionend.
export function sourceReconciler(original: string, baseline: string) {
  let old: Range[] | undefined;
  let normalized: Range[] | undefined;
  return (next: string) => {
    if (next === baseline) return original;
    if (original === baseline || !original) return next;
    old ??= ranges(original);
    normalized ??= ranges(baseline);
    if (!old.length || old.length !== normalized.length) return next;
    const simple = simpleEdit(original, baseline, next, old, normalized);
    if (simple !== undefined) return simple;
    const updated = ranges(next);
    if (updated.length !== normalized.length) return next;
    let lastSource = 0,
      lastBaseline = 0,
      lastNext = 0;
    const out: string[] = [];
    for (let i = 0; i < old.length; i++) {
      const a = old[i],
        b = normalized[i],
        c = updated[i];
      // Do not swallow hard breaks, blank lines or changed definitions.
      if (baseline.slice(lastBaseline, b.from) !== next.slice(lastNext, c.from))
        return next;
      lastBaseline = b.to;
      lastNext = c.to;
      const value = next.slice(c.from, c.to);
      if (value === baseline.slice(b.from, b.to)) continue;
      const ending = original.slice(a.from).match(/\r\n|\n|\r/)?.[0] ?? "\n";
      out.push(
        original.slice(lastSource, a.from),
        value.replace(/\r\n|\n|\r/g, ending),
      );
      lastSource = a.to;
    }
    if (!out.length || baseline.slice(lastBaseline) !== next.slice(lastNext))
      return next;
    return out.join("") + original.slice(lastSource);
  };
}

export function preserveSurroundings(
  original: string,
  baseline: string,
  next: string,
) {
  return sourceReconciler(original, baseline)(next);
}
