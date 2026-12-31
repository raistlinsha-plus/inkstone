// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "../i18n";
import { ConversationTimeline, EvidencePreview } from "./ConversationPanel";
import type { Conversation, Turn } from "./types";
import type { ChatResponse } from "../types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", {
    languages: navigator.languages,
    language: navigator.language,
    clipboard: { writeText },
  });
  return writeText;
}

function timeline(
  response: ChatResponse,
  onCreateTasks = vi.fn(),
  onCopy = vi.fn(),
  alternate = false,
  onOrganize = vi.fn(),
  history?: { answers: ChatResponse[]; recover: (instruction: string, answer: string) => void },
  recovery?: { retry: (turn: Turn, model?: string) => void; archived?: boolean },
  rules?: { onTest: (question: string, project: string, answer: string) => void; previousProject: string },
  edit?: { submit: (turn: Turn, question: string) => boolean | Promise<boolean>; dirty: (value: boolean) => void },
) {
  const createdAt = "2026-01-01T00:00:00Z";
  const conversation: Conversation = {
    id: "conversation",
    title: "资料核对",
    scope: null,
    scopeLabel: "通用问答",
    archived: recovery?.archived ?? false,
    revision: 1,
    draft: "",
    createdAt,
    updatedAt: createdAt,
    activeLeafId: "turn",
    turns: [
      {
        id: "turn",
        question: "整理两份资料。",
        parentTurnId: null,
        selectedCandidateId: "answer",
        createdAt,
        candidates: [
          {
            id: "answer",
            requestId: "request",
            createdAt,
            status: "complete",
            error: null,
            response,
          },
        ],
      },
    ],
  };
  const turn = conversation.turns[0];
  if (edit) {
    turn.sources = { projectId: "original", documentIds: ["note-a"] };
    turn.webAccess = "local-only";
    conversation.turns.push({ ...turn, id: "sibling", question: "另一条分支" });
  }
  if (rules) turn.sources = { projectId: rules.previousProject };
  if (recovery) {
    Object.assign(turn.candidates[0], {status: "failed", modelReference: "model-a", error: "连接中断"});
  }
  if (alternate)
    turn.candidates.push({
      ...turn.candidates[0],
      id: "alternative",
      status: "stopped",
      response: null,
    });
  if (history) {
    const prior = history.answers.map((answer, index) => ({
      ...turn, id: "prior" + index, question: "此前的请求 " + index,
      parentTurnId: index ? "prior" + (index - 1) : null,
      candidates: [{ ...turn.candidates[0], response: answer }],
    }));
    turn.parentTurnId = prior.at(-1)?.id ?? null;
    conversation.turns.unshift(...prior);
  }
  const onOpen = vi.fn();
  const noop = () => {};
  render(
    <ConversationTimeline
      conversation={conversation}
      root=""
      mode="hybrid"
      busy={false}
      live={null}
      onOpen={onOpen}
      general={!!rules}
      rulesProject={rules ? "current-space" : undefined}
      onTestSpaceQuestion={rules?.onTest}
      onCreateTasks={onCreateTasks}
      onOrganize={onOrganize}
      onCopy={onCopy}
      onTransfer={noop}
      onRecoverDraft={history?.recover}
      onRetry={recovery?.retry ?? noop}
      retryModels={recovery && [{reference:"model-a",label:"Model A"},{reference:"model-b",label:"Model B"}]}
      onEdit={edit?.submit ?? noop}
      onQuestionEditChange={edit?.dirty}
      onSelect={noop}
      onBranch={noop}
      onError={noop}
    />,
  );
  return onOpen;
}

