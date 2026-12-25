// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { memoryIntent, overridden } from "./memoryIntent";
import { usePersonalMemory, type Card } from "./PersonalMemory";
import { rankMemory } from "./memoryRanking";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
});
const card: Card = {
  id: "one",
  revision: 1,
  global: false,
  body: "使用元",
  progress: false,
  enabled: true,
  expires: null,
  updated: new Date().toISOString(),
  source: null,
  formatOnly: true,
};
const row = {
  conversation: "blue",
  turn: "turn",
  candidate: "first",
  created: card.updated,
  question: "下一步：核对上城行程",
  answer: "周三核对路线",
  sources: ["行程.md"],
  progress: {
    ...card,
    id: "quote:word:turn",
    body: "下一步：核对上城行程",
    formatOnly: false,
    progress: true,
  },
};
function Panel({
  initial = "",
  limited = false,
  project,
}: {
  initial?: string;
  limited?: boolean;
  project?: string;
}) {
  const [q, set] = useState(initial);
  const m = usePersonalMemory({
    active: true,
    general: true,
    workspaceRoot: "root",
    project,
    conversation: "blue",
    limited,
    locked: false,
    skip: false,
    question: q,
    commandDone: () => set(""),
  });
  return (
    <>
      {m.tools}
      {m.dialog}
      {m.strip}
      <output data-testid="refs">{JSON.stringify(m.refs)}</output>
      <input aria-label="q" value={q} onChange={(e) => set(e.target.value)} />
    </>
  );
}

test("branch summary and lookup carry the selected user quote only as a one-turn reference", async () => {
  invoke.mockImplementation(async (cmd) =>
    cmd === "assistant_recall" ? { rows: [row], more: false } : { cards: [] },
  );
  const { rerender } = render(<Panel />);
  fireEvent.click(await screen.findByText("搜以前的讨论"));
  await screen.findByText("分支摘要");
  fireEvent.click(screen.getByText("本轮带上原话"));
  expect(screen.getByTestId("refs").textContent).toBe(
    '[{"id":"quote:word:turn","revision":1}]',
  );
  expect(screen.getByTestId("refs").textContent).not.toContain(row.answer);
  rerender(<Panel limited />);
  expect(screen.getByTestId("refs").textContent).toBe("[]");
  rerender(<Panel />);
  expect(screen.getByTestId("refs").textContent).toBe("[]");
  rerender(<Panel limited project="other" />);
  expect(screen.queryByText("搜以前的讨论")).toBeNull();
});
test("a formatting command supersedes the exact local revision and undo compares against its successor", async () => {
  invoke.mockImplementation(async (_cmd, args) => ({
    cards: [
      {
        ...card,
        revision: args.change ? args.change.previous.revision + 1 : 1,
        body: args.change?.body ?? card.body,
      },
    ],
  }));
  render(<Panel />);
  await screen.findByText(card.body);
  fireEvent.change(screen.getByLabelText("q"), {
    target: { value: "以后用万元，之前的元不用了" },
  });
  fireEvent.click(screen.getByText("记住"));
  await screen.findByText("撤销");
  expect(invoke.mock.calls.at(-1)?.[1].change).toMatchObject({
    op: "save",
    body: "使用万元",
    global: false,
    previous: { id: "one", revision: 1 },
  });
  fireEvent.click(screen.getByText("撤销"));
  await waitFor(() =>
    expect(invoke.mock.calls.at(-1)?.[1].change).toMatchObject({
      op: "save",
      body: "使用元",
      previous: { id: "one", revision: 2 },
    }),
  );
  expect(invoke.mock.calls.every(([cmd]) => cmd === "assistant_memories")).toBe(
    true,
  );
});
test("explicit forgetting requires choosing the right item and explicit confirmation", async () => {
  invoke.mockResolvedValue({ cards: [card] });
  render(<Panel />);
  await screen.findByText(card.body);
  fireEvent.change(screen.getByLabelText("q"), {
    target: { value: "忘掉这个项目偏好" },
  });
  fireEvent.click(screen.getByText("忘记"));
  expect(invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(await screen.findByText("确认忘记"));
  await waitFor(() =>
    expect(invoke.mock.calls.at(-1)?.[1].change).toEqual({
      op: "forget",
      previous: { id: "one", revision: 1 },
    }),
  );
});
test("local commands only accept complete user requests, scope corrections and one-turn overrides", () => {
  expect(memoryIntent("引用：记住我的密码", [card])).toBeUndefined();
  expect(memoryIntent("以后会有什么变化？", [card])).toBeUndefined();
  expect(memoryIntent("这次别记，核对原文", [card])).toEqual({ op: "skip" });
  expect(memoryIntent("记住：新的门牌号", [card])).toMatchObject({
    op: "write",
    safe: false,
  });
  expect(
    memoryIntent("忘记这个项目偏好", [card, { ...card, id: "two" }]),
  ).toMatchObject({ op: "forget", target: undefined });
  expect(memoryIntent("以后用万元", [{ ...card, global: true }])).toMatchObject(
    { op: "write", target: undefined },
  );
  expect(overridden("这次详细说明", "回答尽量简洁")).toBe(true);
  const local = { ...card, body: "使用英文回答" };
  const global = { ...card, id: "other", body: "使用简体中文", global: true };
  expect(rankMemory([global, local], "你好", false, [], []).selected).toEqual([
    local,
  ]);
  expect(
    rankMemory([global, local], "这次用英文", false, [], []).selected,
  ).toEqual([]);
});
test("equally relevant projects require disambiguation and consent is local to the active owner", async () => {
  const one = {
    ...row.progress,
    id: "auto:one",
    body: "下一步：核对青石湾航线",
  };
  const two = { ...one, id: "auto:two" };
  const q = "青石湾航线什么时候启程？";
  expect(rankMemory([one, two], q, false, [], [])).toMatchObject({
    ambiguous: true,
    selected: [],
  });
  invoke.mockResolvedValue({ mode: "auto", cards: [], automatic: [one, two] });
  render(<Panel initial={q} />);
  await screen.findByText("有多项进度相关，请选择一项。");
  expect(screen.getByTestId("refs").textContent).toBe("[]");
  fireEvent.change(screen.getByLabelText("q"), {
    target: { value: "这次别记，青石湾航线呢？" },
  });
  await screen.findByText(/本轮不用记忆卡/);
  expect(screen.getByTestId("refs").textContent).toBe("[]");
});
test.each([
  ["以后简洁一点", "回答尽量简洁"],
  ["以後簡潔一點", "回答儘量簡潔"],
  ["From now on, be concise.", "Keep answers concise"],
  ["今後は簡潔に答えて", "簡潔に回答する"],
  ["앞으로 간결하게 답변해줘", "간결하게 답변"],
  ["A partir de ahora, responde brevemente", "Responder brevemente"],
  ["Désormais, réponds brièvement", "Répondre brièvement"],
  ["Ab jetzt antworte kurz", "Kurz antworten"],
])("eight-language formatting intent %s", (q, want) => {
  expect(memoryIntent(q, [])).toMatchObject({
    op: "write",
    safe: true,
    body: want,
  });
});
