// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { vi, afterEach, beforeEach, expect, test } from "vitest";
import { setLanguagePreference } from "../i18n";
import Overview from "./Overview";
import { filters, type Filter } from "./state";
import type { SpaceDocument } from "./chunkApi";

function note(n: number, fields: Partial<SpaceDocument> = {}): SpaceDocument {
  return {
    title: "Note " + n,
    path: n + ".md",
    included: true,
    keywordState: "ready",
    vectorState: "ready",
    strategy: "auto",
    chunkCount: 1,
    vectorCount: 1,
    excludedCount: 0,
    canUndo: false,
    ...fields,
  };
}
const button = (name: RegExp) => screen.getByRole("button", { name });
function show(documents: SpaceDocument[], readOnly = false) {
  const onFilter = vi.fn(),
    onDoc = vi.fn(),
    onRules = vi.fn(),
    onTest = vi.fn();
  render(
    <Overview
      snapshot={{ checkedAt: 1700000000, embeddingProfile: "p", documents }}
      readOnly={readOnly}
      onIndex={vi.fn()}
      {...{ onFilter, onDoc, onRules, onTest }}
    />,
  );
  return {
    onDoc,
    onRules,
    onTest,
    check(name: RegExp, filter: Filter, count: number) {
      fireEvent.click(button(name));
      expect(onFilter).toHaveBeenLastCalledWith(filter);
      expect(documents.filter(filters[filter])).toHaveLength(count);
    },
  };
}
beforeEach(() => setLanguagePreference("zh-CN"));
afterEach(() => {
  cleanup();
  setLanguagePreference("zh-CN");
});

test("document cards and gap detail open matching filters while stored vectors count chunks", () => {
  const documents = Array.from({ length: 484 }, (_, i) => {
    if (i >= 430)
      return note(i, {
        included: false,
        keywordState: "excluded",
        vectorState: "excluded",
        chunkCount: 0,
        vectorCount: 0,
      });
    if (i === 429) return note(i, { chunkCount: 0, vectorCount: 0 });
    if (i >= 227)
      return note(i, {
        vectorState: "missing",
        chunkCount: i === 227 ? 176 : 25,
        vectorCount: 0,
      });
    return note(i, { chunkCount: 7, vectorCount: 7 });
  });
  const { check, onDoc, onRules, onTest } = show(documents);
  check(/空间文档 484，54 篇默认跳过/, "all", 484);
  check(/纳入索引 430，429 篇有切片/, "included", 430);
  check(/关键词可查 429，55 篇未覆盖/, "searchable", 429);
  check(/向量可用 227，按当前模型/, "semantic", 227);
  check(/55 篇未被关键词检索覆盖/, "uncovered", 55);
  expect(screen.getByText("54 篇默认跳过 · 1 篇暂无切片")).toBeTruthy();
  check(/索引切片 6790/, "included", 430);
  check(/已存向量.*1,589 片/, "vectors", 227);
  expect(screen.getByText("5,201 片")).toBeTruthy();
  check(/仅关键词文档 · 202/, "keyword", 202);
  fireEvent.click(button(/试切与预览/));
  expect(onRules).toHaveBeenCalledOnce();
  fireEvent.click(button(/试问这个空间/));
  expect(onTest).toHaveBeenCalledOnce();
  fireEvent.click(button(/Note 227/));
  expect(onDoc).toHaveBeenCalledWith("227.md");
});
test("pending, partial, old-model, disabled and conflicting records never inflate current vector coverage", () => {
  const { check } = show([
    note(1),
    note(2, { vectorState: "profile_changed" }),
    note(3, { vectorState: "disabled" }),
    note(4, { keywordState: "stale", vectorCount: 0 }),
    note(5, { strategy: "conflict" }),
    note(6, { chunkCount: 2, vectorCount: 1 }),
    note(7, { vectorCount: 0, chunkCount: 0 }),
    note(8, { vectorState: "missing", vectorCount: 0 }),
  ]);
  check(/关键词可查 5/, "searchable", 5);
  check(/向量可用 1/, "semantic", 1);
  check(/3 篇未被关键词检索覆盖/, "uncovered", 3);
  check(/仅关键词文档 · 1/, "keyword", 1);
  expect(screen.getByText("1 篇暂无切片 · 2 篇索引未就绪")).toBeTruthy();
});
test("empty and read-only views do not offer false readiness or index edits", () => {
  setLanguagePreference("en");
  show([], true);
  expect(screen.getByText(/This space is empty/)).toBeTruthy();
  expect(
    screen.queryByRole("button", {
      name: /Sources and search|Test a question/,
    }),
  ).toBeNull();
  expect(
    screen.queryByText("All documents are searchable by keyword"),
  ).toBeNull();
});
test("English keyword-only space reports no gaps with model off", () => {
  setLanguagePreference("en");
  const { check } = show(
    [note(1, { vectorState: "disabled", vectorCount: 0 })],
    true,
  );
  expect(screen.queryByRole("button", { name: "Test a question" })).toBeNull();
  check(/Keyword ready 1/, "searchable", 1);
  check(/Vector ready 0/, "semantic", 0);
  expect(
    screen.getByText("All documents are searchable by keyword"),
  ).toBeTruthy();
  expect(screen.getByText(/Keyword search works without/)).toBeTruthy();
});
