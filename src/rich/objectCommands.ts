import {applyBatch, captureTable} from "./tableEditing";
import type { Ctx } from "@milkdown/kit/ctx";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import {
  addRowAfterCommand,
  addColAfterCommand,
} from "@milkdown/kit/preset/gfm";
import { imageBlockSchema } from "@milkdown/kit/component/image-block";
import type { EditorState } from "@milkdown/kit/prose/state";
import { NodeSelection } from "@milkdown/kit/prose/state";
import {
  isInTable,
  selectedRect,
} from "@milkdown/kit/prose/tables";
import { translate as t } from "../i18n";

// Crepe normally stores a resize ratio instead of Markdown alt text. Keep the
// author's original alt through edits, including old numeric width spellings.
export function keepImageDescription(ctx: Ctx) {
  ctx.update(imageBlockSchema.key, (previous) => (context) => {
    const base = previous(context);
    return {
      ...base,
      attrs: {
        ...base.attrs,
        alt: { default: "", validate: "string" },
        originalRatio: { default: 1 },
      },
      parseMarkdown: {
        ...base.parseMarkdown,
        runner(state, node, type) {
          const alt = String(node.alt ?? "");
          const ratio =
            /^(?:0?\.\d+|1(?:\.0+)?)$/.test(alt) && Number(alt) > 0
              ? Number(alt)
              : 1;
          state.addNode(type, {
            src: node.url,
            alt,
            caption: node.title ?? "",
            ratio,
            originalRatio: ratio,
          });
        },
      },
      toMarkdown: {
        ...base.toMarkdown,
        runner(state, node) {
          const { src, caption, alt, ratio, originalRatio } = node.attrs;
          const widthChanged =
            ratio !== originalRatio && (!alt || Number(alt) === originalRatio);
          state.openNode("paragraph");
          state.addNode("image", undefined, undefined, {
            title: caption || null,
            url: src,
            alt: widthChanged ? Number(ratio).toFixed(2) : alt,
          });
          state.closeNode();
        },
      },
    };
  });
}

export type Picture = {
  src: string;
  alt: string;
  caption: string;
  pos: number;
};
export type EditorObject =
  | { kind: "image"; picture: Picture }
  | { kind: "table"; header: boolean; singleColumn: boolean; align: string };
export function currentObject(state: EditorState): EditorObject | undefined {
  const sel = state.selection;
  if (
    sel instanceof NodeSelection &&
    ["image-block", "image"].includes(sel.node.type.name)
  ) {
    const { src, alt, caption, title } = sel.node.attrs;
    return {
      kind: "image",
      picture: {
        pos: sel.from,
        src,
        alt: alt ?? "",
        caption: caption ?? title ?? "",
      },
    };
  }
  if (!isInTable(state)) return;
  const rect = selectedRect(state);
  return {
    kind: "table",
    header: rect.top === 0 || rect.bottom-rect.top>=rect.map.height-1,
    singleColumn: rect.right - rect.left === rect.map.width,
    align: rect.table.firstChild?.child(rect.left).attrs.alignment ?? "left",
  };
}

export function editPicture(ctx: Ctx, before: Picture, next: Picture) {
  const view = ctx.get(editorViewCtx);
  const node = view.state.doc.nodeAt(before.pos);
  if (
    !node ||
    !["image-block", "image"].includes(node.type.name) ||
    node.attrs.src !== before.src ||
    (node.attrs.alt ?? "") !== before.alt ||
    (node.attrs.caption ?? node.attrs.title ?? "") !== before.caption
  )
    throw Error(
      t("图片已变化，请重新选择。", "The image has changed. Select it again."),
    );
  const tr = view.state.tr.setNodeMarkup(before.pos, undefined, {
    ...node.attrs,
    src: next.src,
    alt: next.alt,
    [node.type.name === "image-block" ? "caption" : "title"]: next.caption,
  });
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, before.pos)));
  view.focus();
}

export type TableAction =
  | "add-row"
  | "add-col"
  | "delete-row"
  | "batch-row"
  | "batch-col"
  | "delete-col"
  | "left"
  | "center"
  | "right";
export function editTable(ctx: Ctx, action: TableAction) {
  const view = ctx.get(editorViewCtx),
    state = view.state;
  if (!isInTable(state) || view.composing) return;
  const rect = selectedRect(state);
  switch (action) {
    case "batch-row":
    case "batch-col": return;
    case "add-row":
      ctx.get(commandsCtx).call(addRowAfterCommand.key);
      break;
    case "add-col":
      ctx.get(commandsCtx).call(addColAfterCommand.key);
      break;
    case "delete-row":
      if (rect.top > 0) applyBatch(captureTable(view, "row"),new Set(Array.from({length:rect.bottom-rect.top},(_,i)=>i+rect.top)),false);
      break;
    case "delete-col":
      if (rect.right - rect.left < rect.map.width)
        applyBatch(captureTable(view, "column"),new Set(Array.from({length:rect.right-rect.left},(_,i)=>i+rect.left)),false);
      break;
    default: {
      // GFM alignment belongs to the column. Milkdown mirrors the header down.
      const tr = state.tr;
      for (let index = rect.left; index < rect.right; index++)
        tr.setNodeAttribute(
          rect.tableStart + rect.map.map[index],
          "alignment",
          action,
        );
      view.dispatch(tr);
    }
  }
  view.focus();
}
