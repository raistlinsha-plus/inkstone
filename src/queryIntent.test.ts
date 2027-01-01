import { expect, test } from "vitest";
import { dateQuery } from "./content/calendar";
import { isCalendarIntent } from "./queryIntent";

test("date navigation requires a schedule intent rather than any dated question", () => {
  const now = new Date("2026-10-28T02:00:00Z");
  const routes = (text: string) => {
    const range = dateQuery(text, now, "Asia/Shanghai");
    return !!range && isCalendarIntent(text, range.terms);
  };
  expect(routes("今天向量检索")).toBe(false);
  expect(routes("2026-10-28发布的版本有什么新功能？")).toBe(false);
  expect(routes("下周的产品评审纪要有哪些？")).toBe(false);
  expect(routes("下周有哪些事项？")).toBe(true);
  expect(routes("本周产品评审")).toBe(true);
  expect(routes("今天？")).toBe(true);
  expect(routes("查询2026-10-31至2026-11-02的日程")).toBe(true);
});

test.each([
  ["明天有哪几场会议？", true],
  ["查找本周的《日历功能说明书》", false],
  ["下周产品评审的会议纪要", false],
  ["本周会议安排的纪要写了什么？", false],
  ["今天向量检索", false],
  ["下周有哪些事项？", true],
  ["查找今天更新的《预约系统发布说明》", false],
  ["本周《日程》", false],
  ["明天《项目发布》会议几点开始？", true],
  ["查看今天的预约系统说明", false],
  ["2026-10-02 meeting minutes", false],
])("route %s without taking a document title as intent", (text, expected) => {
  const range = dateQuery(
    text,
    new Date("2026-10-28T02:00:00Z"),
    "Asia/Shanghai",
  );
  expect(range && isCalendarIntent(text, range.terms)).toBe(expected);
});
