// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, test, expect, vi } from "vitest";
import { selectCards, usePersonalMemory, type Card } from "./PersonalMemory";
import { rankMemory } from "./memoryRanking";
import { ThreadFind } from "./ThreadTools";
import { useRef } from "react";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
});
const a: Card = {
  id: "a",
  revision: 1,
  global: false,
  body: "blue-marker",
  enabled: true,
  expires: null,
  updated: "2026-01-01",
  progress: false,
  source: null,
  formatOnly: false,
};
const b: Card = {
  ...a,
  id: "b",
  body: "Keep answers concise",
  global: true,
  formatOnly: true,
};
const c: Card = { ...a, id: "c", progress: true };
test("recall only includes current, enabled and allowed versions, progress requires explicit choice", () => {
  const cards = [
    a,
    b,
    c,
    { ...a, id: "past", expires: "2000-01-01" },
    { ...a, id: "inactive", enabled: false },
  ];
  expect(selectCards(cards, "", false, [], [])).toEqual([b]);
  expect(selectCards(cards, "blue-marker", false, [], [])).toEqual([a, b]);
  expect(selectCards(cards, "", true, ["c.1", "a.1"], [])).toEqual([b]);
  expect(selectCards(cards, "", false, ["c.1"], ["a.1"])).toEqual([c, b]);
  expect(selectCards(cards, "", false, ["c.0"], [])).toEqual([b]);
});
function App({
  conversation,
  commandSend,
  limited = false,
  skip = false,
  leaf,
}: {
  conversation?: string;
  limited?: boolean;
  skip?: boolean;
  leaf?: string;
  commandSend?: boolean;
}) {
  const m = usePersonalMemory({
    active: true,
    general: true,
    conversation,
    commandSend,
    skip,
    limited,
    leaf,
    question: "blue-marker",
    locked: false,
    provider: { baseUrl: "https://local.invalid", model: "plain" },
  });
  return (
    <>
      {m.tools}
      {m.dialog}
      {m.strip}
      <output data-testid="sent">{m.refs.map((c) => c.id).join(",")}</output>
    </>
  );
}
test("first draft assignment keeps unchecked cards out of a send", async () => {
  invoke.mockResolvedValue({ cards: [a], suggestions: false });
  const { rerender } = render(<App />);
  await screen.findByText("blue-marker");
  fireEvent.click(screen.getByRole("checkbox", { hidden: true }));
  rerender(<App conversation="new" />);
  await waitFor(() => expect(screen.getByTestId("sent").textContent).toBe(""));
});
test("temporary dialog never creates a conversation, never passes memory and discards on close", async () => {
  invoke.mockImplementation((cmd) =>
    Promise.resolve(
      cmd === "assistant_temporary"
        ? { text: "synthetic reply", finishReason: "stop" }
        : { cards: [a], suggestions: false },
    ),
  );
  render(<App />);
  await screen.findByText("blue-marker");
  fireEvent.click(screen.getByText("临时聊天"));
  fireEvent.change(screen.getByLabelText("临时问题"), {
    target: { value: "temporary only" },
  });
  fireEvent.click(screen.getByText("发送"));
  await screen.findByText("synthetic reply");
  expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
    "assistant_memories",
    "assistant_temporary",
  ]);
  expect(invoke.mock.calls[1][1]).toMatchObject({
    question: "temporary only",
    previous: [],
  });
  expect(JSON.stringify(invoke.mock.calls[1][1])).not.toContain("blue-marker");
  fireEvent.click(screen.getByText("结束并清空"));
  fireEvent.click(screen.getByText("继续聊天"));
  expect(screen.getByText("synthetic reply")).toBeTruthy();
  fireEvent.click(screen.getByText("结束并清空"));
  fireEvent.click(screen.getAllByText("结束并清空").at(-1)!);
  fireEvent.click(screen.getByText("临时聊天"));
  expect(screen.queryByText("synthetic reply")).toBeNull();
});
test("thread find counts current visible messages and returns to the reading position", async () => {
  const restore = vi.fn();
  function Thread() {
    const node = useRef<HTMLDivElement>(null);
    return (
      <div ref={node}>
        <ThreadFind
          container={node}
          conversation="one"
          pause={() => {}}
          restore={restore}
        />
        <div className="assistant-question">
          <p>initial</p>
        </div>
        <div className="chat-reply">
          <div className="answer-text">initial again</div>
        </div>
        <button>initial hidden</button>
      </div>
    );
  }
  render(<Thread />);
  window.dispatchEvent(
    new CustomEvent("inkstone-find-in-thread", { detail: "one" }),
  );
  fireEvent.change(await screen.findByLabelText("查找本次会话"), {
    target: { value: "initial" },
  });
  await screen.findByText("1/2");
  fireEvent.click(screen.getByLabelText("下一处"));
  expect(screen.getByText("2/2")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("返回原位置"));
  expect(restore).toHaveBeenCalledWith(0);
});
test("temporary chat respects the composer shortcut, then restores focus", async () => {
  invoke.mockImplementation((cmd) =>
    Promise.resolve(
      cmd === "assistant_temporary"
        ? { text: "ack", finishReason: "stop" }
        : { cards: [a] },
    ),
  );
  render(<App commandSend />);
  await screen.findByText("blue-marker");
  fireEvent.click(screen.getByText("临时聊天"));
  const input = screen.getByLabelText("临时问题");
  fireEvent.change(input, { target: { value: "hello" } });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true, metaKey: true });
  expect(invoke.mock.calls).toHaveLength(1);
  fireEvent.keyDown(input, { key: "Enter", metaKey: true });
  await screen.findByText("ack");
  expect(invoke.mock.calls).toHaveLength(2);
  expect(document.activeElement).toBe(input);
});
test("decision cards require an explicit selection, and correcting one replaces the current revision", async () => {
  const decision = { ...c, id: "meeting", body: "【决定】周六" };
  invoke.mockResolvedValue({ cards: [decision, b], suggestions: false });
  render(<App />);
  await screen.findByText("【决定】周六");
  expect(screen.getByTestId("sent").textContent).toBe("b");
  fireEvent.click(screen.getByText("本轮全部排除"));
  expect(screen.getByTestId("sent").textContent).toBe("");
  fireEvent.click(screen.getAllByText("更正")[0]);
  fireEvent.change(screen.getByLabelText("记住什么"), {
    target: { value: "【决定】周日" },
  });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith(
      "assistant_memories",
      expect.objectContaining({
        change: expect.objectContaining({
          previous: { id: "meeting", revision: 1 },
          body: "【决定】周日",
          progress: true,
        }),
      }),
    ),
  );
});

