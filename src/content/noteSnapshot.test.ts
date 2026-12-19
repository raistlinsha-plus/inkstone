import { expect, test } from "vitest";
import { parseMarkdown, textOf } from "./blocks";
import {
  locateOrigin,
  makeMap,
  materialForMap,
  noteLink,
  splitOrigin,
} from "./noteSnapshot";
import { readMarkdownMind } from "./markdownMind";
import { positionedMind } from "./mindPositions";
test("note links escape Markdown and use portable UTF-8 paths", () => {
  const source = noteLink(
    "documents/a/log.md",
    "documents/b/七月 (a)#.md",
    "[old](new).md",
  );
  const node = parseMarkdown(source).children![0].children![0];
  expect(node.type).toBe("link");
  expect(decodeURIComponent(node.url!)).toBe("../b/七月 (a)#.md");
  expect(textOf(node)).toBe("[old](new).md");
});
test("heading copies retain hierarchy, duplicate labels and source lines", () => {
  const rows = materialForMap(
    "# Day\n\n## 景点\n### 灯塔\n## 景点\n## 价格 --> [x]\n",
    "",
  );
  const result = makeMap("游记", "id", rows);
  expect(result.match(/-->/g)?.length).toBe(1);
  const { body, references } = splitOrigin(result);
  const tree = positionedMind(readMarkdownMind(body, "游记"), new Map());
  const [one, two] = tree.children[0].children;
  expect(one.label).toBe(two.label);
  expect(one.children[0].label).toBe("灯塔");
  expect(references?.items.get(one.positionKey!)?.line).toBe(3);
  expect(references?.items.get(two.positionKey!)?.line).toBe(5);
  expect(references?.documentId).toBe("id");
});
test("selection extraction never silently assigns a duplicate or stale line", () => {
  const rows = materialForMap("第一段\n共同\n共同\n最后一段", "共同\n\n最后");
  expect(rows.map((r) => r.line)).toEqual([0, 4]);
  expect(locateOrigin(["共同", "共同"], rows[0])).toBeUndefined();
  expect(locateOrigin(["最后一段"], rows[1])).toBe(1);
  expect(locateOrigin(["已改"], rows[1])).toBeUndefined();
});
test("malformed metadata remains intact and untrusted excerpts cannot close comments", () => {
  const raw = '<!-- inkstone-mind-origin:v1 ["id",1] -->\n# 未知数据';
  expect(splitOrigin(raw)).toEqual({ body: raw });
  expect(
    makeMap("笔记", "test", materialForMap("<!-- -->\n", "<!-- -->")).match(
      /-->/g,
    ),
  ).toHaveLength(1);
  expect(() => makeMap("笔记", "id", [])).toThrow();
});
