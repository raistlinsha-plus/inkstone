import { EditorState } from "@codemirror/state";
import { describe, it, expect } from "vitest";
import { DocumentSession } from "../session";
import { RichMarkdownAdapter } from "./markdown";
import { findLiteral, moveSection, pagesOf, segmented } from "./sections";
import {
  patchSource,
  preserveSurroundings,
  toView,
  toSource,
} from "./sourceRevision";

describe("Markdown revision boundaries", () => {
  it("also segments a dense run of very short Chinese lines", () => {
    expect(segmented("行\n".repeat(4500))).toBe(false);
    expect(segmented("行\n".repeat(4501))).toBe(true);
  });
  const fixtures = [
    "---\nx: 未知\n---",
    "$a+b$",
    "甲[^1]\n\n[^1]: 注",
    "| 标题 |\n| --- |\n| A \\| B |",
    "<!-- inkstone-task:v1 01234 -->",
    "- 列表\n  - 第二层",
    "~~~custom\n# not a title\n~~~",
    "<strong lang='zh'>文本</strong>",
    "[标签](relative.md)",
    "混合 😀 英文 ABC",
  ];
  it("100 distinct Markdown round trips preserve the original bytes and local edits", () => {
    for (const a of fixtures)
      for (const b of fixtures) {
        const src = a + "\r\n\r\n正文\n\n" + b + "\r\n";
        const adapter = new RichMarkdownAdapter(src);
        expect(adapter.serialize(adapter.prepare(src))).toBe(src);
        const state = EditorState.create({ doc: src });
        const pos = toView(src, src.indexOf("正文"));
        expect(toSource(src, pos)).toBe(src.indexOf("正文"));
        const tr = state.update({
          changes: { from: pos, to: pos + 2, insert: "新稿" },
        });
        expect(patchSource(src, tr.changes, "\r\n")).toBe(
          src.replace("正文", "新稿"),
        );
      }
  });
  it("outside Markdown spelling and mixed line endings survive a visual text edit", () => {
    const src = "__开头__\r\n\r\n中段\n\n* 事项\n";
    const baseline = "**开头**\n\n中段\n\n- 事项\n";
    expect(
      preserveSurroundings(src, baseline, baseline.replace("中段", "新稿")),
    ).toBe(src.replace("中段", "新稿"));
  });
  it("large source history can undo more than one edit and stride past surrogate pairs", () => {
    const base = "a".repeat(8 * 1024 * 1024) + "尾🌿";
    const session = new DocumentSession(base);
    session.commit("a" + base, "source", 10);
    session.commit("a" + base + "一", "source", 100);
    session.commit("a" + base + "二", "source", 990);
    expect(session.undo()).toBe(true);
    expect(session.content).toBe("a" + base + "一");
    expect(session.undo()).toBe(true);
    expect(session.content).toBe(base);
    expect(session.redo()).toBe(true);
    expect(session.content).toBe("a" + base + "一");
  });
  it("a long line and fenced block stay byte exact; fenced headings never become sections", () => {
    const text =
      "x".repeat(23999) +
      "🌿\r\n~~~ts\n# 伪标题\n" +
      "甲".repeat(310000) +
      "\n~~~\n# 真标题\n尾";
    expect(segmented(text)).toBe(true);
    const { pages, titles } = pagesOf(text);
    const slices = pages.map((p) => text.slice(p.from, p.to));
    expect(slices.join("")).toBe(text);
    expect(
      slices.every((s) => s.length <= 24000 && !/^[\uDC00-\uDFFF]/.test(s)),
    ).toBe(true);
    expect(titles.map((h) => h.label)).toEqual(["真标题"]);
  });
  it("a sibling move brings children along and is one undo step", () => {
    const src = "# 开始\n\n## 甲\n甲\n\n### 子\n内容\n\n## 乙\n乙";
    const titles = pagesOf(src).titles;
    const moved = moveSection(src, titles, 1, 3)!;
    expect(moved.count).toBe(2);
    expect(moved.next.indexOf("乙")).toBeLessThan(moved.next.indexOf("甲"));
    expect(moveSection(src, titles, 0, 3)).toBeUndefined();
    const session = new DocumentSession(src);
    session.apply(src, moved.next);
    session.undo();
    expect(session.content).toBe(src);
    expect(findLiteral("甲乙甲甲", "甲")).toEqual([0, 2, 3]);
  });
});
