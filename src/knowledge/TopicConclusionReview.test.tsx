// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "../i18n";
import { TopicConclusionReview } from "./TopicConclusionReview";

afterEach(() => {
  cleanup();
  localStorage.clear();
});
test("reopening review restores only available selections and sends their keys", () => {
  setLanguagePreference("zh-CN");
  const ref = {
    documentId: "doc",
    title: "手册.md",
    path: "手册.md",
    startLine: 2,
    endLine: 2,
    quote: "72 小时",
    hash: "revision",
  };
  const items = [
    {
      key: "a",
      before: { ...ref, quote: "48 小时" },
      after: ref,
      available: true,
    },
    {
      key: "b",
      before: { ...ref, quote: "旧例外" },
      after: null,
      available: true,
    },
    {
      key: "c",
      before: { ...ref, quote: "过期条款" },
      after: null,
      available: false,
    },
  ];
  const onPublish = vi.fn();
  const props = { draftKey: "review-key", items, disabled: false, onPublish };
  const first = render(<TopicConclusionReview {...props} />);
  let boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
  expect(boxes[2].disabled).toBe(true);
  fireEvent.click(boxes[0]);
  first.unmount();
  render(<TopicConclusionReview {...props} />);
  boxes = screen.getAllByRole<HTMLInputElement>("checkbox");
  expect(boxes.map((b) => b.checked)).toEqual([true, false, false]);
  fireEvent.click(screen.getByRole("button", { name: /发布所选结论/ }));
  expect(onPublish).toHaveBeenCalledWith(["a"]);
});