test("copies only the chosen question, reply or code, keeping the cited export separate", async () => {
  const writeText = mockClipboard();
  const text = "**结果** [1]\n\n```ts\nconst x = 1;\n  return x;\n```";
  const external = { id: "web", kind: "web" as const, label: "网页", citation: 1 };
  const onCopy = vi.fn();
  timeline({ text, externalSources: [external], finishReason: "stop", sources: [], warning: null }, undefined, onCopy);
  for (const [label, content] of [
    ["复制问题", "整理两份资料。"],
    ["复制回答", text],
    ["复制代码", "const x = 1;\n  return x;"],
  ]) {
    const button = screen.getByRole("button", { name: label });
    fireEvent.click(button);
    await waitFor(() => expect(button.title).toBe("已复制"));
    expect(writeText).toHaveBeenLastCalledWith(content);
  }
  expect(writeText).toHaveBeenCalledTimes(3);
  expect(onCopy).not.toHaveBeenCalled();
  expect(screen.queryByRole("button",{name:"下一版"})).toBeNull();
  const more = screen.getByRole("button", { name: "更多回答操作" });
  fireEvent.click(more);
  fireEvent.click(screen.getByRole("button", { name: "复制 Markdown 与来源" }));
  expect(onCopy).toHaveBeenCalledWith(expect.objectContaining({ text, externalSources: [external] }));
  expect(document.activeElement).toBe(more);
});

test("reports clipboard denial in place and can retry a partial reply", async () => {
  const writeText = mockClipboard().mockRejectedValueOnce(new Error("Denied"));
  setLanguagePreference("en");
  try {
    timeline({ text: "Partial", sources: [], warning: null, finishReason: "interrupted" },
      undefined, undefined, false, undefined, undefined, { retry: vi.fn(), archived: true });
    const answer = screen.getByRole("button", { name: "Copy answer" });
    fireEvent.click(answer);
    expect(await screen.findByText(/Copy failed/)).toBeTruthy();
    fireEvent.click(answer);
    await waitFor(() => expect(answer.title).toBe("Copied"));
    expect(screen.queryByText(/Copy failed/)).toBeNull();
    expect(writeText.mock.calls).toEqual([["Partial"], ["Partial"]]);
    expect(screen.getByRole("button", { name: "Copy question" })).toBeTruthy();
  } finally {
    setLanguagePreference("zh-CN");
  }
});

test("carries the original question and answer only into its matching space", () => {
  const response = { finishReason: "no_evidence", text: "资料未记录交接地点。", sources: [], warning: null };
  const onTest = vi.fn();
  const show = (previousProject: string) =>
    timeline(response, undefined, undefined, false, undefined, undefined, undefined, { onTest, previousProject });
  show("other-space");
  expect(screen.queryByRole("button", { name: "在空间中试查这道问题" })).toBeNull();
  cleanup();
  show("current-space");
  fireEvent.click(screen.getByRole("button", { name: "在空间中试查这道问题" }));
  expect(onTest).toHaveBeenCalledWith("整理两份资料。", "current-space", response.text);
});

test("answer provenance opens the submitted evidence, and a flagged claim opens its exact source", () => {
  const first = {
    id: "attachment",
    kind: "attachment" as const,
    label: "附件",
    citation: 1,
  };
  const second = {
    id: "web",
    kind: "web" as const,
    label: "网页原文",
    citation: 2,
  };
  const onOpen = timeline({
    finishReason: "stop",
    text: "当天共 15 人 [2]。",
    sources: [],
    externalSources: [first, second],
    citationChecks: [
      { status: "conflict", excerpt: "当天共 15 人", citations: [2] },
    ],
    warning: null,
  });
  expect(screen.getByText("本地资料与网页")).toBeTruthy();
  const evidence = screen.getByRole("button", { name: "本轮依据 · 2" });
  fireEvent.click(evidence);
  expect(onOpen).toHaveBeenLastCalledWith(
    expect.objectContaining({ external: first }),
    [
      expect.objectContaining({ external: first }),
      expect.objectContaining({ external: second }),
    ],
    evidence,
  );
  const flagged = screen.getByRole("button", { name: /^查看引用 2 · .* L[0-9]+/ });
  fireEvent.click(flagged);
  expect(onOpen).toHaveBeenLastCalledWith(
    expect.objectContaining({ external: second }),
    expect.any(Array),
    flagged,
  );
});

test.each([
  ["stop", "direct", "直接回答 · 本轮未附来源"],
  ["no_evidence", "no-evidence", "本轮未能核实"],
])("distinguishes %s from a sourced answer", (finishReason, route, message) => {
  timeline({
    finishReason,
    text: "本轮输出",
    sources: [],
    warning: null,
    trace: { route, steps: [], unread: [] },
  });
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^本轮依据/ })).toBeNull();
});

