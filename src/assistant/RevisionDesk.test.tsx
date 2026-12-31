// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import RevisionDesk from "./RevisionDesk";
import { ConversationTimeline } from "./ConversationPanel";
import {
  changedPassages,
  constraintWarning,
  detectRequirements,
  flushRevisions,
  newDraft,
  nextVersion,
  revisionTarget,
  RevisionWriter,
  type StoredDraft,
} from "./revisionDraft";
import type { Conversation, Turn } from "./types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const target = {
  general: true,
  conversationId: "chat",
  turnId: "turn",
  candidateId: "b",
  branchId: "turn",
};
const text =
  "春汀说明会周五 9:00 在北厅举行。唐岚负责签到，讲者提前 10 分钟到。";
const question = "给项目组写一份通知，120 字内";
const props = {
  target,
  text,
  question,
  provider: { model: "text-demo", baseUrl: "https://example.invalid/v1" },
  onSave: vi.fn(),
  disabled: false,
};
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
function mock(generate: () => Promise<string>) {
  const store = new Map<string, StoredDraft>();
  const calls: { type: string; args: any }[] = [];
  vi.mocked(invoke).mockImplementation(async (type, args: any) => {
    calls.push({ type, args });
    const key = JSON.stringify(args.target);
    switch (type) {
      case "assistant_load_revision":
        return store.get(key) ?? { revision: 0, draft: null };
      case "assistant_save_revision": {
        const revision = (store.get(key)?.revision ?? 0) + 1;
        if (args.expectedRevision !== revision - 1)
          throw Error("Version conflict");
        store.set(key, { revision, draft: args.draft });
        return revision;
      }
      case "assistant_cancel_revision":
        return;
      case "assistant_revise_passage":
        return generate();
      default:
        throw Error(type);
    }
  });
  return {
    store,
    requests: () => calls.filter((c) => c.type === "assistant_revise_passage"),
    calls,
  };
}
async function open() {
  fireEvent.click(button("继续改这版"));
  return screen.findByRole("dialog", { name: "继续改这版" });
}
async function leave() {
  fireEvent.click(button("返回对话"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}
it("changes audience, keeps confirmed wording, compares and restores without overwriting chat", async () => {
  const { requests } = mock(async () => "欢迎参加春汀说明会。");
  render(<RevisionDesk {...props} />);
  await open();
  expect(document.activeElement).toBe(screen.getByLabelText("本次修改"));
  fireEvent.click(screen.getByText("写作要求"));
  change("原句逐字保留，每行一句", "唐岚负责签到");
  change("本次修改", "收件人改为客户，压到 70 字内");
  expect((screen.getByLabelText("写给谁") as HTMLInputElement).value).toBe(
    "客户",
  );
  fireEvent.click(button("生成修改稿"));
  await screen.findByText("采用这版");
  expect(requests()).toHaveLength(1);
  expect(requests()[0].args).toMatchObject({
    passage: text,
    maxChars: 70,
    instruction: expect.stringContaining("唐岚负责签到"),
  });
  expect(requests()[0].args.instruction).not.toContain("项目组");
  expect(button("采用这版").disabled).toBe(true);
  const adopted =
    "各位客户，周五 9:00 请到北厅。唐岚负责签到，讲者提前 10 分钟到。";
  change("修改建议，可编辑", adopted);
  fireEvent.click(button("只看变化"));
  expect(
    screen.getByRole("region", { name: "变化的段落" }).textContent,
  ).toContain(adopted);
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(button("采用这版"));
  expect(
    (screen.getByLabelText("当前稿，可编辑") as HTMLTextAreaElement).value,
  ).toBe(adopted);
  expect(props.onSave).not.toHaveBeenCalled();
  await leave();
  await open();
  expect(
    (screen.getByLabelText("当前稿，可编辑") as HTMLTextAreaElement).value,
  ).toBe(adopted);
  expect((screen.getByLabelText("字数上限") as HTMLInputElement).value).toBe(
    "70",
  );
  change("查看历史版本", "1");
  fireEvent.click(button("恢复为新版"));
  expect(screen.getByText("当前稿 · 第 3 版")).toBeTruthy();
  fireEvent.click(button("另存为文档"));
  await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(text));
  expect(requests()).toHaveLength(1);
});
it("restores failed instructions and hand edits only on their own candidate, never retries automatically", async () => {
  const { requests } = mock(async () => {
    throw Error("模拟断网");
  });
  const view = render(<RevisionDesk {...props} />);
  await open();
  change("当前稿，可编辑", "我的手稿");
  change("本次修改", "改给客户");
  fireEvent.click(button("生成修改稿"));
  await screen.findByText(/上次改稿未完成/);
  await leave();
  view.rerender(
    <RevisionDesk {...props} target={{ ...target, candidateId: "a" }} />,
  );
  await open();
  expect(
    (screen.getByLabelText("当前稿，可编辑") as HTMLTextAreaElement).value,
  ).toBe(text);
  await leave();
  view.rerender(<RevisionDesk {...props} />);
  await open();
  expect(
    (screen.getByLabelText("当前稿，可编辑") as HTMLTextAreaElement).value,
  ).toBe("我的手稿");
  expect((screen.getByLabelText("本次修改") as HTMLTextAreaElement).value).toBe(
    "改给客户",
  );
  expect(requests()).toHaveLength(1);
  fireEvent.click(button("放弃上次要求"));
  expect((screen.getByLabelText("本次修改") as HTMLTextAreaElement).value).toBe(
    "",
  );
});
it("stops by request id, ignores late completion and blocks acceptance over newer manual edits", async () => {
  let complete!: (s: string) => void;
  const { requests, calls } = mock(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  render(<RevisionDesk {...props} />);
  await open();
  change("本次修改", "压到 50 字内");
  fireEvent.click(button("生成修改稿"));
  await waitFor(() => expect(requests()).toHaveLength(1));
  fireEvent.click(button("停止生成"));
  expect(
    calls.find((c) => c.type === "assistant_cancel_revision")?.args.requestId,
  ).toBe(requests()[0].args.requestId);
  await act(async () => complete("迟到结果"));
  expect(screen.queryByText("采用这版")).toBeNull();
  fireEvent.click(button("生成修改稿"));
  await waitFor(() => expect(requests()).toHaveLength(2));
  change("当前稿，可编辑", "新的手改");
  await act(async () => complete("模型改稿"));
  expect(button("采用这版").disabled).toBe(true);
  fireEvent.click(button("保留当前稿"));
  expect(
    (screen.getByLabelText("当前稿，可编辑") as HTMLTextAreaElement).value,
  ).toBe("新的手改");
});
it("blocks impossible constraints, respects IME and flushes unsent edits before quit", async () => {
  const { requests, store } = mock(async () => "不应调用");
  render(<RevisionDesk {...props} />);
  await open();
  fireEvent.click(screen.getByText("写作要求"));
  change("原句逐字保留，每行一句", "唐岚负责签到");
  change("本次修改", "压到 3 字内");
  expect(button("生成修改稿").disabled).toBe(true);
  const box = screen.getByLabelText("本次修改");
  fireEvent.compositionStart(box);
  fireEvent.keyDown(box, { key: "Escape" });
  fireEvent.compositionEnd(box);
  expect(screen.getByRole("dialog")).toBeTruthy();
  await act(async () => await flushRevisions());
  expect(store.get(JSON.stringify(target))?.draft?.instruction).toBe(
    "压到 3 字内",
  );
  expect(requests()).toHaveLength(0);
});
it("does not offer a freeform draft on a sourced answer or a turn with selected materials", () => {
  const turn = {
    id: "turn",
    question,
    parentTurnId: null,
    selectedCandidateId: "b",
    createdAt: "now",
    candidates: [
      {
        id: "b",
        requestId: "r",
        createdAt: "now",
        error: null,
        status: "complete",
        response: {
          text,
          finishReason: "stop",
          trace: { route: "direct", steps: [], unread: [] },
          warning: null,
          sources: [],
        },
      },
    ],
  } satisfies Turn;
  const conversation = {
    id: "chat",
    title: "test",
    scope: null,
    scopeLabel: "通用问答",
    archived: false,
    draft: "unsent",
    revision: 2,
    createdAt: "now",
    updatedAt: "now",
    activeLeafId: "turn",
    turns: [turn],
  } satisfies Conversation;
  const timeline = (chat: Conversation) => (
    <ConversationTimeline
      conversation={chat}
      general
      mode="hybrid"
      root=""
      busy={false}
      live={null}
      onOpen={vi.fn()}
      onCopy={vi.fn()}
      onTransfer={vi.fn()}
      onRetry={vi.fn()}
      onEdit={vi.fn()}
      onSelect={vi.fn()}
      onBranch={vi.fn()}
      onError={vi.fn()}
    />
  );
  const view = render(timeline(conversation));
  fireEvent.click(button("更多回答操作"));
  expect(button("继续改这版")).toBeTruthy();
  view.rerender(
    timeline({
      ...conversation,
      turns: [{ ...turn, sources: { projectId: "inbox" } }],
    }),
  );
  expect(screen.queryByText("继续改这版")).toBeNull();
  const sibling = { ...turn, id: "first", parentTurnId: "turn" },
    fork = { ...sibling, id: "alternate" };
  const chat = { ...conversation, turns: [turn, sibling, fork] };
  expect(revisionTarget(chat, [turn, sibling], turn, "b", true).branchId).toBe(
    "turn",
  );
  expect(revisionTarget(chat, [turn, fork], turn, "b", true).branchId).toBe(
    "alternate",
  );
});
it("keeps duplicate paragraphs in order and limits the retained version list", () => {
  expect(
    changedPassages("甲\n\n乙\n\n乙\n\n丙", "甲\n\n乙\n\n丁\n\n丙"),
  ).toEqual([{ before: "乙", after: "丁" }]);
  expect(detectRequirements(question)).toEqual({
    audience: "项目组",
    limit: "120",
  });
  let d = newDraft(text, question);
  expect(
    constraintWarning({ ...d, locked: "讲者", instruction: "删除讲者" }),
  ).toMatch(/删除/);
  for (let i = 0; i < 25; i++)
    d = nextVersion(d, "draft " + i, "第 " + i + " 次");
  expect(d.versions).toHaveLength(20);
  expect(d.versions.at(-1)?.number).toBe(26);
});
it("serializes pending writes and keeps the latest edit after a failed write", async () => {
  const writer = new RevisionWriter(target, 3);
  const invokeMock = vi.mocked(invoke);
  let resolve!: (n: number) => void;
  invokeMock
    .mockImplementationOnce(
      () =>
        new Promise<number>((r) => {
          resolve = r;
        }),
    )
    .mockRejectedValueOnce(Error("busy"))
    .mockResolvedValueOnce(5);
  writer.queue(newDraft("1", ""));
  const sending = writer.flush();
  writer.queue(newDraft("2", ""));
  writer.queue(newDraft("3", ""));
  resolve(4);
  await expect(sending).rejects.toThrow("busy");
  await writer.flush();
  expect(invokeMock).toHaveBeenLastCalledWith(
    "assistant_save_revision",
    expect.objectContaining({
      expectedRevision: 4,
      draft: expect.objectContaining({ text: "3" }),
    }),
  );
});

it("prepares a brief without sending it and opens the image composer with the edited draft", async () => {
  const service = mock(async () => "未调用");
  const illustrate = vi.fn();
  render(<RevisionDesk {...props} onIllustrate={illustrate}/>);
  await open();
  fireEvent.click(button("简报"));
  expect((screen.getByLabelText("本次修改") as HTMLTextAreaElement).value).toContain("关键事实");
  change("当前稿，可编辑", "已核对的活动说明");
  fireEvent.click(button("为这稿配图…"));
  await waitFor(() => expect(illustrate).toHaveBeenCalledWith("已核对的活动说明"));
  expect(service.requests()).toHaveLength(0);
});

it("starts a grounded draft from checked passages and blocks sending an outdated excerpt", async () => {
  const {requests} = mock(async()=>"new result");
  const normal = vi.mocked(invoke).getMockImplementation()!;
  const hash = "b".repeat(64);
  let current = hash;
  vi.mocked(invoke).mockImplementation((name,args)=>name === "library_answer_source"
    ? Promise.resolve({hash:current, lines:20}) as ReturnType<typeof invoke> : normal(name,args));
  const source = {documentId:"note",id:3,title:"通知",path:"notice.md",hash,startLine:3,endLine:4,heading:"",text:"周五入场。",score:1};
  render(<RevisionDesk {...props} text={"通知周五入场[4]。\n\n未核实的其他安排"} target={{...target,grounded:true}}
    evidence={[{number:4,source,excerpt:source.text}]}/>);
  fireEvent.click(button("基于回答起草"));
  await screen.findByText("选用回答中的段落");
  expect(button("创建本机草稿").disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("通知周五入场[4]。"));
  fireEvent.click(screen.getByRole("checkbox",{name:/^\[4\]/}));
  fireEvent.click(button("创建本机草稿"));
  await screen.findByText("本稿采用的原句");
  change("本次修改","改成一份通知");
  current = "c".repeat(64);
  fireEvent.click(button("生成修改稿"));
  await screen.findByText(/来源已变化或不可用/);
  expect(requests()).toHaveLength(0);
  fireEvent.click(button("另存为文档"));
  await screen.findByText("仅另存正文");
  expect(props.onSave).not.toHaveBeenCalled();
  fireEvent.click(button("仅另存正文"));
  await waitFor(()=>expect(props.onSave).toHaveBeenCalledWith("通知周五入场。"));
});

it("binds every selected passage to its own original citations and invalidates checks on changes", async () => {
  const {calls} = mock(async()=>"unused");
  const normal = vi.mocked(invoke).getMockImplementation()!;
  const hash = "f".repeat(64);
  vi.mocked(invoke).mockImplementation((name,args)=>name === "library_answer_source"
    ? Promise.resolve({hash,lines:12}) as ReturnType<typeof invoke> : normal(name,args));
  const source = {documentId:"note",id:3,title:"活动说明",path:"notice.md",hash,startLine:3,endLine:4,heading:"",text:"本次 09:40。",score:1};
  render(<RevisionDesk {...props} text={"本次 09:40 入场 [1]。\r\n\r\n往期 09:20 入场 [2]。\n\n不确定"} target={{...target,grounded:true}}
    evidence={[{number:1,source,excerpt:source.text},{number:2,source:{...source,text:"往期 09:20。"},excerpt:"往期 09:20。"}]} />);
  fireEvent.click(button("基于回答起草"));
  const first = await screen.findByLabelText("本次 09:40 入场 [1]。");
  const second = screen.getByLabelText("往期 09:20 入场 [2]。");
  fireEvent.click(first);
  expect(screen.queryByRole("checkbox",{name:/^\[2\]/})).toBeNull();
  fireEvent.click(screen.getByRole("checkbox",{name:/^\[1\]/}));
  expect(button("创建本机草稿").disabled).toBe(false);
  fireEvent.click(second);
  expect(button("创建本机草稿").disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox",{name:/^\[2\]/}));
  expect(button("创建本机草稿").disabled).toBe(true);
  fireEvent.click(first);
  fireEvent.click(screen.getByRole("checkbox",{name:/^\[2\]/}));
  fireEvent.click(button("创建本机草稿"));
  await screen.findByText("本稿采用的原句");
  expect(calls.find(c=>c.type==="assistant_save_revision")!.args.draft).toMatchObject({
    text:"往期 09:20 入场 [1]。",origin:[1],evidence:[2],
  });
  change("本次修改","把已确认的时间写成一句话");
  fireEvent.click(button("生成修改稿"));
  await screen.findByText("采用这版");
  const sent = calls.find(c => c.type === "assistant_revise_passage")!.args.passage;
  expect(JSON.parse(sent).verifiedExcerpts).toEqual("[1] 活动说明\n往期 09:20。");
  expect(button("采用这版").disabled).toBe(true);
  change("修改建议，可编辑", "往期 09:20 入场 [1]。");
  expect(button("采用这版").disabled).toBe(false);
  fireEvent.click(button("保留当前稿"));
  fireEvent.click(button("另存为文档"));
  await waitFor(()=>expect(props.onSave).toHaveBeenCalledWith("往期 09:20 入场 [1]。",[2]));
});

it("keeps a flagged or missing source out of a plain draft and leaves Markdown links intact",async()=>{
  const {calls} = mock(async()=>"unused");
  const source = {documentId:"note",id:3,title:"活动说明",path:"notice.md",hash:"f".repeat(64),startLine:3,endLine:4,heading:"",text:"本次 09:40。",score:1};
  render(<RevisionDesk {...props} text="查 [1](note.md) 入场时间 [4]。" target={{...target,grounded:true}}
    evidence={[{number:4,source,excerpt:source.text,flagged:true}]} />);
  fireEvent.click(button("基于回答起草"));
  fireEvent.click(await screen.findByLabelText("查 [1](note.md) 入场时间 [4]。"));
  expect(button("创建本机草稿").disabled).toBe(true);
  fireEvent.click(button("普通草稿 · 不带引文"));
  await screen.findByText("普通草稿，未附来源。");
  expect(calls.find(c=>c.type==="assistant_save_revision")!.args.draft).toMatchObject({
    text:"查 [1](note.md) 入场时间 。",origin:[0],evidence:[],
  });
  expect(calls.some(c=>c.type==='library_answer_source')).toBe(false);
});
