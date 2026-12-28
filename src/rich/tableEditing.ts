import {
  Plugin,
  TextSelection,
  Selection,
  PluginKey,
} from "@milkdown/kit/prose/state";
import type { Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { Fragment, type Node } from "@milkdown/kit/prose/model";
import {
  TableMap,
  isInTable,
  selectedRect,
  CellSelection,
} from "@milkdown/kit/prose/tables";
import { closeHistory } from "@milkdown/kit/prose/history";
import { isImeEvent } from "../platform/ime";
import { translate as t } from "../i18n";

type Grid = ReturnType<typeof selectedRect>;
export type Axis = "row" | "column";
export type TableReview = {
  view: EditorView;
  grid: Grid;
  doc: Node;
  paste?: { values: string[][]; overwritten: number; expands: boolean };
  axis?: Axis;
};

export function captureTable(view: EditorView, axis: Axis): TableReview {
  return { view, doc: view.state.doc, grid: selectedRect(view.state), axis };
}

function cursor(tr: Transaction, tableStart: number, row: number, col: number) {
  const table = tr.doc.nodeAt(tableStart - 1)!;
  const map = TableMap.get(table);
  const pos =
    tableStart +
    map.map[
      Math.min(row, map.height - 1) * map.width + Math.min(col, map.width - 1)
    ];
  const para = tr.doc.nodeAt(pos)?.firstChild;
  if (para?.isTextblock)
    tr.setSelection(
      TextSelection.create(tr.doc, pos + 2, pos + 2 + para.content.size),
    );
  return tr;
}

// Match the session's structural undo boundaries as well as ProseMirror's history.
const publishers = new WeakMap<EditorView, (structure: boolean) => void>();
export function commitGrid(
  view: EditorView,
  grid: Grid,
  rows: Node[],
  row = grid.top,
  col = grid.left,
) {
  const { tableStart, table } = grid;
  const tr = closeHistory(view.state.tr).replaceWith(
    tableStart,
    tableStart + table.content.size,
    Fragment.fromArray(rows),
  );
  const publish = publishers.get(view);
  publish?.(false);
  view.dispatch(cursor(tr, tableStart, row, col));
  publish?.(true);
  view.dispatch(closeHistory(view.state.tr));
}

// GFM cells are single paragraphs. Do not interpret pasted formulas, links,
// quotes, or markup as commands, and don't flatten unmodified cell content.
function makeRows(view: EditorView, grid: Grid, values: string[][]) {
  const { table, map, top, left } = grid;
  const schema = view.state.schema;
  const columns = Math.max(map.width, left + values[0].length);
  return Array.from(
    { length: Math.max(map.height, top + values.length) },
    (_, r) => {
      const original = table.maybeChild(r);
      const row = original ?? table.child(1);
      if (original && columns === map.width && !values[r - top])
        return original;
      const cells = Array.from({ length: columns }, (_, c) => {
        const old = original?.maybeChild(c);
        const value = values[r - top]?.[c - left];
        if (old && value === undefined) return old;
        const para = schema.nodes.paragraph.create(
          null,
          value ? schema.text(value) : undefined,
        );
        return row
          .child(0)
          .type.create(
            old?.attrs ?? {
              alignment:
                table.child(0).maybeChild(c)?.attrs.alignment ?? "left",
            },
            para,
          );
      });
      return row.copy(Fragment.fromArray(cells));
    },
  );
}

function check(review: TableReview) {
  if (
    review.view.isDestroyed ||
    !review.view.dom.isConnected ||
    review.view.composing ||
    !review.view.editable ||
    review.view.state.doc !== review.doc
  )
    throw Error(
      t(
        "表格已变动，请重新选择位置。",
        "Table changed. Select the destination again.",
      ),
    );
}
export function applyPaste(review: TableReview, single = false) {
  check(review);
  const { view, grid, paste } = review;
  const values = paste!.values;
  const replacement = single
    ? [[values.map((row) => row.join(" ")).join(" ")]]
    : values;
  commitGrid(view, grid, makeRows(view, grid, replacement));
}

export function applyBatch(
  review: TableReview,
  indexes: Set<number>,
  clear: boolean,
) {
  check(review);
  const { view, grid, axis } = review;
  const { table, map } = grid;
  const rows: Node[] = [];
  const count = axis === "row" ? map.height : map.width;
  if (
    !indexes.size ||
    [...indexes].some((i) => !Number.isInteger(i) || i < 0 || i >= count)
  )
    return;
  if (
    !clear &&
    (axis === "row"
      ? indexes.has(0) || indexes.size >= map.height - 1
      : indexes.size >= map.width)
  )
    return;
  table.forEach((row, _, r) => {
    if (axis === "row" && indexes.has(r) && !clear) return;
    const cells: Node[] = [];
    row.forEach((cell, _, c) => {
      if (!indexes.has(axis === "row" ? r : c)) cells.push(cell);
      else if (clear)
        cells.push(
          cell.copy(Fragment.from(view.state.schema.nodes.paragraph.create())),
        );
    });
    rows.push(row.copy(Fragment.fromArray(cells)));
  });
  const first = Math.min(...indexes);
  commitGrid(
    view,
    grid,
    rows,
    axis === "row" ? first : grid.top,
    axis === "column" ? first : grid.left,
  );
}

// Accept spreadsheet TSV including empty trailing cells. Quoted multiline
// cells are not lossless in GFM, so reject instead of distributing extra rows.
export function parseCells(text: string) {
  if (
    text.length > 1_000_000 ||
    /(?:^|[\t\n])"[^"\n]*[\t\n]/.test(text) ||
    text.includes("\0")
  )
    return;
  const rows = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (rows.length > 2000) return;
  const values = rows.map((row) => row.split("\t"));
  if (
    values[0].length > 200 ||
    values.some((v) => v.length !== values[0].length)
  )
    return;
  return values;
}
export function preparePaste(view: EditorView, text: string) {
  const grid = selectedRect(view.state);
  const values = parseCells(text);
  const { map, table, top, left } = grid;
  if (
    !values ||
    map.problems ||
    map.width !== table.child(0).childCount ||
    Math.max(top + values.length, map.height) *
      Math.max(left + values[0].length, map.width) >
      50000
  )
    return;
  const expands =
    top + values.length > map.height || left + values[0].length > map.width;
  let overwritten = 0;
  values.forEach((row, i) =>
    row.forEach((_, j) => {
      const cell = table.maybeChild(top + i)?.maybeChild(left + j);
      if (cell && cell.firstChild?.content.size) overwritten++;
    }),
  );
  return {
    view,
    doc: view.state.doc,
    grid,
    paste: { values, expands, overwritten },
  };
}

