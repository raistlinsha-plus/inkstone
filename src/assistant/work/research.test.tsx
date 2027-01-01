// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "../../i18n";
import { chatSources, pageAt, mergePassages, answerEntries } from "./research";
import { type WorkAttachment, workApi } from "./api";
import { EvidenceDialog } from "./WorkEvidence";
import WorkComposer from "./WorkComposer";
import { blankDraft, type WorkController } from "./useWork";

const sources = {
  root: "space",
  name: "知识",
  documents: () => [],
  sameSpace: () => true,
  services: {
    embedding: "local",
    embeddingModel: "e",
    rerank: "",
    rerankModel: "",
  },
};
const item = {
  id: 43,
  title: "同名",
  path: "file.md",
  documentId: "id",
  hash: "a".repeat(64),
  startLine: 21,
  endLine: 21,
  text: "不要发送",
  score: 1,
  heading: "",
};
beforeEach(() => setLanguagePreference("zh-CN"));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("only checked sources of the chosen answer are sent alongside the editable passage", async () => {
  const references = chatSources(
    [item, undefined, { ...item, id: 55, text: "采纳片段" }],
    { root: "space", project: "p", document: () => item.path },
  );
  const draft = {
    ...blankDraft(),
    context: "第二版",
    references,
    goal: "核实",
  };
  const work = {
    draft: { current: draft },
    setStarting: vi.fn(),
    starting: false,
  } as unknown as WorkController;
  const create = vi.spyOn(workApi, "create").mockRejectedValue("stop here");
  render(
    <WorkComposer
      work={work}
      sources={sources}
      configure={() => {}}
      model={{ name: "chat", address: "local", model: "chat" }}
    />,
  );
  fireEvent.change(screen.getByLabelText("参考资料"), {
    target: { value: "编辑过的第二版" },
  });
  fireEvent.click(screen.getByLabelText("[3] 同名"));
  fireEvent.click(screen.getByRole("button", { name: "开始工作" }));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  const input = create.mock.calls[0][0];
  expect(input.context).toBe("编辑过的第二版");
  expect(input.research?.attachments).toHaveLength(1);
  expect(input.research?.attachments[0]).toMatchObject({
    text: "采纳片段",
    root: "space",
    line: 21,
    documentId: "id",
  });
  expect(JSON.stringify(input)).not.toContain("不要发送");
  expect(input.research?.space).toBeUndefined();
  expect(input.research?.services).toBeUndefined();
});

test("ebook source deduplicates a selection and a highlight but preserves the same text in another chapter", () => {
  const a: WorkAttachment = {
    label: "书",
    bookId: "book",
    chapter: 2,
    paragraph: 5,
    text: "原文",
  };
  const entry = { attachment: a, checked: true };
  const list = mergePassages(
    [entry],
    [entry, { ...entry, attachment: { ...a, chapter: 3 } }],
  );
  expect(list).toHaveLength(2);
  expect(pageAt("## 第 12 页\n摘录\n## Page 18 · OCR\n")).toBe(18);
  expect(
    answerEntries([
      { id: 4, label: "书", quotes: [{ line: 1, text: "摘录" }] },
    ])[3]?.id,
  ).toBe(4);
});

test("changed files with the same name display the original snapshot without showing new text", async () => {
  vi.spyOn(workApi, "document").mockResolvedValue({
    path: item.path,
    content: "B 同名资料",
    hash: "other",
    draft: null,
    missing: false,
  });
  render(
    <EvidenceDialog
      workspace={sources}
      source={{
        id: 1,
        label: "同名",
        version: "abc",
        path: item.path,
        root: "space",
        quotes: [{ line: 1, text: "A 快照" }],
      }}
      close={() => {}}
    />,
  );
  fireEvent.click(screen.getByText("定位原文并显示上下文"));
  await screen.findByText(/原文已变动/);
  expect(screen.getByText("A 快照")).toBeTruthy();
  expect(screen.queryByText("B 同名资料")).toBeNull();
});