test.each([true, false])("mixed routes distinguish a document reading receipt from web search (%s)", reading => {
  timeline({
    text: "分析结果", sources: [], finishReason: "stop", warning: null,
    trace: {
      route: "mixed", steps: [], unread: [],
      reading: reading ? { hash: "v1", sentChars: 50, totalChars: 90, start: 0, next: 50, full: false } : null,
    },
  });
  if (reading) expect(screen.getByText("原文与常识 · 分段阅读")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "更多回答操作" }));
  fireEvent.click(screen.getByText("技术详情"));
  expect(screen.getByText(reading ? "原文与常识" : "本地资料和公开网页")).toBeTruthy();
  expect(screen.queryByText(reading ? "本地资料和公开网页" : "原文与常识")).toBeNull();
});

test("legacy search failure shows its reason once and keeps the historical trace in details", () => {
  const warning = "联网搜索暂不可用，公开资料未核验。";
  timeline({
    finishReason: "no_evidence",
    text: "未能从本轮指定资料核实请求。",
    sources: [],
    warning,
    trace: {
      route: "web-unavailable",
      steps: ["公开网页 · 检查 0 条候选"],
      unread: [],
    },
  });
  expect(screen.getAllByText(warning)).toHaveLength(1);
  expect(
    screen.getByText("未能从本轮指定资料核实请求。").closest("details")?.open,
  ).toBe(false);
  expect(screen.queryByText("已搜索，未使用网页证据")).toBeNull();

  const more = screen.getByRole("button", { name: "更多回答操作" });
  fireEvent.click(more);
  fireEvent.click(screen.getByText("技术详情"));
  expect(screen.getByText("公开网页未核验")).toBeTruthy();
  fireEvent.keyDown(more, { key: "Escape" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(more);
  fireEvent.click(more);
  fireEvent.pointerDown(document.body);
  expect(more.getAttribute("aria-expanded")).toBe("false");
});

test("empty search results keep the actual response and do not report a service failure", () => {
  const text = "从附件能确认预算，但没找到今年的公告。";
  const warning = "未返回网页候选。";
  timeline({
    finishReason: "no_evidence",
    text,
    sources: [],
    warning,
    trace: {
      route: "web-unavailable",
      steps: ["公开网页 · 检查 0 条候选"],
      unread: [],
    },
  });
  expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText(warning)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "更多回答操作" }));
  fireEvent.click(screen.getByText("技术详情"));
  expect(screen.getByText("已搜索，未使用网页证据")).toBeTruthy();
});

test("creating a task from the overflow keeps the passage selected before the menu opened", () => {
  const onTask = vi.fn();
  timeline(
    {
      finishReason: "stop",
      text: "核对今年的公告。",
      sources: [],
      warning: null,
    },
    onTask,
  );
  const range = document.createRange();
  range.selectNodeContents(screen.getByText("核对今年的公告。"));
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  expect(window.getSelection()!.toString()).toBe("核对今年的公告。");
  const more = screen.getByRole("button", { name: "更多回答操作" });
  fireEvent.pointerDown(more);
  window.getSelection()!.removeAllRanges();
  fireEvent.click(more);
  fireEvent.click(screen.getByRole("button", { name: "从回答创建任务" }));
  expect(onTask).toHaveBeenCalledWith(
    expect.objectContaining({ id: "turn" }),
    expect.objectContaining({ id: "answer" }),
    "核对今年的公告。",
  );
});

test("legacy generic web notices use a concise explanation and retain the full diagnostic", () => {
  const warning =
    "联网搜索暂不可用，公开资料未核验。\n所选范围未找到足够证据。请检查资料、索引或联网设置。";
  const onCopy = vi.fn();
  timeline(
    {
      finishReason: "no_evidence",
      text: "未能从本轮指定资料核实请求。",
      sources: [],
      warning,
    },
    vi.fn(),
    onCopy,
  );
  fireEvent.click(screen.getByRole("button", { name: "更多回答操作" }));
  fireEvent.click(screen.getByRole("button", { name: "复制 Markdown 与来源" }));
  expect(onCopy.mock.lastCall?.[0].text).toBe(
    "暂时无法联网核实。请稍后重试，或添加可供核对的资料。",
  );
  expect(
    screen.getByText("暂时无法联网核实。请稍后重试，或添加可供核对的资料。"),
  ).toBeTruthy();
  const original = screen.getByText(/所选范围未找到足够证据/);
  expect(original.closest("details")?.open).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "更多回答操作" }));
  fireEvent.click(screen.getByText("技术详情"));
  expect(original.closest("details")?.open).toBe(true);
});

