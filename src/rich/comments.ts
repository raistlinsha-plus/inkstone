import type { Ctx } from "@milkdown/kit/ctx";
import { htmlSchema } from "@milkdown/kit/preset/commonmark";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $node, $prose, $remark } from "@milkdown/kit/utils";
import { isHtmlComment } from "../content/htmlComments";

// Milkdown wraps standalone HTML in a paragraph. Keep a standalone comment as
// a non-selectable block so the cursor cannot enter an invisible paragraph.
const blockName = "inkstone_comment";
export const commentBlocks = $remark(
  "inkstone-comment-blocks",
  () => () => (tree) => {
    type Part = { type: string; value?: unknown; children?: Part[] };
    function visit(parent: Part) {
      for (const part of parent.children ?? []) {
        if (parent.type === "root" || parent.type === "blockquote") {
          const html =
            part.type === "paragraph" && part.children?.length === 1
              ? part.children[0]
              : part;
          if (html.type === "html" && isHtmlComment(html.value)) {
            part.type = blockName;
            part.value = html.value;
            delete part.children;
            continue;
          }
        }
        visit(part);
      }
    }
    visit(tree);
  },
);

export const commentBlockSchema = $node(blockName, () => ({
  group: "block",
  atom: true,
  selectable: false,
  attrs: { value: { validate: "string" } },
  toDOM: (node) => [
    "div",
    { hidden: "", "data-inkstone-comment": node.attrs.value },
  ],
  parseDOM: [
    {
      tag: "div[data-inkstone-comment]",
      getAttrs: (dom) => {
        const value = dom.getAttribute("data-inkstone-comment");
        return isHtmlComment(value) ? { value } : false;
      },
    },
  ],
  parseMarkdown: {
    match: (part) => part.type === blockName,
    runner: (state, part, type) => {
      state.addNode(type, { value: part.value });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === blockName,
    runner: (state, node) => {
      state.addNode("html", undefined, node.attrs.value);
    },
  },
}));

export function configureInlineComments(ctx: Ctx) {
  ctx.update(htmlSchema.key, (previous) => (context) => {
    const base = previous(context);
    return {
      ...base,
      toDOM: (node) =>
        isHtmlComment(node.attrs.value)
          ? [
              "span",
              {
                hidden: "",
                "data-type": "html",
                "data-value": node.attrs.value,
              },
            ]
          : base.toDOM!(node),
    };
  });
}

// When delete meets an invisible comment, step across it. ProseMirror’s
// default joinBackward/joinForward would otherwise delete a standalone atom.
function skipComment(view: EditorView, dir: -1 | 1) {
  const { selection, doc } = view.state;
  if (
    !(selection instanceof TextSelection) ||
    !selection.$cursor ||
    view.composing
  )
    return false;
  const cursor = selection.$cursor;
  const atBlockEdge =
    cursor.parentOffset === (dir < 0 ? 0 : cursor.parent.content.size);
  const boundary = atBlockEdge
    ? doc.resolve(dir < 0 ? cursor.before() : cursor.after())
    : cursor;
  const neighbor = dir < 0 ? boundary.nodeBefore : boundary.nodeAfter;
  if (
    !neighbor ||
    !(
      neighbor.type.name === blockName ||
      (neighbor.type.name === "html" && isHtmlComment(neighbor.attrs.value))
    )
  )
    return false;
  const across = doc.resolve(boundary.pos + dir * neighbor.nodeSize);
  const target = TextSelection.findFrom(across, dir, true);
  if (target)
    view.dispatch(
      view.state.tr.setSelection(target).setMeta("addToHistory", false),
    );
  return true;
}

export const commentDeletion = $prose(
  () =>
    new Plugin({
      props: {
        handleDOMEvents: {
          keydown(view, event) {
            if (
              event.isComposing ||
              (event.key !== "Backspace" && event.key !== "Delete")
            )
              return false;
            if (!skipComment(view, event.key === "Backspace" ? -1 : 1))
              return false;
            event.preventDefault();
            return true;
          },
          beforeinput(view, event) {
            if (
              event.isComposing ||
              !["deleteContentBackward", "deleteContentForward"].includes(
                event.inputType,
              )
            )
              return false;
            if (
              !skipComment(
                view,
                event.inputType === "deleteContentBackward" ? -1 : 1,
              )
            )
              return false;
            event.preventDefault();
            return true;
          },
        },
      },
    }),
);
