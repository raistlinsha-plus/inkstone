// @vitest-environment jsdom
import { expect, test } from "vitest";
import {
  Editor,
  defaultValueCtx,
  editorViewCtx,
  rootCtx,
  serializerCtx,
} from "@milkdown/kit/core";
import { DOMParser, DOMSerializer } from "@milkdown/kit/prose/model";
import { TextSelection } from "@milkdown/kit/prose/state";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { isHtmlComment } from "../content/htmlComments";
import {
  commentBlockSchema,
  commentBlocks,
  commentDeletion,
  configureInlineComments,
} from "./comments";
import { RichMarkdownAdapter } from "./markdown";
import { sourceFromVisual, visualFromSource } from "./positions";

test("rendered comments round-trip through an adjacent edit without hiding prose, code or mixed HTML", async () => {
  const begin = "<!-- inkstone-v1121-guide -->";
  const end = "<!-- /inkstone-v1121-guide -->";
  const inline = "<!--编辑批注-->";
  const multiline = "<!-- one\ntwo -->";
  const mixed = "<!-- prefix -->保留 <b>HTML</b>";
  const source = [
    "# 操作手册",
    begin,
    "## v1.16 工作台",
    "前" + inline + "后，正文。",
    end,
    multiline,
    "`<!-- 行内代码 -->`",
    "```html\n<!-- 代码示例 -->\n```",
    mixed,
  ].join("\n\n");
  const open = async (text: string) => {
    const adapter = new RichMarkdownAdapter(text);
    const mount = document.createElement("div");
    document.body.append(mount);
    const editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, mount);
        ctx.set(defaultValueCtx, adapter.prepare(text));
      })
      .use(commonmark)
      .use(gfm)
      .config(configureInlineComments)
      .use(commentBlocks)
      .use(commentBlockSchema)
      .use(commentDeletion);
    await editor.create();
    return { editor, adapter, mount };
  };

  let { editor, adapter, mount } = await open(source);
  try {
    expect(
      mount.querySelectorAll("div[data-inkstone-comment][hidden]"),
    ).toHaveLength(3);
    expect(
      mount
        .querySelector("span[data-type=html][hidden]")
        ?.getAttribute("data-value"),
    ).toBe(inline);
    expect(mount.textContent).toContain("前后，正文。");
    expect(mount.textContent).not.toContain("inkstone-v1121-guide");
    expect(mount.textContent).toContain("<!-- 行内代码 -->");
    expect(mount.textContent).toContain("<!-- 代码示例 -->");
    expect(mount.textContent).toContain(mixed);
    expect(
      mount.querySelector("h1")?.nextElementSibling?.nextElementSibling
        ?.tagName,
    ).toBe("H2");
    expect(adapter.sourceLocation(source, 3)).toBeNull();

    const saved = editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const fragment = DOMSerializer.fromSchema(
        view.state.schema,
      ).serializeFragment(view.state.doc.content);
      const clipboard = document.createElement("div");
      clipboard.append(fragment);
      expect(clipboard.textContent).not.toContain("inkstone-v1121-guide");
      const pasted = DOMParser.fromSchema(view.state.schema).parse(clipboard);
      expect(pasted.child(1).attrs.value).toBe(begin);
      expect(pasted.child(3).child(1).attrs.value).toBe(inline);
      const chapter =
        visualFromSource(view.state.doc, source.indexOf("工作台"), source) -
        "v1.16 ".length;
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, chapter),
        ),
      );
      const backspace = new KeyboardEvent("keydown", {
        key: "Backspace",
        bubbles: true,
        cancelable: true,
      });
      view.dom.dispatchEvent(backspace);
      expect(backspace.defaultPrevented).toBe(true);
      expect(view.state.selection.from).toBeLessThan(chapter);
      const at = source.indexOf("正文。");
      const cursor = visualFromSource(view.state.doc, at, source);
      expect(sourceFromVisual(view.state.doc, cursor, source)).toBe(at);
      view.dispatch(view.state.tr.insertText("补充", cursor));
      return adapter.serialize(ctx.get(serializerCtx)(view.state.doc));
    });
    expect(saved).toContain("前" + inline + "后，补充正文。");
    for (const marker of [begin, end, multiline, mixed])
      expect(saved.split(marker)).toHaveLength(2);
    expect(saved.indexOf(begin)).toBeLessThan(saved.indexOf("补充正文"));
    expect(saved.indexOf(end)).toBeGreaterThan(saved.indexOf("补充正文"));
    await editor.destroy();
    mount.remove();
    ({ editor, adapter, mount } = await open(saved));
    expect(mount.textContent).toContain("前后，补充正文。");
    expect(mount.textContent).not.toContain("inkstone-v1121-guide");
  } finally {
    await editor.destroy();
    mount.remove();
  }
});

test("recognizes only whole closed comment tokens", () => {
  expect(isHtmlComment("<!-- first -->  <!-- second\nline -->")).toBe(true);
  for (const invalid of [
    "",
    "<!-- unfinished",
    "<!--ok--><span>正文</span>",
    "<!--a -->正文<!-- b -->",
  ]) {
    expect(isHtmlComment(invalid)).toBe(false);
  }
});
