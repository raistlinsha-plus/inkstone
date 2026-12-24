import { $inputRule, $node, $remark, $view } from "@milkdown/kit/utils";
import { InputRule } from "@milkdown/kit/prose/inputrules";
import type { EditorView } from "@milkdown/kit/prose/view";
import { TextSelection } from "@milkdown/kit/prose/state";
import { parseMarkdown } from "../content/blocks";
import {
  formulaLimit,
  formulaParts,
  remarkFormulas,
} from "../content/formulas";
import { translate as t } from "../i18n";
import { paintFormula } from "../preview/FormulaBlock";

const nodeName = "ink_formula";
export const formulaParser = $remark("inkstone-formulas", () => remarkFormulas);

export function isFormula(raw: string) {
  if (!raw || raw.length > formulaLimit + 4) return false;
  const child = parseMarkdown(raw).children?.[0]?.children?.[0];
  return child?.type === "inkFormula" && child.value === raw;
}

export const formulaSchema = $node(nodeName, () => ({
  group: "inline",
  inline: true,
  atom: true,
  attrs: { raw: { validate: "string" } },
  leafText: (node) => node.attrs.raw,
  toDOM(node) {
    const raw = node.attrs.raw;
    return ["span", { "data-ink-formula": raw }, raw];
  },
  parseDOM: [
    {
      tag: "span[data-ink-formula]",
      getAttrs(dom) {
        const raw = dom.dataset.inkFormula ?? "";
        return isFormula(raw) ? { raw } : false;
      },
    },
  ],
  parseMarkdown: {
    match: (n) => n.type === "inkFormula",
    runner(state, n, type) {
      state.addNode(type, { raw: n.value });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === nodeName,
    // The literal writer emits the original delimiters and TeX verbatim.
    // It never renders untrusted input as HTML.
    runner(state, node) {
      state.addNode("html", undefined, node.attrs.raw);
    },
  },
}));

export interface FormulaEdit {
  raw: string;
  trigger: HTMLElement;
  apply: (next: string) => boolean;
}
export const formulaView = (
  open: (edit: FormulaEdit) => void,
  publish: (structure: boolean) => void,
) =>
  $view(formulaSchema, () => (node, view, getPos) => {
    const raw: string = node.attrs.raw;
    const parts = formulaParts(raw);
    const dom = document.createElement("span");
    dom.contentEditable = "false";
    dom.className = "note-formula";
    dom.setAttribute("role", "button");
    dom.tabIndex = 0;
    dom.title = t("编辑公式", "Edit formula");
    dom.setAttribute("aria-label", dom.title + " · " + parts.body.trim());
    dom.dataset.display = String(parts.display);
    if (!paintFormula(dom, parts.body, parts.display)) {
      dom.textContent = raw;
      dom.dataset.invalid = "true";
    }
    const edit = () => {
      if (view.composing || view.isDestroyed) return;
      const original = view.state.doc;
      open({
        raw,
        trigger: dom,
        apply(next) {
          if (
            view.isDestroyed ||
            view.state.doc !== original ||
            !dom.isConnected
          )
            return false;
          const pos = getPos();
          if (
            pos === undefined ||
            view.state.doc.nodeAt(pos) !== node ||
            !isFormula(next)
          )
            return false;
          if (next !== raw) {
            publish(false);
            const tr = view.state.tr.setNodeMarkup(
              pos,
              undefined,
              { raw: next },
              node.marks,
            );
            tr.setSelection(TextSelection.create(tr.doc, pos + 1));
            view.dispatch(
              tr.setMeta("inkstone-structure", true).scrollIntoView(),
            );
            publish(true);
          }
          return true;
        },
      });
    };
    dom.onclick = (event) => {
      event.preventDefault();
      edit();
    };
    dom.onkeydown = (event) => {
      if (!event.isComposing && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        event.stopPropagation();
        edit();
      }
    };
    return { dom, stopEvent: () => true, ignoreMutation: () => true };
  });

export function insertFormula(view: EditorView, display: boolean) {
  const { selection, schema } = view.state;
  const { $from, $to } = selection;
  if (
    !$from.sameParent($to) ||
    !$from.parent.inlineContent ||
    $from.parent.type.spec.code
  )
    return;
  const slice = selection.content().content;
  let safe = true;
  slice.descendants((node) => {
    if (node.isLeaf && !node.isText) safe = false;
  });
  if (!safe) return;
  const text =
    view.state.doc.textBetween(selection.from, selection.to) || "E = mc^2";
  const raw = display ? "$$\n" + text + "\n$$" : "$" + text + "$";
  if (!isFormula(raw)) return;
  const node = schema.nodes[nodeName].create({ raw });
  const insert =
    display && $from.depth === 1
      ? schema.nodes.paragraph.create(null, node)
      : node;
  view.dispatch(
    view.state.tr
      .replaceSelectionWith(insert)
      .setMeta("inkstone-structure", true)
      .scrollIntoView(),
  );
}

// Input rules operate only on ordinary typed text. Leave code, prices, IME
// composition and unmatched delimiters alone.
export const formulaInput = $inputRule(
  () =>
    new InputRule(
      /(?:\$\$[^$\n]+\$\$|\$[^$\n]+\$|\\\([^\n]*?\\\)|\\\[[^\n]*?\\\])$/,
      (state, match, start, end) => {
        const pos = state.doc.resolve(start);
        if (
          pos.parent.type.spec.code ||
          pos.marks().some((m) => m.type.spec.code) ||
          /[\\$]$/.test(pos.nodeBefore?.text ?? "") ||
          !isFormula(match[0])
        )
          return null;
        if (
          state.doc.textBetween(start, end, "\n", "\ufffc").includes("\ufffc")
        )
          return null;
        return state.tr.replaceWith(
          start,
          end,
          state.schema.nodes[nodeName].create(
            { raw: match[0] },
            null,
            pos.marks(),
          ),
        );
      },
    ),
);
