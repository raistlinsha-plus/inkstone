import { translate, msg } from "../i18n";
import { insertFormula } from "./formulas";
import { insertTrackedTask } from "./trackedTasks";
import { taskLine } from "../content/tasks";
import { TextSelection } from "@milkdown/kit/prose/state";
import { lift } from "@milkdown/kit/prose/commands";
import type { Ctx } from "@milkdown/kit/ctx";
import { commandsCtx, editorViewCtx } from "@milkdown/kit/core";
import {
  addBlockTypeCommand,
  blockquoteSchema,
  bulletListSchema,
  codeBlockSchema,
  headingSchema,
  hrSchema,
  listItemSchema,
  orderedListSchema,
  paragraphSchema,
  setBlockTypeCommand,
  wrapInBlockTypeCommand,
} from "@milkdown/kit/preset/commonmark";
import { createTable } from "@milkdown/kit/preset/gfm";
import { imageBlockSchema } from "@milkdown/kit/component/image-block";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Type,
  Sigma,
  Radical,
  RemoveFormatting,
  Heading,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Code,
  Table,
  Image,
  Minus,
  Braces,
  GitBranch,
  Workflow,
  CalendarDays,
  ChartColumn,
} from "lucide-react";
import { blockSource, insertBlock, type BlockKind } from "./blocks";

