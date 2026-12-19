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

// When the serializer has canonicalized unrelated surrounding syntax, transplant
// only the changed blocks. Skip uncertain alignments rather than guessing.
export function preserveSurroundings(
  original: string,
  baseline: string,
  next: string,
) {
  if (next === baseline) return original;
  if (original === baseline || !original) return next;
  const blocks = (s: string) =>
    (parseMarkdown(s).children ?? []).filter((n) => n.type !== "definition");
  const old = blocks(original),
    normalized = blocks(baseline),
    updated = blocks(next);
  if (
    !old.length ||
    old.length !== normalized.length ||
    updated.length !== normalized.length
  )
    return next;
  const edits: { from: number; to: number; value: string }[] = [];
  for (let i = 0; i < old.length; i++) {
    const a = old[i],
      b = normalized[i],
      c = updated[i];
    const value = next.slice(c.position.start.offset, c.position.end.offset);
    if (
      value === baseline.slice(b.position.start.offset, b.position.end.offset)
    )
      continue;
    const from = a.position.start.offset,
      to = a.position.end.offset;
    const ending = original.slice(from).match(/\r\n|\n|\r/)?.[0] ?? "\n";
    edits.push({ from, to, value: value.replace(/\r\n|\n|\r/g, ending) });
  }
  if (!edits.length) return next;
  // Do not swallow added/removed hard breaks or changed definitions.
  const gaps = (s: string, nodes: typeof old) =>
    nodes
      .map((n, i) =>
        s.slice(
          i ? nodes[i - 1].position.end.offset : 0,
          n.position.start.offset,
        ),
      )
      .concat(s.slice(nodes[nodes.length - 1].position.end.offset));
  const prior = gaps(baseline, normalized);
  if (gaps(next, updated).some((s, i) => prior[i] !== s)) return next;
  let out = original;
  for (const edit of edits.reverse())
    out = out.slice(0, edit.from) + edit.value + out.slice(edit.to);
  return out;
}
