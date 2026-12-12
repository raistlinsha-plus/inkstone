// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Answer from "../Answer";
import { capturePassage, literalPassage } from "./passageSelection";
import { replaceRange } from "./answerRevision";

afterEach(cleanup);

function locate(
  source: string,
  setRange: (root: Element, range: Range) => void,
) {
  const { container } = render(
    <Answer text={source} sources={[]} onOpen={vi.fn()} />,
  );
  const root = container.querySelector(".answer-text")!;
  const range = document.createRange();
  setRange(root, range);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return capturePassage(root, source);
}

it("uses only visible text and consumes balanced markers across plain and bold runs", () => {
  const source = "## 标题\n\n甲方案为 **120人**，乙为 **80人**。";
  const picked = locate(source, (root, r) => {
    const p = root.querySelector("p")!;
    r.setStart(p.firstChild!, 0);
    r.setEndAfter(p.querySelector("strong")!);
  });
  expect(picked.text).toBe("甲方案为 120人");
  expect(replaceRange(source, picked.range!, "甲方一百二十人")).toBe(
    "## 标题\n\n甲方一百二十人，乙为 **80人**。",
  );
});

it("preserves the specific occurrence, Unicode offsets and formatting around a label", () => {
  const source =
    "😀 **审阅**\r\n\r\n😀 [**审阅**](https://example.invalid/path)";
  const picked = locate(source, (root, r) =>
    r.selectNodeContents(root.querySelector("a strong")!),
  );
  expect(picked.text).toBe("审阅");
  expect(replaceRange(source, picked.range!, literalPassage("稿]"))).toBe(
    "😀 **审阅**\r\n\r\n😀 [**稿\\]**](https://example.invalid/path)",
  );
});

it("resolves a partial selection after a surrogate pair", () => {
  const source = "甲😀乙甲😀乙";
  const picked = locate(source, (root, r) => {
    const node = root.querySelector("[data-md-text]")!.firstChild!;
    r.setStart(node, 5);
    r.setEnd(node, 8);
  });
  expect(picked.text).toBe("😀乙");
  expect(replaceRange(source, picked.range!, "新")).toBe("甲😀乙甲新");
});

it("preserves hidden comments across selections while mapping text on either side", () => {
  const source = "甲 **<!-- 内部 -->乙** 丙";
  const overlap = locate(source, (root, r) => {
    r.setStart(root.querySelector("strong [data-md-text]")!.firstChild!, 0);
    r.setEndAfter(root.querySelector("p")!.lastChild!);
  });
  expect(overlap.text).toBe("乙 丙");
  expect(overlap.range).toBeUndefined();
  const local = locate(source, (root, r) => {
    r.selectNodeContents(root.querySelector("strong [data-md-text]")!);
  });
  expect(replaceRange(source, local.range!, "新")).toBe("甲 **<!-- 内部 -->新** 丙");
});

it.each([
  ["甲<!-- 内部 -->乙", "p > span:first-child", "p > span:last-child", 1],
  ["甲 **乙丙** 丁", "p > span", "strong span", 1],
  ["| 甲 | 乙 |\n|---|---|", "th span", "th:nth-child(2) span", 1],
  ["甲 [乙](https://example.invalid) 丙", "p > span", "a span", 1],
  ["[甲][]\n\n[甲]: /地址", "a span", "a span", 1],
])(
  "asks for an explicit passage for an unsafe range in %s",
  (source, start, end, length) => {
    const picked = locate(String(source), (root, r) => {
      r.setStart(root.querySelector(String(start))!.firstChild!, 0);
      r.setEnd(root.querySelector(String(end))!.firstChild!, Number(length));
    });
    expect(picked.text).toBeTruthy();
    expect(picked.range).toBeUndefined();
  },
);