test("labels multiple answers and their states in the active interface language", () => {
  setLanguagePreference("en");
  try {
    timeline(
      { text: "答复", finishReason: "stop", sources: [], warning: null },
      undefined,
      undefined,
      true,
    );
    const alternatives = screen.getByRole("combobox", {
      name: "Answer alternatives for 整理两份资料。",
    });
    expect(alternatives.textContent).toContain("1/2 · Done");
    expect(alternatives.textContent).toContain("2/2 · Stopped");
    expect(screen.getByText("Selected 1 of 2")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button",{name:"Previous version"}).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button",{name:"Next version"}).disabled).toBe(false);
  } finally {
    setLanguagePreference("zh-CN");
  }
});


test("organizing an answer carries its selected candidate and original provenance into review", () => {
  const organize = vi.fn();
  const external = { id: "web", kind: "web" as const, label: "Published note", citation: 1 };
  timeline({ finishReason:"stop", text:"Review the plan [1].", externalSources:[external], sources:[] } as unknown as ChatResponse, vi.fn(), vi.fn(), false, organize);
  fireEvent.click(screen.getByRole("button", {name:"更多回答操作"}));
  fireEvent.click(screen.getByRole("button", {name:"整理到工作台"}));
  expect(organize).toHaveBeenCalledWith(expect.objectContaining({id:"turn"}),expect.objectContaining({id:"answer"}),
    expect.objectContaining({text:"Review the plan [1].", externalSources:[external]}));
});

test("recovers only a source-free earlier answer into a draft after a history clarification", () => {
  setLanguagePreference("zh-CN");
  const reply = (text: string, route: string, finishReason = "stop"): ChatResponse => ({
    text, finishReason, sources: [], warning: null, trace: { route, steps: [], unread: [] },
  });
  const recover = vi.fn();
  timeline(reply("请重新选择原回答", "history-clarification", "no_evidence"), undefined, undefined, false, undefined, {
    answers: [reply("允许使用的草稿", "direct"), reply("另一次读取的材料", "direct-document")],
    recover,
  });
  const picker = screen.getByRole("combobox", { name: "把原回答带入草稿" });
  expect(picker.textContent).toContain("此前的请求 0");
  expect(picker.textContent).not.toContain("此前的请求 1");
  fireEvent.change(picker, { target: { value: "prior0" } });
  expect(recover).toHaveBeenCalledWith("整理两份资料。", "允许使用的草稿");
});

test.each([false, true])("failed replies expose recovery next to the partial answer and respect archive state (%s)", archived => {
  const retry = vi.fn();
  timeline({text:"已收到的段落",sources:[],warning:null,finishReason:"interrupted"}, undefined, undefined, false, undefined, undefined, {retry,archived});
  const actions = within(screen.getByRole("group", {name:"恢复本轮回答"}));
  const regenerate = actions.getByRole("button", {name:"重新生成"}) as HTMLButtonElement;
  const models = actions.getByRole("combobox") as HTMLSelectElement;
  expect(regenerate.disabled).toBe(archived);
  expect(models.disabled).toBe(archived);
  expect(screen.getByText("已收到的段落")).toBeTruthy();
  expect(actions.queryByRole("option",{name:"Model A"})).toBeNull();
  if (!archived) {
    fireEvent.click(regenerate);
    fireEvent.change(models, {target:{value:"model-b"}});
    expect(retry.mock.calls.map(([turn, model]) => [turn.id,model])).toEqual([["turn",undefined],["turn","model-b"]]);
  }
});