// One command catalog for toolbar, slash and block-handle insertion.
export const insertCommands = [
  {
    id: "text",
    get label() {
      return msg("正文");
    },
    group: "文本",
    Icon: Type,
  },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    id: `h${level}`,
    get label() {
      return translate(`标题 ${level}`, `Heading ${level}`);
    },
    group: "文本",
    Icon: Heading,
  })),
  {
    id: "bullet",
    get label() {
      return msg("无序列表");
    },
    group: "列表",
    Icon: List,
  },
  {
    id: "ordered",
    get label() {
      return msg("有序列表");
    },
    group: "列表",
    Icon: ListOrdered,
  },
  {
    id: "tracked-task",
    get label() {
      return translate("任务", "Task");
    },
    group: "插入内容",
    Icon: ListTodo,
  },
  {
    id: "task",
    get label() {
      return translate("复选清单", "Checklist");
    },
    group: "列表",
    Icon: ListTodo,
  },
  {
    id: "quote",
    get label() {
      return msg("引用");
    },
    group: "文本",
    Icon: Quote,
  },
  {
    id: "clear",
    get label() {
      return translate("清除文字格式", "Clear formatting");
    },
    group: "文本",
    Icon: RemoveFormatting,
  },
  {
    id: "divider",
    get label() {
      return msg("分隔线");
    },
    group: "文本",
    Icon: Minus,
  },
  {
    id: "code",
    get label() {
      return msg("代码块");
    },
    group: "内容块",
    Icon: Code,
  },
  {
    id: "table",
    get label() {
      return msg("表格");
    },
    group: "内容块",
    Icon: Table,
  },
  {
    id: "image",
    get label() {
      return msg("本地图片");
    },
    group: "内容块",
    Icon: Image,
  },
  {
    id: "inline-math",
    get label() { return translate("行内公式", "Inline formula"); },
    group: "内容块",
    Icon: Radical,
  },
  {
    id: "math",
    get label() {
      return translate("独立公式", "Display formula");
    },
    group: "内容块",
    Icon: Sigma,
  },
  {
    id: "json",
    get label() {
      return msg("JSON 数据");
    },
    group: "插入内容",
    Icon: Braces,
  },
  {
    id: "mindmap",
    get label() {
      return msg("脑图");
    },
    group: "插入内容",
    Icon: GitBranch,
  },
  {
    id: "mermaid",
    get label() {
      return msg("Mermaid 图表");
    },
    group: "插入内容",
    Icon: Workflow,
  },
  {
    id: "chart",
    get label() {
      return msg("数据图表");
    },
    group: "插入内容",
    Icon: ChartColumn,
  },
  {
    id: "agenda",
    get label() {
      return msg("日程");
    },
    group: "插入内容",
    Icon: ListTodo,
  },
  {
    id: "calendar",
    get label() {
      return msg("日历");
    },
    group: "插入内容",
    Icon: CalendarDays,
  },
] as const;
export function commandIcon(command: (typeof insertCommands)[number]) {
  return renderToStaticMarkup(<command.Icon size={18} />);
}
export function runInsertCommand(ctx: Ctx, id: string, fromSlash = false) {
  const view = ctx.get(editorViewCtx),
    commands = ctx.get(commandsCtx);
  const parent = view.state.selection.$from.parent;
  // Never erase an ordinary paragraph when using the toolbar menu.
  if (
    fromSlash &&
    /^\//.test(parent.textContent) &&
    ["paragraph", "heading"].includes(parent.type.name)
  ) {
    const start = view.state.selection.$from.start();
    view.dispatch(view.state.tr.delete(start, start + parent.content.size));
  }
  if (id === "inline-math" || id === "math") {
    insertFormula(view, id === "math");
  } else if (
    [
      "json",
      "mindmap",
      "mermaid",
      "chart",
      "agenda",
      "calendar",
    ].includes(id)
  ) {
    insertBlock(
      view,
      id === "agenda" ? "calendar" : (id as BlockKind),
      id === "agenda" ? "agenda" : "month",
    );
  } else if (id === "tracked-task") {
    insertTrackedTask(view, translate("新任务", "New task"));
  } else if (id === "clear") {
    const { from, to } = view.state.selection;
    view.dispatch(view.state.tr.removeMark(from, to).setStoredMarks([]));
  } else if (id === "text" || /^h[1-6]$/.test(id)) {
    commands.call(setBlockTypeCommand.key, {
      nodeType:
        id === "text" ? paragraphSchema.type(ctx) : headingSchema.type(ctx),
      attrs: id === "text" ? undefined : { level: Number(id.slice(1)) },
    });
  } else if (["bullet", "ordered", "quote", "task"].includes(id)) {
    if (
      id === "quote" &&
      view.state.selection.$from.depth > 1 &&
      view.state.selection.$from.node(-1).type === blockquoteSchema.type(ctx)
    ) {
      lift(view.state, view.dispatch);
      view.focus();
      return;
    }
    const nodeType =
      id === "bullet"
        ? bulletListSchema.type(ctx)
        : id === "ordered"
          ? orderedListSchema.type(ctx)
          : id === "quote"
            ? blockquoteSchema.type(ctx)
            : listItemSchema.type(ctx);
    commands.call(wrapInBlockTypeCommand.key, {
      nodeType,
      attrs: id === "task" ? { checked: false } : undefined,
    });
  } else if (id === "code") {
    const { selection } = view.state;
    if (
      selection.empty &&
      selection.$from.parent.content.size &&
      selection.$from.parent.type !== codeBlockSchema.type(ctx)
    ) {
      const tr = view.state.tr.replaceSelectionWith(
        codeBlockSchema.type(ctx).create(),
      );
      tr.doc.nodesBetween(
        selection.from,
        Math.min(tr.doc.content.size, selection.from + 3),
        (node, pos) => {
          if (node.type === codeBlockSchema.type(ctx))
            tr.setSelection(TextSelection.create(tr.doc, pos + 1));
        },
      );
      view.dispatch(tr.scrollIntoView());
    } else
      commands.call(setBlockTypeCommand.key, {
        nodeType:
          selection.$from.parent.type === codeBlockSchema.type(ctx)
            ? paragraphSchema.type(ctx)
            : codeBlockSchema.type(ctx),
      });
  } else if (id === "table") {
    const table = createTable(ctx, 3, 3);
    const tr = view.state.tr.replaceSelectionWith(table);
    tr.doc.descendants((node, pos) => {
      if (node === table)
        tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
      return node !== table;
    });
    view.dispatch(tr.scrollIntoView());
  } else if (id === "divider" || id === "image") {
    commands.call(addBlockTypeCommand.key, {
      nodeType:
        id === "divider" ? hrSchema.type(ctx) : imageBlockSchema.type(ctx),
    });
  }
  view.focus();
}
export function insertSource(id: string, selection = "") {
  if (id === "inline-math" || id === "math") {
    const body = selection || blockSource("math");
    return id === "math" ? "$$\n" + body + "\n$$" : "$" + body + "$";
  }
  if (id === "tracked-task")
    return taskLine({
      id: crypto.randomUUID(),
      title: selection.split(/\r?\n/)[0] || "新任务",
    });
  if (
    [
      "json",
      "mindmap",
      "mermaid",
      "chart",
      "agenda",
      "calendar",
    ].includes(id)
  ) {
    const kind = (id === "agenda" ? "calendar" : id) as BlockKind;
    return (
      "```" +
      kind +
      "\n" +
      blockSource(kind, id === "agenda" ? "agenda" : "month") +
      "\n```"
    );
  }
  if (/^h[1-6]$/.test(id))
    return "#".repeat(Number(id.slice(1))) + " " + (selection || "标题");
  if (id === "bullet" || id === "ordered" || id === "task" || id === "quote") {
    const prefix = {
      bullet: "- ",
      ordered: "1. ",
      task: "- [ ] ",
      quote: "> ",
    }[id]!;
    return (selection || "内容")
      .split("\n")
      .map((line) => prefix + line)
      .join("\n");
  }
  if (id === "code") return "```text\n" + selection + "\n```";
  if (id === "table") return "|   |   |   |\n| --- | --- | --- |\n|   |   |   |\n|   |   |   |";
  if (id === "image") return "![图片说明](相对路径.png)";
  if (id === "divider") return "---";
  return selection || "正文";
}

/** Public Ctx string lookup isolates the version-pinned Crepe menu integration. */
export function hideCrepeMenu(ctx: Ctx) {
  ctx
    .get<{ show: (pos: number) => void; hide: () => void }, "menuAPICtx">(
      "menuAPICtx",
    )
    .hide();
}
