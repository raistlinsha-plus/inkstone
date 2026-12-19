import { test, expect } from "vitest";
import { newCard } from "./board";
import {
  outlineRows,
  outlineMarkdown,
  appendOutline,
  boardCardId,
} from "./outline";
const data = [
  newCard("text", { x: 0, y: 200 }, "领取车票"),
  newCard("text", { x: 0, y: 0 }, "详情 [链接](https://example.org)"),
  newCard("text", { x: 50, y: 100 }, " "),
];
const rows = outlineRows(data);
const body = outlineMarkdown(
  rows,
  "documents/demo/路线.board.md",
  "documents/new/new.md",
  1,
);
test("outlines follow board coordinates, escape pasted markup, and point to the original card", () => {
  expect(rows).toHaveLength(2);
  expect(rows[0].id).toBe(data[1].id);
  expect(body).toContain("#inkstone-card-" + data[0].id);
  expect(body).not.toContain("[链接](");
  expect(boardCardId("#inkstone-card-" + data[1].id)).toBe(data[1].id);
  expect(boardCardId("#inkstone-card-../abc")).toBeUndefined();
});
test("append only changes the requested section and preserves CRLF and nested headings", () => {
  const source = "# 行程\r\n## 周一\r\n### 晚间\r\n## 周二";
  const result = appendOutline(source, 2, body);
  expect(result.indexOf("领取车票")).toBeGreaterThan(
    result.indexOf("### 晚间"),
  );
  expect(result.indexOf("领取车票")).toBeLessThan(result.indexOf("## 周二"));
  expect(result).not.toMatch(/(?<!\r)\n/);
  expect(() => appendOutline(source, 99, body)).toThrow();
  expect(() => appendOutline("# 代码\n~~~js\n", 0, body)).toThrow();
});
