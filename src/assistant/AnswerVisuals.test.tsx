// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { AnswerVisuals } from "./AnswerVisuals";
import { answerVisuals } from "./answerVisual";
afterEach(cleanup);
const table =
  "| 项目 | 甲 | 乙 |\n|---|---|---|\n|一|原文 [1]|明日|\n|二|延后|待定|";
it("keeps matrix axes, comparison headings and citations", () => {
  const text =
    "## 优先级矩阵\n" +
    table +
    "\n\n## 架构分层\n" +
    table +
    "\n\n## 对比\n" +
    table;
  expect(answerVisuals("分析", text).map((x) => x.kind)).toEqual([
    "matrix",
    "layers",
    "compare",
  ]);
  const open = vi.fn();
  const { container } = render(
    <AnswerVisuals
      question="优先级矩阵"
      text={table}
      citations={[true]}
      open={open}
    />,
  );
  expect(container.querySelectorAll("article")).toHaveLength(4);
  fireEvent.click(screen.getByText("[1]"));
  expect(open).toHaveBeenCalledWith(0, expect.anything());
});
it("shares local branch choices with the keyboard-accessible enlarged view", () => {
  const { container } = render(
    <AnswerVisuals
      question="分支选择"
      text={table}
      citations={[]}
      open={vi.fn()}
    />,
  );
  fireEvent.click(screen.getAllByRole("button", { name: "甲" })[0]);
  expect(container.querySelector("footer")?.textContent).toContain("原文");
  fireEvent.click(screen.getByRole("button", { name: "预览" }));
  const modal = within(screen.getByRole("dialog"));
  fireEvent.click(modal.getAllByRole("button", { name: "乙" })[1]);
  expect(modal.getByText("原文 [1] → 待定")).toBeTruthy();
  fireEvent.click(modal.getByRole("button", { name: "关闭" }));
  expect(container.querySelector("footer")?.textContent).toContain("仅预览");
  expect(container.querySelector("footer")?.textContent).toContain(
    "原文 [1] → 待定",
  );
});
it("keeps code, html, links, unsupported structures and prose alone", () => {
  for (const answer of [
    "```md\n" + table + "\n```",
    table.replace("待定", "<img src=x>"),
    table.replace("待定", "[link](https://invalid.test)"),
    "1. first\n2. second",
    table.replace("待定", "x".repeat(321)),
  ]) {
    expect(answerVisuals("对比", answer)).toEqual([]);
  }
  expect(answerVisuals("流程", "1. first\n2. second")[0].kind).toBe("steps");
  expect(answerVisuals("纯文本对比", table)).toEqual([]);
});
it("leaves code and escaped references alone and preserves first-column units", () => {
  expect(answerVisuals("比较", table.replace("[1]", "`[1]`"))).toEqual([]);
  expect(answerVisuals("比较", table.replace("[1]", "\\[1\\]"))).toEqual([]);
  const { container } = render(
    <AnswerVisuals
      question="比较"
      text={table.replace("[1]", "[01]").replace("项目", "金额（万元）")}
      citations={[true]}
      open={vi.fn()}
    />,
  );
  expect(container.textContent).toContain("金额（万元）");
  expect(container.querySelector(".av-ref")).toBeNull();
});
