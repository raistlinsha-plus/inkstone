import { test, expect } from "vitest";
import { clippings, markdownClips } from "./shareText";
import { excerpt, type Mark } from "../epub/book";

test("card shares only the excerpt, with opt-in title and chapter", () => {
  const card =
    "# 我的私密卡片\n\n" +
    excerpt(
      { title: "春江", id: "f".repeat(64) },
      {
        text: "轻舟已过",
        chapterTitle: "归途",
        para: 10,
        id: "9ab",
        thought: "不能公开的私人批注",
      } as Mark,
      true,
    );
  const clips = clippings(card, true);
  expect(clips).toEqual([{ text: "轻舟已过", credit: "《春江》 · 归途" }]);
  expect(markdownClips(clips, false)).toBe("> 轻舟已过\n");
  expect(markdownClips(clips, true)).toBe("> 轻舟已过\n\n《春江》 · 归途\n");
});
test("Markdown sanitization keeps only visible prose and does not render untrusted media", () => {
  const clips = clippings(
    "---\nsecret: value\n---\n\n第一段 ![隐藏标题](https://site.local/image) [内部](inkstone-source:v2/abc)\n\n第二段 <!-- private -->\n\n/Users/Private/姓名.md\n\nC:\\private\\密码.txt\n\n[[私人卡片]]\n\n<!-- secret\n\nsecret -->\n\n~~~\nsecret\n~~~",
  );
  expect(clips).toEqual([{ text: "第一段" }, { text: "第二段" }]);
  expect(markdownClips(clips, false)).toBe("> 第一段\n\n> 第二段\n");
});
test("a captured reading cannot include the adjacent thought in the share picker", () => {
  const clips = clippings(
    "> 原文\n\n摘自《标题》 ／ 一 · 摘录于 2026 · [回到原文](inkstone-source:v2/abc)\n\n私人感受\n\n# 新章\n\n公开",
  );
  expect(clips).toEqual([
    { text: "原文", credit: "《标题》 · 一" },
    { text: "新章" },
    { text: "公开" },
  ]);
});