function tableKey(view: EditorView, e: KeyboardEvent) {
  if (
    e.altKey ||
    e.metaKey ||
    e.ctrlKey ||
    !(e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))
  )
    return;
  if (view.composing || isImeEvent(e)) {
    // Preserve native IME handling; never let the table keymap advance a cell.
    e.stopImmediatePropagation();
    return;
  }
  const grid = selectedRect(view.state);
  const { top, left, map, table, tableStart } = grid;
  if (map.problems || table.child(0).childCount !== map.width) return;
  let index = top * map.width + left + (e.shiftKey ? -1 : 1);
  if (e.key === "Enter")
    index =
      view.state.selection instanceof CellSelection
        ? top * map.width + left
        : (top + 1) * map.width + left;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (index < 0) {
    const prev = Selection.findFrom(
      view.state.doc.resolve(tableStart - 1),
      -1,
      true,
    );
    if (prev) view.dispatch(view.state.tr.setSelection(prev).scrollIntoView());
    else {
      const tr = view.state.tr.insert(
        tableStart - 1,
        view.state.schema.nodes.paragraph.create(),
      );
      view.dispatch(
        tr
          .setSelection(TextSelection.create(tr.doc, tableStart))
          .scrollIntoView(),
      );
    }
    return;
  }
  const r = Math.floor(index / map.width),
    c = index % map.width;
  if (r >= map.height) {
    const trailing = { ...grid, top: r, left: 0 };
    commitGrid(view, grid, makeRows(view, trailing, [[""]]), r, c);
  }
  view.dispatch(cursor(view.state.tr, tableStart, r, c).scrollIntoView());
}

