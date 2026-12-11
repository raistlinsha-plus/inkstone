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
import BriefImpact from "./BriefImpact";
import WikiPanel from "../knowledge/WikiPanel";
import { freshDraft } from "./briefDraft";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("../preview/Markdown", () => ({ default: () => null }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
const doc = (id: string, title: string) => ({
  id,
  projectId: "p",
  title,
  path: title + ".md",
  source: "local",
  status: "ready" as const,
  opened: 1,
  updated: 1,
});
const target = doc("brief", "栖湾试点简报");
const source = doc("weekly", "实施周报");
const library = {
  projects: [{ id: "p", title: "工作" }],
  documents: [target, source],
  pendingImports: [],
};
const setup = () => ({
  projectId: "p",
  note: target,
  library,
  hash: "h0",
  dirty: false,
  suspended: false,
  onTopic: vi.fn(),
  onPrepare: vi.fn(),
  onOpen: vi.fn(),
});
const evidence = {
  documentId: "weekly",
  title: "实施周报",
  folder: "第二期",
  hash: "h1",
  priorLine: 105,
  line: 105,
  state: "compare",
  excerptId: "s4",
  text: "清单改到 14 日。",
};
const item = {
  token: "check-v1",
  targetId: "brief",
  targetHash: "h0",
  targetTitle: target.title,
  targetFolder: "项目",
  paragraph: {
    id: "p15",
    heading: "清单",
    startLine: 15,
    endLine: 15,
    text: "清单截止日是 11 日。",
  },
  sources: [evidence],
  topic: null,
  canKeep: true,
};
async function show() {
  const btn = await screen.findByRole("button", { name: "查看变化" });
  btn.focus();
  fireEvent.click(btn);
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByText("当前来源");
  return { dialog, btn };
}
it("opens only a local check, then pins the exact target and late excerpt for fresh review", async () => {
  vi.mocked(invoke).mockResolvedValue([item]);
  const props = setup();
  render(<BriefImpact {...props} />);
  const { dialog } = await show();
  expect(dialog.getByText("第二期 / 实施周报 · 第 105 行")).toBeTruthy();
  expect(dialog.getByText(evidence.text)).toBeTruthy();
  expect(dialog.getByText(item.paragraph.text)).toBeTruthy();
  fireEvent.click(dialog.getByText("准备更新这段"));
  await waitFor(() => expect(props.onPrepare).toHaveBeenCalledTimes(1));
  const draft = freshDraft(props.onPrepare.mock.calls[0][0]);
  expect(draft).toMatchObject({
    targetId: "brief",
    targetHash: "h0",
    paragraphIds: ["p15"],
    documents: [{ documentId: "weekly", hash: "h1", excerptId: "s4" }],
  });
  expect(
    vi.mocked(invoke).mock.calls.every(([op]) => op === "brief_impacts"),
  ).toBe(true);
  expect(localStorage.length).toBe(0);
});
it("opens the affected brief from its changed source and never edits that source in place", async () => {
  vi.mocked(invoke).mockResolvedValue([item]);
  const props = { ...setup(), note: source, hash: "h1" };
  render(<BriefImpact {...props} />);
  const { dialog } = await show();
  expect(
    dialog.getByRole("heading", { name: /项目 \/ 栖湾试点简报/ }),
  ).toBeTruthy();
  fireEvent.click(dialog.getByText("打开简报"));
  await waitFor(() => expect(props.onOpen).toHaveBeenCalledWith(target));
  const next = await show();
  fireEvent.click(next.dialog.getByText("准备更新这段"));
  await waitFor(() =>
    expect(props.onPrepare).toHaveBeenCalledWith(
      expect.objectContaining({ targetId: "brief" }),
    ),
  );
});
it("compares a newly published topic only after the stale page has passed review", async () => {
  const topic = {
    pageId: "t",
    title: "发布进度",
    previous: 2,
    revision: 2,
    stale: true,
  };
  vi.mocked(invoke).mockResolvedValue([{ ...item, topic, canKeep: false }]);
  const props = setup();
  render(<BriefImpact {...props} />);
  const { dialog } = await show();
  expect(dialog.queryByText("准备更新这段")).toBeNull();
  expect(dialog.queryByText("已核对，保留原稿")).toBeNull();
  fireEvent.click(dialog.getByText("核对专题"));
  await waitFor(() => expect(props.onTopic).toHaveBeenCalledWith("t"));
  vi.mocked(invoke).mockResolvedValue([
    { ...item, topic: { ...topic, stale: false, revision: 3 } },
  ]);
  const next = await show();
  fireEvent.click(next.dialog.getByText("用新版核对这段"));
  await waitFor(() => expect(props.onPrepare).toHaveBeenCalledTimes(1));
  expect(freshDraft(props.onPrepare.mock.calls[0][0])).toMatchObject({
    documents: [],
    topic: { pageId: "t", revision: 3 },
  });
});
it("retains hand edits and prompts for manual selection when the quote cannot be found", async () => {
  vi.mocked(invoke).mockResolvedValue([
    {
      ...item,
      paragraph: null,
      canKeep: false,
      sources: [
        {
          ...evidence,
          text: null,
          line: null,
          state: "missing",
          excerptId: null,
        },
      ],
    },
  ]);
  const props = setup();
  render(<BriefImpact {...props} />);
  const { dialog } = await show();
  expect(dialog.getByText("请核对整篇简报")).toBeTruthy();
  expect(dialog.queryByText(item.paragraph.text)).toBeNull();
  fireEvent.click(dialog.getByText("重新选段与选材"));
  await waitFor(() => expect(props.onPrepare).toHaveBeenCalledTimes(1));
  expect(freshDraft(props.onPrepare.mock.calls[0][0])).toMatchObject({
    documents: [],
    paragraphIds: [],
  });
});
it("drops revoked text on the final check and refuses stale handoff", async () => {
  vi.mocked(invoke).mockResolvedValue([item]);
  const props = setup();
  render(<BriefImpact {...props} />);
  const { dialog } = await show();
  vi.mocked(invoke).mockResolvedValue([]);
  fireEvent.click(dialog.getByText("准备更新这段"));
  await dialog.findByText(/资料或简报已变化/);
  expect(dialog.queryByText(evidence.text)).toBeNull();
  expect(props.onPrepare).not.toHaveBeenCalled();
});
it("keeps deferral temporary, restores keyboard focus, and acknowledges a specific checked version only", async () => {
  let ack = false;
  vi.mocked(invoke).mockImplementation(async (op) => {
    if (op === "brief_keep_impact") ack = true;
    return ack ? [] : [item];
  });
  const props = setup();
  render(<BriefImpact {...props} />);
  const { btn } = await show();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(document.activeElement).toBe(btn);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("稍后核对"));
  expect(screen.getByText("1 处依据待核对")).toBeTruthy();
  expect(ack).toBe(false);
  const next = await show();
  fireEvent.click(next.dialog.getByText("已核对，保留原稿"));
  await next.dialog.findByText(/已保留原稿/);
  expect(invoke).toHaveBeenCalledWith("brief_keep_impact", {
    projectId: "p",
    targetId: "brief",
    token: "check-v1",
  });
  fireEvent.click(next.dialog.getByText("完成"));
  expect(screen.queryByText("查看变化")).toBeNull();
});
it("does not show content across stale editor buffers, library switches or dirty drafts", async () => {
  vi.mocked(invoke).mockResolvedValue([item]);
  const props = setup();
  const view = render(<BriefImpact {...props} dirty />);
  expect(invoke).not.toHaveBeenCalled();
  view.rerender(<BriefImpact {...props} />);
  await show();
  view.rerender(<BriefImpact {...props} projectId="elsewhere" />);
  expect(screen.queryByText(evidence.text)).toBeNull();
  view.rerender(<BriefImpact {...props} hash="changed" />);
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
  expect(screen.queryByText("查看变化")).toBeNull();
});

it("opens the identified stale publication for review without allowing it to answer questions", async () => {
  const page = {
    id: "t",
    title: "栖湾发布进度",
    revision: 2,
    stale: true,
    sourceCount: 0,
    sourceIds: ["weekly"],
    summary: "",
    body: "",
    refs: [],
  };
  vi.mocked(invoke).mockImplementation(async (op) =>
    op === "wiki_status"
      ? {
          policy: {
            revision: 1,
            enabled: true,
            paused: false,
            automatic: false,
            topic: "栖湾",
            documentIds: ["weekly"],
          },
          pages: [page],
          changes: [],
          currentPendingCount: 0,
          job: { status: "ready", message: "" },
        }
      : page,
  );
  render(
    <WikiPanel
      inline
      projectId="p"
      workspaceRoot="/local"
      initialPageId="t"
      view={library}
      onClose={vi.fn()}
      onImport={vi.fn()}
      onOpenSource={vi.fn()}
      onAskTopic={vi.fn()}
    />,
  );
  const update = await screen.findByRole("button", { name: "用资料更新专题" });
  expect((update as HTMLButtonElement).disabled).toBe(false);
  expect(
    (screen.getByRole("button", { name: "问这个专题" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(screen.getByText(/当前版本暂停参与问答/)).toBeTruthy();
});

it("checks again before jumping to the current line, with a hash-pinned source link", async () => {
  vi.mocked(invoke).mockResolvedValue([item]);
  const onSource = vi.fn();
  render(<BriefImpact {...setup()} onSource={onSource} />);
  const { dialog } = await show();
  fireEvent.click(dialog.getByText("定位到原文"));
  await waitFor(() =>
    expect(onSource).toHaveBeenCalledWith({
      documentId: "weekly",
      hash: "h1",
      startLine: 105,
      endLine: 105,
    }),
  );
});