test.each([
  ["en", 5, "Line 5 · Snapshot"],
  ["en", 7, "Lines 5–7 · Snapshot"],
  ["zh-CN", 5, "第 5 行 · 本轮来源快照"],
  ["zh-CN", 7, "第 5–7 行 · 本轮来源快照"],
] as const)("citation preview in %s ending at line %i", (language, endLine, expected) => {
  setLanguagePreference(language);
  try {
    const source = {
      id: 1, path: "plan.md", text: "Meet at 15:30", heading: "",
      startLine: 5, endLine, hash: "v1", score: 1,
    };
    render(<EvidencePreview source={source} busy={false} onOpen={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText(expected, { exact: false })).toBeTruthy();
  } finally {
    setLanguagePreference("zh-CN");
  }
});

test("a one-off relation keeps both clickable sources with the original answer", () => {
  const externalSources = ["项目计划", "成员资料"].map((label, i) => ({
    id: "n" + i, kind: "document" as const, label, citation: i + 1,
  }));
  const onOpen = timeline({
    retrievalMode: "local-link", text: "许青在白鹭社任职 [2]。\n\n北岸 [1] → 许青 → 白鹭社 [2]",
    finishReason: "stop", warning: null, sources: [], externalSources,
  });
  expect(screen.getByText("本轮关联 · 未写入图谱")).toBeTruthy();
  const summary = screen.getByText("如何关联");
  fireEvent.click(summary);
  const panel = summary.closest("details")!;
  expect(panel.open).toBe(true);
  const refs = within(panel).getAllByRole("button");
  expect(refs.length).toBe(2);
  fireEvent.click(refs[0]);
  expect(onOpen.mock.calls[0][0].external.label).toBe("项目计划");
  fireEvent.click(refs[1]);
  expect(onOpen.mock.calls[1][0].external.label).toBe("成员资料");
});

test("temporary comparison retains citations in each row and exposes an explicit save action", () => {
  const onOpen = timeline({
    retrievalMode: "local-compare",
    text: "| 项目 | 预算 |\n| --- | --- |\n| 北岸 [1] | 1200 元 [1] |\n| 海港 [2] | 未查到 [2] |",
    finishReason: "stop", sources: [], warning: null,
    externalSources: ["项目一","项目二"].map((label,i)=>({id:"n"+i,label,kind:"document" as const,citation:i+1})),
  });
  const rows=within(screen.getByRole("table")).getAllByRole("row");
  fireEvent.click(within(rows[2]).getAllByRole("button")[1]);
  expect(onOpen.mock.calls[0][0].external.label).toBe("项目二");
  expect(screen.getByRole("button",{name:"把比较表存为笔记"})).toBeTruthy();
});

test("a missing objection is visible without expanding the local route receipt", () => {
  timeline({retrievalMode:"local-decision",finishReason:"stop",sources:[], warning:null,
    text:"尚缺反方原文。",trace:{route:"local",steps:[],unread:[],lookup:{
      kind:"decision",outcome:"partial",viaWiki:true,searches:1,sources:1}}});
  const summary = screen.getByText("部分依据缺失").closest("summary")!;
  expect(summary.parentElement!.hasAttribute("open")).toBe(false);
  fireEvent.click(summary);
  expect(summary.parentElement!.hasAttribute("open")).toBe(true);
  expect(screen.getByText("已参考专题中的原文")).toBeTruthy();
});

test("reading exposes keyboard-accessible gaps and acknowledges the partial four-line record", () => {
  setLanguagePreference("zh-CN");
  timeline({text:"总结",finishReason:"stop",sources:[],warning:null,trace:{
    route:"read",steps:[],unread:[],
    reading:{sentChars:120,totalChars:250,next:120,start:0,hash:"v1",full:false},
    outline:{reached:2,total:8,gaps:[10,30,50,80]},
  }});
  const summary=screen.getByText(/本轮涉及章节/);
  fireEvent.click(summary);
  expect(summary.closest("details")?.open).toBe(true);
  expect(screen.getByText("L80")).toBeTruthy();
  expect(screen.getByText(/列表未覆盖全部未读章节/)).toBeTruthy();
});

test("an explicit web read has one expandable receipt and opens the chosen excerpt", () => {
  const pages = ["仓库信息", "README"].map((label, i) => ({
    kind: "web" as const, id: "web-" + i, citation: i + 1, label,
    excerpt: label + " excerpt", url: "https://github.com/test/repo" + (i ? "#readme" : ""),
  }));
  const onOpen = timeline({
    finishReason: "stop", text: "说明 [2]。", sources: [], warning: null,
    externalSources: pages, trace: {route: "web", steps: ["读取仓库 · 已取得 2 份资料"], unread: []},
  });
  fireEvent.click(screen.getByText(/已读取网页/));
  const receipt = screen.getByText(/已读取网页/).closest("details")!;
  fireEvent.click(within(receipt).getByRole("button", {name: /README/}));
  expect(onOpen).toHaveBeenCalledWith(
    expect.objectContaining({external: pages[1]}), expect.arrayContaining([expect.objectContaining({external: pages[0]})]), expect.any(HTMLButtonElement),
  );
  expect(screen.queryByText("直接回答 · 本轮未附来源")).toBeNull();
});

function editableTimeline(submit: (turn: Turn, value: string) => boolean | Promise<boolean>) {
  const dirty = vi.fn();
  const answer: ChatResponse = { text: "资料原文", finishReason: "stop", sources: [], warning: null };
  timeline(answer, undefined, undefined, true, undefined,
    { answers: [answer, answer], recover: vi.fn() }, undefined, undefined, { submit, dirty });
  const edit = screen.getAllByRole("button", { name: "修改问题并分支" })[1];
  expect(edit.textContent).toContain("修改问题");
  fireEvent.click(edit);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "修改原问题" });
  const resend = screen.getByRole<HTMLButtonElement>("button", { name: "重新发送" });
  return { dirty, input, resend };
}

