// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import BriefWorkbench from "./BriefWorkbench";
import {
  draftKey,
  latestDraft,
  prunePurgedDrafts,
  storeDraft,
  reviewKey,
  selectedParagraphs,
} from "./briefDraft";
import type { BriefDocument, BriefJob, BriefRange } from "./briefTypes";
import type { BriefReview, WriteReceipt } from "./briefWriteTypes";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
const doc = (id: string, title: string) => ({
  id,
  title,
  path: title + ".md",
  projectId: "p",
  status: "ready" as const,
  source: "local",
  opened: 0,
  updated: 0,
});
const library = {
  documents: [
    doc("target", "试点简报"),
    doc("src", "周报"),
    doc("copy", "周报"),
    doc("tasks", "任务清单"),
  ],
  projects: [{ id: "p", title: "试点" }],
  pendingImports: [],
};
const row = (id: string, text: string, startLine: number): BriefRange => ({
  id,
  text,
  startLine,
  endLine: startLine,
  heading: "项目进展",
});
const first = row("p1", "验收暂定 10 日。", 3);
const second = row("p2", "正在准备演示环境。", 5);
const note: BriefDocument = {
  title: "试点简报",
  documentId: "target",
  hash: "h0",
  paragraphs: [first, second],
  excerpts: [],
  lineCount: 5,
};
const report = {
  ...row("later", "验收改到 11 日。", 301),
  documentId: "src",
  hash: "h1",
  title: "周报",
  lineCount: 307,
};
const source = { ...report, excerpts: [row("intro", "背景", 1), report] };
const job: BriefJob = {
  id: "run",
  targetId: "target",
  targetTitle: "试点简报",
  targetHash: "h0",
  projectId: "p",
  brief: "核对验收日期",
  topic: null,
  topicTitle: null,
  excludedTarget: false,
  omittedQuotes: 0,
  english: false,
  model: "Test",
  recipient: "https://example.invalid",
  attempts: 0,
  requestId: null,
  status: "ready",
  paragraphs: note.paragraphs,
  reports: [report],
  suggestions: [],
  unresolved: [],
  staleSources: false,
};
const reviewed: BriefJob = {
  ...job,
  status: "review",
  attempts: 1,
  unresolved: ["责任人待核对"],
  suggestions: [
    {
      paragraphId: first.id,
      replacement: "验收改到 11 日。",
      evidence: [{ ...report, quote: report.text }],
    },
    {
      paragraphId: second.id,
      replacement: "已准备演示环境。",
      evidence: [{ ...report, quote: "已准备演示环境。" }],
    },
  ],
};
const written: WriteReceipt = {
  id: "receipt",
  jobId: job.id,
  documentId: "target",
  documentTitle: note.title,
  status: "applied",
  kind: "note",
  changes: [{ paragraphId: "p1", before: first.text, after: report.text }],
};
const mock = vi.mocked(invoke);
const calls = (name: string) => mock.mock.calls.filter(([cmd]) => cmd === name);
function host(existing?: BriefJob) {
  const store = {
    job: existing,
    reader: source,
    purged: [] as string[],
    check: {
      targetHash: note.hash,
      conflicts: [],
      receipts: [],
    } as BriefReview,
    paused: false,
  };
  let cancel: () => void;
  mock.mockImplementation(async (cmd, args) => {
    const a = args as Record<string, string>;
    switch (cmd) {
      case "brief_jobs":
        return store.job ? [store.job] : [];
      case "brief_purged_documents":
        return store.purged;
      case "library_list":
        return library;
      case "library_layout":
        return { locations: { target: "试点", src: "本周", copy: "上周" } };
      case "brief_document":
        return a.documentId === "target" ? note : store.reader;
      case "wiki_topics":
        return [{ id: "topic", title: "计划", revision: 2, stale: false }];
      case "brief_plan":
        return (store.job = job);
      case "brief_generate":
        if (store.paused)
          return new Promise((resolve) => {
            cancel = () =>
              resolve((store.job = { ...job, status: "stopped", attempts: 1 }));
          });
        return (store.job = reviewed);
      case "cancel_chat":
        cancel();
        return;
      case "brief_job":
        return store.job;
      case "brief_review":
        return store.check;
      case "brief_receipts":
        return store.check.receipts;
      case "brief_apply":
        store.check = { ...store.check, receipts: [written] };
        return written;
      case "brief_undo":
        return { ...written, status: "undone" };
      case "brief_forget":
        store.job = undefined;
        return;
      default:
        throw Error("Unexpected " + cmd);
    }
  });
  return store;
}
function mount(libraryId?: string) {
  const props = {
    library,
    libraryId,
    projectId: "p",
    targetId: "target",
    selection: "验收暂定",
    initialBrief: job.brief,
    initialSources: { projectId: "p", documentIds: ["target", "src"] },
    onRefresh: vi.fn(async () => {}),
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onBusyChange: vi.fn(),
  };
  return { ...props, ...render(<BriefWorkbench {...props} />) };
}
async function resume() {
  const history = await screen.findByLabelText("本机更新记录");
  fireEvent.change(history, { target: { value: "run" } });
}
it("preselects only unique passages, including multiple adjacent complete paragraphs", () => {
  expect(selectedParagraphs(note, "验收")).toEqual(["p1"]);
  expect(selectedParagraphs(note, first.text + "\n\n" + second.text)).toEqual([
    "p1",
    "p2",
  ]);
  expect(
    selectedParagraphs(
      { ...note, paragraphs: [first, { ...first, id: "repeat" }] },
      "验收",
    ),
  ).toEqual([]);
});
it("previews the later excerpt without sending, applies just one selection once, and undoes after reopening", async () => {
  host();
  const ui = mount();
  const excerpt = await screen.findByLabelText("更换节选 · 周报");
  fireEvent.change(excerpt, { target: { value: "later" } });
  fireEvent.click(await screen.findByLabelText(/正在准备演示环境/));
  fireEvent.click(screen.getByRole("button", { name: "发送前核对" }));
  const send = await screen.findByText("确认发送并生成建议");
  expect(calls("brief_generate")).toHaveLength(0);
  expect(calls("brief_plan")[0][1]).toMatchObject({
    input: {
      targetId: "target",
      paragraphIds: ["p1", "p2"],
      documents: [{ documentId: "src", hash: "h1", excerptId: "later" }],
    },
  });
  expect(screen.getByText(/第 1–300 行/)).toBeTruthy();
  fireEvent.click(send);
  await screen.findByText("责任人待核对");
  const changes = screen.getAllByRole("checkbox");
  expect((changes[0] as HTMLInputElement).checked).toBe(false);
  fireEvent.click(changes[0]);
  const apply = screen.getByText("应用所选 1 段");
  fireEvent.click(apply);
  fireEvent.click(apply);
  await screen.findByText("另 1 段保留原文");
  expect(calls("brief_apply")).toHaveLength(1);
  expect(calls("brief_apply")[0][1]).toEqual({
    jobId: job.id,
    expectedHash: note.hash,
    changes: [{ paragraphId: "p1", replacement: report.text }],
  });
  expect(ui.onRefresh).toHaveBeenCalledWith(written);
  ui.unmount();
  const reopened = mount();
  await resume();
  fireEvent.click(await screen.findByText("撤销这次正文修改"));
  expect(calls("brief_undo")).toHaveLength(0);
  fireEvent.click(screen.getByText("确认撤销"));
  await screen.findByText("已撤销正文修改");
  expect(reopened.onRefresh).toHaveBeenCalledTimes(1);
  expect(calls("brief_generate")).toHaveLength(1);
});
it("preserves a preparation without quotes or originals and requires re-selection of an obsolete topic", async () => {
  host();
  const ui = mount();
  fireEvent.change(await screen.findByLabelText("更换节选 · 周报"), {
    target: { value: "later" },
  });
  fireEvent.change(screen.getByLabelText("本次要求"), {
    target: { value: "明天核对" },
  });
  const stored = localStorage.getItem(localStorage.key(0)!)!;
  expect(stored).toContain("later");
  expect(stored).not.toContain(report.text);
  expect(stored).not.toContain(first.text);
  ui.unmount();
  mount();
  fireEvent.click(screen.getByText("继续上次"));
  await waitFor(() =>
    expect(
      (screen.getByLabelText("更换节选 · 周报") as HTMLSelectElement).value,
    ).toBe("later"),
  );
  expect((screen.getByLabelText("本次要求") as HTMLTextAreaElement).value).toBe(
    "明天核对",
  );
  cleanup();
  render(
    <BriefWorkbench
      projectId="p"
      library={library}
      targetId="target"
      selection="验收"
      initialBrief="新要求"
      initialSources={{
        projectId: "p",
        topic: { pageId: "topic", revision: 1 },
      }}
      onRefresh={async () => {}}
      onOpen={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await screen.findByText("计划 · v2");
  expect((screen.getByText("发送前核对") as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(calls("brief_generate")).toHaveLength(0);
});
it("reopens checked review, requires renewed consent after a conflict and preserves the new draft", async () => {
  const store = host(reviewed);
  const ui = mount();
  await resume();
  const choices = await screen.findAllByRole("checkbox", { name: /项目进展/ });
  fireEvent.click(choices[0]);
  fireEvent.click(choices[1]);
  ui.unmount();
  mount();
  await resume();
  const apply = await screen.findByText("应用所选 2 段");
  store.check = {
    targetHash: "changed",
    conflicts: [{ paragraphId: "p1", current: "验收暂缓。" }],
    receipts: [],
  };
  fireEvent.click(apply);
  await screen.findByText("验收暂缓。");
  expect(calls("brief_apply")).toHaveLength(0);
  expect(
    (screen.getAllByRole("checkbox")[0] as HTMLInputElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByText("应用所选 1 段"));
  await waitFor(() =>
    expect(calls("brief_apply")[0][1]).toMatchObject({
      expectedHash: "changed",
      changes: [{ paragraphId: "p2", replacement: "已准备演示环境。" }],
    }),
  );
});
it("unchecks edits, keeps quotes local, and returns to review before closing the workspace", async () => {
  host(reviewed);
  const ui = mount();
  await resume();
  const changes = await screen.findAllByRole("checkbox", { name: /项目进展/ });
  fireEvent.click(changes[0]);
  fireEvent.click(screen.getAllByText("调整措辞")[0]);
  const modal = within(screen.getByRole("dialog", { name: "调整措辞" }));
  fireEvent.change(modal.getByRole("textbox"), {
    target: { value: "验收调整至 11 日。" },
  });
  expect((modal.getByText("保存措辞") as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(modal.getByRole("checkbox"));
  fireEvent.click(modal.getByText("保存措辞"));
  expect((changes[0] as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getAllByText(/依据 ·/)[0]);
  fireEvent.click(screen.getAllByText(report.text)[0]);
  expect(screen.getByRole("dialog", { name: "原句与上下文" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(ui.onClose).not.toHaveBeenCalled();
  expect(calls("brief_generate")).toHaveLength(0);
});
it("requires an explicit stop and cancels only the active request", async () => {
  const store = host(job);
  store.paused = true;
  const ui = mount();
  await resume();
  fireEvent.click(await screen.findByText("确认发送并生成建议"));
  await screen.findByText("停止生成");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(calls("cancel_chat")).toHaveLength(0);
  fireEvent.click(screen.getByText("确认停止"));
  await screen.findByText("重新发送 · 1 次请求");
  expect(calls("cancel_chat")[0][1]).toEqual({
    requestId: (calls("brief_generate")[0][1] as { requestId: string })
      .requestId,
  });
  expect(ui.onClose).not.toHaveBeenCalled();
});
it("redacts revoked evidence on return and prevents writes", async () => {
  const store = host(reviewed);
  mount();
  await resume();
  fireEvent.click(
    (await screen.findAllByRole("checkbox", { name: /项目进展/ }))[0],
  );
  store.job = {
    ...reviewed,
    staleSources: true,
    suggestions: [],
    reports: [],
    unresolved: [],
  };
  fireEvent.focus(window);
  await screen.findByText(/原依据已隐藏/);
  expect(screen.queryByText(report.text)).toBeNull();
  expect(calls("brief_apply")).toHaveLength(0);
});
it("verifies source identity and displays lines outside the excerpt only as unsent local context; Escape restores the exact quote", async () => {
  const state = host(reviewed);
  state.reader = {
    ...source,
    excerpts: [
      row("earlier", "有一条限定语。", 300),
      report,
      row("next", "下周再复核。", 302),
    ],
  };
  const ui = mount();
  await resume();
  const changes = await screen.findAllByRole("checkbox", { name: /项目进展/ });
  fireEvent.click(changes[0]);
  fireEvent.click(screen.getAllByText(/依据 ·/)[0]);
  const trigger = screen.getAllByText(report.text)[0].closest("button")!;
  fireEvent.click(trigger);
  const modal = within(screen.getByRole("dialog", { name: "原句与上下文" }));
  expect((await modal.findByText(report.text)).tagName).toBe("MARK");
  expect(modal.getAllByText("未发送")).toHaveLength(2);
  expect(modal.getByText("301")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect((changes[0] as HTMLInputElement).checked).toBe(true);
  expect(ui.onClose).not.toHaveBeenCalled();
  expect(calls("brief_generate")).toHaveLength(0);
});
it("clears a stale quote and disables the review when the source hash changed after opening", async () => {
  const state = host(reviewed);
  mount();
  await resume();
  await screen.findByText("责任人待核对");
  state.reader = { ...source, hash: "changed" };
  fireEvent.click(screen.getAllByText(/依据 ·/)[0]);
  fireEvent.click(screen.getAllByText(report.text)[0]);
  await screen.findByText(/原依据已隐藏/);
  expect(screen.queryByText(report.text)).toBeNull();
  expect(screen.queryByText(/应用所选/)).toBeNull();
  expect(calls("brief_generate")).toHaveLength(0);
});
it("confines a pinned topic to its verified published quotes, without resolving the full document", async () => {
  host({
    ...reviewed,
    topic: { pageId: "t", revision: 2 },
    topicTitle: "评审",
  });
  mount();
  await resume();
  await screen.findByText("责任人待核对");
  const count = calls("brief_document").length;
  fireEvent.click(screen.getAllByText(/依据 ·/)[0]);
  fireEvent.click(screen.getAllByText(report.text)[0]);
  const modal = within(screen.getByRole("dialog", { name: "原句与上下文" }));
  await modal.findByText(/评审 · v2/);
  expect(calls("brief_document")).toHaveLength(count);
});
it("clears only the deleted job's derived preparations, including other entries, retaining independent and other-library drafts", async () => {
  host(reviewed);
  const independent = mount("A");
  fireEvent.change(await screen.findByLabelText("本次要求"), {
    target: { value: "独立准备" },
  });
  await resume();
  fireEvent.click(await screen.findByText("重新选材"));
  fireEvent.change(await screen.findByLabelText("本次要求"), {
    target: { value: "私有要求" },
  });
  const derivedKey = draftKey(independent, reviewed.id);
  expect(localStorage.getItem(derivedKey)).toContain("私有要求");
  const otherEntry = draftKey(
    { ...independent, conversationId: "sibling" },
    reviewed.id,
  );
  localStorage.setItem(otherEntry, localStorage.getItem(derivedKey)!);
  const otherLibrary = draftKey(
    { ...independent, libraryId: "B" },
    reviewed.id,
  );
  localStorage.setItem(otherLibrary, localStorage.getItem(derivedKey)!);
  localStorage.setItem(reviewKey(reviewed.id, "B"), "other review");
  independent.unmount();
  const reopened = mount("A");
  await resume();
  fireEvent.click(await screen.findByRole("button", { name: "清除记录" }));
  fireEvent.click(screen.getByText("确认清除"));
  await waitFor(() => expect(localStorage.getItem(derivedKey)).toBeNull());
  expect(localStorage.getItem(otherEntry)).toBeNull();
  expect(localStorage.getItem(otherLibrary)).toContain("私有要求");
  expect(localStorage.getItem(reviewKey(reviewed.id, "B"))).toBe(
    "other review",
  );
  expect(latestDraft(reopened)?.brief).toBe("独立准备");
});
it("cleans local preparations and review edits only for a completed deletion confirmed in this space and library", async () => {
  const state = host();
  const seed = {
    libraryId: "A",
    projectId: "p",
    targetId: "target",
    initialBrief: "",
  };
  const draft = {
    targetId: "target",
    targetHash: "hash",
    paragraphIds: ["p1"],
    documents: [],
    brief: "secret",
    references: { projectId: "p", ids: ["gone"] },
  };
  const main = draftKey(seed),
    other = reviewKey("other", "A"),
    unknown = reviewKey("skipped-by-history", "A"),
    elsewhere = reviewKey("gone", "B");
  for (const key of [main, reviewKey("gone", "A"), elsewhere])
    storeDraft(key, draft);
  storeDraft(other, {
    ...draft,
    references: { projectId: "q", ids: ["gone"] },
  });
  storeDraft(unknown, {
    ...draft,
    references: { projectId: "p", ids: ["missing"] },
  });
  state.purged = ["gone"];
  mount("A");
  await screen.findByLabelText("本次要求");
  expect(localStorage.getItem(main)).toBeNull();
  expect(localStorage.getItem(reviewKey("gone", "A"))).toBeNull();
  for (const key of [other, elsewhere, unknown])
    expect(localStorage.getItem(key)).toBeTruthy();
  expect(calls("brief_generate")).toHaveLength(0);
});
it("retains drafts on an incomplete catalogue, an unreadable purge list, or a note still in the trash", async () => {
  const seed = {
    libraryId: "A",
    projectId: "p",
    targetId: "target",
    initialBrief: "",
  };
  const key = reviewKey("job", "A");
  storeDraft(key, { references: { projectId: "p", ids: ["gone"] } });
  prunePurgedDrafts(seed, library, { ...library, documents: [] }, ["gone"]);
  expect(localStorage.getItem(key)).toBeTruthy();
  const trash = {
    ...library,
    documents: [
      ...library.documents,
      { ...doc("gone", "gone"), status: "trashed" as const },
    ],
  };
  prunePurgedDrafts(seed, trash, trash, ["gone"]);
  expect(localStorage.getItem(key)).toBeTruthy();
  const state = host();
  Object.defineProperty(state, "purged", {
    get() {
      throw Error("unavailable");
    },
  });
  mount("A");
  await screen.findByLabelText("本次要求");
  expect(localStorage.getItem(key)).toBeTruthy();
});

it("distinguishes rejected changes from no changes, and focuses the issue", async () => {
  host({ ...reviewed, suggestions: [], unresolved: ["改期日期需要确认"] });
  mount();
  await resume();
  fireEvent.click(await screen.findByText("查看待核对项"));
  expect(document.activeElement?.textContent).toContain("改期日期需要确认");
  expect(screen.queryByText(/没有找到需要更新/)).toBeNull();
  expect(calls("brief_apply")).toHaveLength(0);
});
