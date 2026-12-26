// @vitest-environment jsdom
import { beforeEach, afterEach, test, expect, vi } from "vitest";
import { fireEvent, render, cleanup, screen } from "@testing-library/react";
import TrialSet, { questions, position } from "./TrialSet";
import { chunkApi } from "./chunkApi";
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
test("question parsing and rank are literal, case insensitive and deduplicated", () => {
  expect(questions("a | AB\r\n a | AB\n\n b")).toEqual([
    { q: "a", expected: "AB" },
    { q: "b", expected: "" },
  ]);
  const hit = { index: 0, startLine: 1, endLine: 1, quote: "ab" };
  expect(position([hit], "AB")).toBe(1);
  expect(position([hit], "other")).toBe(0);
});
test("local trial compares preview results without applying and saves only the chosen note’s prompts", async () => {
  const plan = vi
    .spyOn(chunkApi, "plan")
    .mockResolvedValue({
      token: "",
      changed: 0,
      documents: [
        {
          currentHits: [],
          proposedHits: [{ quote: "FOO", index: 0, startLine: 2, endLine: 3 }],
          before: 1,
          after: 2,
          reusedVectors: 0,
        } as never,
      ],
    });
  const apply = vi.spyOn(chunkApi, "apply");
  const view = (root: string) => (
    <TrialSet
      key={root}
      root={root}
      path="same.md"
      recipe="section"
      limit={800}
      disabled={false}
    />
  );
  const ui = render(view("A"));
  const input = () =>
    screen.getByLabelText("试搜问题集") as HTMLTextAreaElement;
  fireEvent.change(input(), { target: { value: "hi | foo\nask" } });
  fireEvent.click(screen.getByText("保存问题集"));
  fireEvent.click(screen.getByText("本机对比"));
  await screen.findByText(/预期短语命中 0\/1 → 1\/1/);
  expect(plan).toHaveBeenCalledTimes(2);
  expect(apply).not.toHaveBeenCalled();
  ui.rerender(view("B"));
  expect(input().value).toBe("");
  ui.rerender(view("A"));
  expect(input().value).toBe("hi | foo\nask");
  fireEvent.click(screen.getByText("清除问题集"));
  expect(localStorage.length).toBe(0);
});

test("paste either separator into the same test set; unscored questions stay separate", () => {
  expect(questions("哪天验收｜周五\n另一个问题 | 周六\n待核对")).toEqual([
    {q:"哪天验收",expected:"周五"}, {q:"另一个问题",expected:"周六"}, {q:"待核对",expected:""}
  ]);
});