type Widths = Map<number, number[]>;
const widthsKey = new PluginKey<Widths>("inkstoneTableWidths");
export function tableEditing(
  review: (r: TableReview) => void,
  onError: (s: string) => void,
  publish: (structure: boolean) => void,
) {
  return new Plugin<Widths>({
    key: widthsKey,
    state: {
      init: () => new Map(),
      apply(tr, old) {
        if (!old.size && !tr.getMeta(widthsKey)) return old;
        const next: Widths = new Map();
        for (const [pos, widths] of old) {
          const mapped = tr.mapping.mapResult(pos);
          const n = tr.doc.nodeAt(mapped.pos);
          if (
            !mapped.deleted &&
            n?.type.name === "table" &&
            n.firstChild?.childCount === widths.length
          )
            next.set(mapped.pos, widths);
        }
        const resize = tr.getMeta(widthsKey);
        if (resize) next.set(resize.pos, resize.widths);
        return next;
      },
    },
    props: {
      decorations(state) {
        const widths = widthsKey.getState(state);
        if (!widths?.size) return null;
        const ds: Decoration[] = [];
        for (const [pos, list] of widths) {
          const header = state.doc.nodeAt(pos)?.firstChild;
          header?.forEach((cell, offset, c) => {
            const start = pos + 2 + offset;
            ds.push(
              Decoration.node(start, start + cell.nodeSize, {
                style: "width:" + list[c] + "px",
              }),
            );
          });
        }
        return DecorationSet.create(state.doc, ds);
      },
    },
    view(view) {
      publishers.set(view, publish);
      const root = view.dom;
      const inGrid = (e: Event) =>
        view.editable &&
        e.target instanceof Element &&
        e.target.closest("td,th") &&
        isInTable(view.state);
      const key = (e: KeyboardEvent) => {
        if (
          view.editable &&
          !e.defaultPrevented &&
          isInTable(view.state) &&
          e.target instanceof Element &&
          !e.target.closest("input,textarea,button,[contenteditable=false]")
        )
          tableKey(view, e);
      };
      const paste = (e: ClipboardEvent) => {
        if (e.defaultPrevented || !e.clipboardData || view.composing) return;
        if (
          !inGrid(e) &&
          !(e.target === root && view.editable && isInTable(view.state))
        )
          return;
        const text = e.clipboardData.getData("text/plain");
        if (!text.includes("\t") && !/[\r\n]/.test(text.replace(/\r?\n$/, "")))
          return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const draft = preparePaste(view, text);
        if (!draft)
          return onError(
            t(
              "内容过大或不是规则矩形。请拆分后粘贴，或先将格内换行转为空格。",
              "Paste a smaller rectangle with single-line cells.",
            ),
          );
        if (
          draft.paste.expands ||
          draft.paste.overwritten ||
          view.state.selection instanceof CellSelection
        )
          review(draft);
        else applyPaste(draft);
      };
      let drag:
        | {
            header: HTMLTableCellElement;
            widths: number[];
            start: number;
            x: number;
            pos: number;
            doc: Node;
          }
        | undefined;
      function edge(e: PointerEvent) {
        const th =
          e.target instanceof Element
            ? e.target.closest<HTMLTableCellElement>("th")
            : null;
        if (
          !th ||
          !view.editable ||
          th.closest(".drag-preview") ||
          !th.nextElementSibling
        )
          return;
        if (Math.abs(th.getBoundingClientRect().right - e.clientX) <= 6)
          return th;
      }
      function begin(e: PointerEvent) {
        const header = edge(e);
        if (!header || e.button || view.composing) return;
        const tr = header.parentElement as HTMLTableRowElement;
        const widths = Array.from(tr.cells).map(
          (c) => c.getBoundingClientRect().width,
        );
        const $p = view.state.doc.resolve(view.posAtDOM(header, 0));
        if ($p.depth < 3 || $p.node(-2).type.name !== "table") return;
        drag = {
          header,
          widths,
          start: widths[header.cellIndex],
          x: e.clientX,
          pos: $p.before(-2),
          doc: view.state.doc,
        };
        e.preventDefault();
        e.stopImmediatePropagation();
        root.setPointerCapture(e.pointerId);
      }
      function move(e: PointerEvent) {
        if (!drag) {
          root.classList.toggle("ed-col-edge", !!edge(e));
          return;
        }
        if (view.state.doc !== drag.doc) {
          drag = undefined;
          return;
        }
        const { header, widths, start, x, pos } = drag;
        const i = header.cellIndex;
        const sum = widths[i] + widths[i + 1];
        const width = Math.max(52, Math.min(sum - 52, start + e.clientX - x));
        const next = [...widths];
        next[i] = width;
        next[i + 1] = sum - width;
        view.dispatch(
          view.state.tr
            .setMeta(widthsKey, { pos, widths: next })
            .setMeta("addToHistory", false),
        );
      }
      function end() {
        drag = undefined;
        root.classList.remove("ed-col-edge");
      }
      root.addEventListener("keydown", key, true);
      root.addEventListener("paste", paste, true);
      root.addEventListener("pointerdown", begin, true);
      root.addEventListener("pointermove", move, true);
      root.addEventListener("lostpointercapture", end);
      return {
        destroy() {
          publishers.delete(view);
          root.removeEventListener("keydown", key, true);
          root.removeEventListener("paste", paste, true);
          root.removeEventListener("pointerdown", begin, true);
          root.removeEventListener("pointermove", move, true);
          root.removeEventListener("lostpointercapture", end);
        },
      };
    },
  });
}