test("edits a previous turn in place and locks candidates and branches until cancellation", async () => {
  const submit = vi.fn(() => true);
  const { dirty, input, resend } = editableTimeline(submit);
  expect(input.value).toBe("此前的请求 1");
  expect(input).toBe(document.activeElement);
  expect(resend.disabled).toBe(true);
  expect(screen.getByText(/本轮不读取网页/)).toBeTruthy();
  expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "回答候选 整理两份资料。" }).disabled).toBe(true);
  fireEvent.click(screen.getByText("其他问题分支"));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /另一条分支/ }).disabled).toBe(true);
  fireEvent.change(input, { target: { value: "   " } });
  expect(resend.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "超".repeat(1501) } });
  expect(resend.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "改过的请求" } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(submit).not.toHaveBeenCalled();
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  expect(screen.getByText("此前的请求 1")).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /另一条分支/ }).disabled).toBe(false);
  const trigger = screen.getAllByRole("button", { name: "修改问题并分支" })[1];
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.queryByRole("textbox", { name: "修改原问题" })).toBeNull();
});

test("ignores IME confirmation and submits the original source and branch only once", async () => {
  let finish!: (sent: boolean) => void;
  const submit = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const { dirty, input } = editableTimeline(submit);
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "  补一项日期\n核对原文  " } });
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.keyDown(input, { key: "Enter", metaKey: true });
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: "Enter", metaKey: true, keyCode: 229 });
  fireEvent.keyDown(input, { key: "Enter", metaKey: true });
  fireEvent.keyUp(input, { key: "Enter" });
  expect(submit).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter", metaKey: true });
  fireEvent.keyDown(input, { key: "Enter", metaKey: true });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    id: "prior1", parentTurnId: "prior0", question: "此前的请求 1",
    sources: { projectId: "original", documentIds: ["note-a"] }, webAccess: "local-only",
  }), "补一项日期\n核对原文");
  expect(input.readOnly).toBe(true);
  await act(async () => finish(true));
  expect(screen.queryByRole("textbox", { name: "修改原问题" })).toBeNull();
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(screen.getByText("此前的请求 1")).toBeTruthy();
});

test("keeps the edit on a declined send or failure and permits retry", async () => {
  const submit = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error("native failure")).mockResolvedValueOnce(true);
  const { dirty, input, resend } = editableTimeline(submit);
  fireEvent.change(input, { target: { value: "保存我的改动" } });
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  await screen.findByText("未发送，修改仍保留。");
  expect(input.value).toBe("保存我的改动");
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(resend);
  await screen.findByText("未发送，修改仍保留。");
  expect(input.value).toBe("保存我的改动");
  expect(document.activeElement).toBe(input);
  fireEvent.click(resend);
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "修改原问题" })).toBeNull());
  expect(submit).toHaveBeenCalledTimes(3);
});
