import { parseMarkdown, textOf, type MarkdownNode } from "./blocks";
import {
  type CanvasNode,
  type MindChange,
  mindNodeLimit,
} from "./editableMind";
import { translate as t } from "../i18n";

type Section = {
  id: string;
  label: string;
  line: number;
  depth: number;
  from: number;
  to: number;
  nameFrom: number;
  nameTo: number;
  parent?: string;
};
type Outline = { tree: CanvasNode; sections: Section[]; safe: boolean };
const unsafe = () =>
  new Error(
    t(
      "这段结构不适合自动调整。请返回原文编辑。",
      "This structure needs a manual edit in the source.",
    ),
  );
const lastBreak = /(\r\n|\n)$/;
function checkNode(source: string, node: MarkdownNode): boolean {
  if (["html", "definition", "footnoteDefinition"].includes(node.type))
    return false;
  if (node.type === "code") {
    const raw = source.slice(
      node.position.start.offset,
      node.position.end.offset,
    );
    const fence = raw.match(/^(\x60{3,}|~{3,})/)?.[1];
    if (fence) {
      const close = raw.match(/\n {0,3}(\x60{3,}|~{3,})[ \t]*$/)?.[1];
      if (!close || !close.startsWith(fence)) return false;
    }
  }
  return (node.children ?? []).every(
    (n) => n.type !== "heading" && checkNode(source, n),
  );
}

// Only ATX headings at document level are writable. Keep raw ranges, including
// code blocks, tables, whitespace and every embedded newline, out of serializers.
export function documentOutline(source: string, title: string): Outline {
  const tree: CanvasNode = {
    id: "root",
    label: title,
    editable: false,
    movable: false,
    children: [],
  };
  const parents = [{ depth: 0, node: tree }];
  const sections: Section[] = [];
  const childDepths = new Map<string, number>();
  let safe = !/^\ufeff|^(?:---|\+\+\+)[ \t]*\r?\n|\r(?!\n)/.test(source);
  const nodes = parseMarkdown(source).children ?? [];
  for (const node of nodes) {
    if (!checkNode(source, node)) safe = false;
    if (node.type !== "heading") continue;
    const depth = node.depth ?? 1,
      at = node.position.start.offset;
    const from = source.lastIndexOf("\n", at - 1) + 1;
    const line = source.slice(from, node.position.end.offset);
    const match = /^( {0,3}#{1,6}[ \t]+)(\S(?:.*?\S)?)([ \t]+#+)?[ \t]*$/.exec(
      line,
    );
    const id = "h" + from;
    const label = textOf(node);
    if (
      !match ||
      node.children?.length !== 1 ||
      node.children[0].type !== "text" ||
      !label.trim()
    )
      safe = false;
    while (parents.at(-1)!.depth >= depth) parents.pop();
    const parent = parents.at(-1)!;
    if ((childDepths.get(parent.node.id) ?? depth) !== depth) safe = false;
    childDepths.set(parent.node.id, depth);
    const item: CanvasNode = { id, label, children: [] };
    parent.node.children.push(item);
    parents.push({ node: item, depth });
    if (sections.length) sections[sections.length - 1].to = from;
    const nameFrom = from + (match?.[1].length ?? 0);
    sections.push({
      id,
      label,
      line: node.position.start.line,
      depth,
      from,
      to: source.length,
      nameFrom,
      nameTo: nameFrom + (match?.[2].length ?? 0),
      parent: parent.node.id,
    });
  }
  if (!sections.length || sections.length > mindNodeLimit - 1) safe = false;
  function mark(n: CanvasNode) {
    for (const child of n.children) {
      child.editable = safe;
      child.movable = safe && n.children.length > 1;
      mark(child);
    }
  }
  mark(tree);
  return {
    tree: tree.children.length === 1 ? tree.children[0] : tree,
    sections,
    safe,
  };
}
export type OutlineChange = {
  source: string;
  base: string;
  selection: string;
  before: string;
  after: string;
  moving: boolean;
  caption: string;
};
export function previewSection(
  source: string,
  title: string,
  edit: MindChange,
): OutlineChange {
  const { safe, sections } = documentOutline(source, title);
  const current = sections.find((n) => n.id === edit.id);
  if (!safe || !current) throw unsafe();
  const order = [...sections];
  let ranges: string[] | undefined;
  let next = "",
    caption = "",
    label = current.label;
  let before = "",
    after = "";
  if (edit.type === "rename") {
    label = edit.label.trim();
    if (
      !label ||
      label.length > 512 ||
      /[\r\n\0]/.test(label) ||
      label === current.label
    )
      throw Error(
        t(
          "请输入不同的单行标题（最多 512 字）。",
          "Use a different single-line heading up to 512 characters.",
        ),
      );
    const name = label.replace(/[\\\x60*_\[\]<>#|&~.:@!=+\-$]/g, "\\$&");
    next =
      source.slice(0, current.nameFrom) + name + source.slice(current.nameTo);
    caption = t("修改章节标题", "Rename heading");
    before = current.label;
    after = label;
  } else if (edit.type === "move") {
    const target = sections.find((n) => n.id === edit.target);
    if (
      !target ||
      target === current ||
      current.depth !== target.depth ||
      target.parent !== current.parent ||
      edit.placement === "child"
    )
      throw unsafe();
    const end = (n: Section) => {
      const index = sections.indexOf(n);
      let i = index + 1;
      while (i < sections.length && sections[i].depth > n.depth) i++;
      return i;
    };
    const start = sections.indexOf(current),
      stop = end(current);
    let destination =
      edit.placement === "before" ? sections.indexOf(target) : end(target);
    const moved = order.splice(start, stop - start);
    if (destination > start) destination -= moved.length;
    if (destination === start) throw unsafe();
    order.splice(destination, 0, ...moved);
    const part = (s: Section) => source.slice(s.from, s.to);
    // If EOF has no newline, transfer one separator from the new last section.
    // No bytes are inserted, removed or normalised at a move boundary.
    const last = order.at(-1)!;
    const eol = lastBreak.exec(part(last))?.[0];
    const transfer = !source.endsWith("\n") && last !== sections.at(-1);
    if (transfer && !eol) throw unsafe();
    ranges = order.map((s) => {
      const text = part(s);
      if (transfer && s === last) return text.slice(0, -eol!.length);
      if (transfer && s === sections.at(-1)) return text + eol;
      return text;
    });
    next = source.slice(0, sections[0].from) + ranges.join("");
    if (next.length !== source.length || next === source) throw unsafe();
    const names = (list: Section[]) =>
      list
        .filter((s) => s.parent === current.parent)
        .map((s) => (s === current ? "• " : "  ") + s.label)
        .join("\n");
    before = names(sections);
    after = names(order);
    caption = t("移动整节", "Move section") + " · " + current.label;
  } else throw unsafe();
  const parsed = documentOutline(next, title);
  if (!parsed.safe || parsed.sections.length !== order.length) throw unsafe();
  for (let i = 0; i < order.length; i++) {
    const previous = order[i],
      updated = parsed.sections[i];
    if (
      previous.depth !== updated.depth ||
      updated.label !== (previous === current ? label : previous.label)
    )
      throw unsafe();
    if (ranges && ranges[i] !== next.slice(updated.from, updated.to))
      throw unsafe();
  }
  return {
    base: source,
    source: next,
    selection: parsed.sections[order.indexOf(current)].id,
    before,
    after,
    caption,
    moving: edit.type === "move",
  };
}