test.each(["length", "interrupted", "content_filter", "unknown"])(
  "temporary chat displays %s text but sends only complete exchanges",
  async (reason) => {
    invoke.mockImplementation(async (cmd, args) =>
      cmd === "assistant_temporary"
        ? {
            text: args.question + "-reply",
            finishReason: args.question === "partial" ? reason : "stop",
          }
        : { cards: [a] },
    );
    render(<App />);
    await screen.findByText("blue-marker");
    fireEvent.click(screen.getByText("临时聊天"));
    for (const question of ["first", "partial", "next"]) {
      fireEvent.change(screen.getByLabelText("临时问题"), {
        target: { value: question },
      });
      fireEvent.click(screen.getByText("发送"));
      await screen.findByText(question + "-reply");
    }
    expect(screen.getByText(/后续提问不会携带本轮/)).toBeTruthy();
    expect(invoke.mock.calls.at(-1)?.[1]).toMatchObject({
      question: "next",
      previous: [["first", "first-reply"]],
    });
  },
);

test.each([
  ["北岸阅读计划的预算", "再看北岸的安排"],
  ["濱海支出明細", "統計濱海支出"],
  ["résumé for Montréal", "Montreal revenue"],
  ["桜祭りの予算", "桜祭りを確認する"],
  ["한강유람선의 출항 일정", "한강유람선을 알려 주세요"],
  ["La reunión de Málaga", "¿Cómo sigue Malaga?"],
  ["les billets du théâtre", "Un theatre au centre"],
  ["Würzburg, 2021", "Was kostet Würzburg?"],
])("select by related words in %s without filling other slots", (body, q) => {
  const match = { ...a, id: "match", body };
  expect(selectCards([a, match, c], q, false, [], [])).toEqual([match]);
  expect(selectCards([a, match, c], q, true, [], [])).toEqual([]);
  expect(selectCards([a, match, c], q, false, [], ["match.1"])).toEqual([]);
});

