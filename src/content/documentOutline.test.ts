import { test, expect } from "vitest";
import { DocumentSession } from "../session";
import { documentOutline, previewSection } from "./documentOutline";

const prefix = "# 计划\r\n\r\n写在前面  \n\n";
const first =
  "## 北岸\r\n\r\n> 原句\n\n~~~md\n## 代码中的假标题\n~~~\r\n\r\n### 观察\n\n| 一 | 二 |\n| --- | --- |\n| A | B |\n\n";
const last = "## 南岸\n\n最后一句。";
const source = prefix + first + last;
test("move a whole Markdown section including subsections, mixed endings and a table in one reversible transaction", () => {
  const outline = documentOutline(source, "标题");
  expect(outline.safe).toBe(true);
  expect(outline.sections.map((x) => x.label)).toEqual([
    "计划",
    "北岸",
    "观察",
    "南岸",
  ]);
  const edit = previewSection(source, "标题", {
    type: "move",
    id: outline.sections[1].id,
    target: outline.sections[3].id,
    placement: "after",
  });
  expect(edit.source).toBe(prefix + last + "\n" + first.slice(0, -1));
  const doc = new DocumentSession(source);
  expect(doc.apply(source, edit.source)).toBe(true);
  expect(doc.undo()).toBe(true);
  expect(new TextEncoder().encode(doc.content)).toEqual(
    new TextEncoder().encode(source),
  );
  expect(doc.canUndo).toBe(false);
  expect(() => doc.apply("stale", edit.source)).toThrow();
});
test("rename only the title without touching its body or syntax", () => {
  const text = "  #   海岸  ##  \r\n" + source;
  const edit = previewSection(text, "标题", {
    type: "rename",
    id: "h0",
    label: "新 [标题]",
  });
  expect(edit.source).toBe("  #   新 \\[标题\\]  ##  \r\n" + source);
});
test.each([
  "一级标题\n===\n\n段落",
  "# **强调**",
  "# A\n\n~~~\nmore",
  "# A\n\n> # nested",
  "# A\n\n<!-- private -->",
  "---\nname: data\n---\n# A",
])("declines ambiguous source without a write: %s", (source) => {
  const outline = documentOutline(source, "标题");
  expect(outline.safe).toBe(false);
  expect(() =>
    previewSection(source, "标题", {
      type: "rename",
      id: outline.sections[0]?.id,
      label: "changed",
    }),
  ).toThrow();
});
test("rejects non-sibling moves, insertion and deletion", () => {
  const { sections } = documentOutline(source, "标题");
  for (const action of ["move", "child", "delete"] as const) {
    expect(() =>
      previewSection(source, "标题", {
        type: action,
        id: sections[1].id,
        target: sections[2].id,
        placement: "after",
        label: "new",
      }),
    ).toThrow();
  }
});