test("an unrelated work item doesn't become a preference", () => {
  for (const q of [
    "",
    "art",
    "What is my project budget?",
    "昨天讨论什么？",
    "最近有哪些计划？",
  ]) {
    expect(
      selectCards(
        [
          {
            ...a,
            body: "partial, the project budget 最近有哪些计划？昨天讨论什么？",
          },
        ],
        q,
        false,
        [],
        [],
      ),
    ).toEqual([]);
  }
});

test("time bounds use local calendar weeks across the year, never sending progress automatically", () => {
  const date = new Date(2027, 0, 5, 12);
  const recent = {
    ...a,
    id: "new",
    updated: new Date(2027, 0, 4, 14).toISOString(),
  };
  const earlier = {
    ...a,
    id: "old",
    updated: new Date(2026, 11, 31, 10).toISOString(),
  };
  const p1 = { ...recent, id: "progress-latest", progress: true };
  const p2 = { ...earlier, id: "progress-earlier", progress: true };
  const ranked = rankMemory(
    [recent, earlier, p1, p2],
    "blue-marker 上周",
    false,
    [],
    [],
    date,
  );
  expect(ranked.selected).toEqual([earlier]);
  expect(ranked.progress).toEqual([p2, p1]);
  expect(
    rankMemory([recent, earlier], "blue-marker hier", false, [], [], date)
      .selected,
  ).toEqual([recent]);
  expect(
    rankMemory([recent, earlier], "지난주 blue-marker", false, [], [], date)
      .selected,
  ).toEqual([earlier]);
  expect(
    rankMemory([recent, earlier], "last month", false, [], [], date).selected,
  ).toEqual([]);
});

test("a new session previews and can explicitly resume saved progress without saving or invoking chat", async () => {
  const item = { ...c, body: "【待确认】北岸路线", id: "route" };
  invoke.mockResolvedValue({
    cards: [item, { ...item, id: "old", expires: "2001-01-01" }],
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /接着上次做/ }));
  expect(screen.getByTestId("sent").textContent).toBe("");
  expect(screen.getByRole("dialog").textContent).toContain("北岸路线");
  fireEvent.click(screen.getByRole("button", { name: "仅本轮使用" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByTestId("sent").textContent).toBe("route");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByTestId("sent").textContent).toBe("");
  expect(invoke.mock.calls.map(([name]) => name)).toEqual([
    "assistant_memories",
  ]);
});

test("changing branch or restricting context revokes a manual choice", async () => {
  invoke.mockResolvedValue({ cards: [c] });
  const { rerender } = render(<App />);
  for (const props of [
    { limited: true },
    { skip: true },
    { leaf: "different" },
  ]) {
    const check = await screen.findByRole("checkbox", { hidden: true });
    fireEvent.click(check);
    expect(screen.getByTestId("sent").textContent).toBe("c");
    rerender(<App {...props} />);
    expect(screen.getByTestId("sent").textContent).toBe("");
    rerender(<App />);
    expect(screen.getByTestId("sent").textContent).toBe("");
  }
});

test("copying a filtered memory excludes other cards and zero matches cannot be copied", async () => {
  invoke.mockResolvedValue({cards:[a,b],suggestions:false});
  render(<App/>);
  await screen.findByText("blue-marker");
  fireEvent.click(screen.getByText("管理记忆"));
  const find = await screen.findByLabelText("搜索记忆");
  fireEvent.change(find, {target:{value:"blue-marker"}});
  const clipboard = vi.fn().mockResolvedValue(undefined);
  const old = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {configurable:true, value:{writeText:clipboard}});
  try {
    fireEvent.click(screen.getByText("复制当前结果 1 条"));
    expect(JSON.parse(clipboard.mock.calls[0][0]).map((card:Card) => card.body)).toEqual(["blue-marker"]);
    expect(screen.getByText("复制全部 2 条")).toBeTruthy();
    fireEvent.change(find,{target:{value:"no matches"}});
    expect((screen.getByText("复制当前结果 0 条") as HTMLButtonElement).disabled).toBe(true);
  } finally {
    if (old) Object.defineProperty(navigator,"clipboard",old);
    else Reflect.deleteProperty(navigator,"clipboard");
  }
});
