// @vitest-environment jsdom
import { StrictMode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { setLanguagePreference } from "../../i18n";
import ChatGraphChoice from "../../assistant/ChatGraphChoice";
import { GraphContext, type Context } from "./context";
import { Ask } from "./Ask";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => {
  setLanguagePreference("zh-CN");
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const question = "许青任职于哪里？";
const options = ["白鹭社", "山丘社"].map((employer, i) => ({
  key: "key" + i,
  name: "许青",
  kind: "人物",
  title: employer + ".md",
  line: 2,
  date: "",
  quote: "任职于：" + employer,
  relevant: true,
}));
function graph(dirty = false) {
  const entities = options.map((c, i) => ({
    id: "e" + i,
    name: c.name,
    kind: c.kind,
    aliases: [],
  }));
  const facts = options.map((c, i) => ({
    id: "f" + i,
    subject: "e" + i,
    doc: "d" + i,
    predicate: "employer",
    line: c.line,
    status: "accepted",
    method: "local",
    value: c.quote.slice(4),
    quote: c.quote,
    date: "",
    hash: "hash" + i,
    object: "",
  }));
  const context = {
    projectId: "A",
    revision: "1",
    dirty,
    entities: new Map(entities.map((e) => [e.id, e])),
    docs: new Map(options.map((c, i) => ["d" + i, { title: c.title }])),
    fields: new Map([
      ["employer", { name: "任职于", id: "employer", from: "人物" }],
    ]),
    g: { facts, entities, schema: { fields: [] } },
    alive: () => true,
    run: (fn: () => Promise<void>) => void fn(),
    conflicts: new Set(),
  } as unknown as Context;
  return render(
    <StrictMode>
      <GraphContext.Provider value={context}>
        <Ask initial={question} autoAsk />
      </GraphContext.Provider>
    </StrictMode>,
  );
}
const ambiguous = {
  text: "同名",
  status: "ambiguous",
  candidates: ["f0", "f1"],
  ids: [],
  choices: options.map((option, i) => ({
    key: option.key,
    entityId: "e" + i,
    factId: "f" + i,
    relevant: true,
  })),
};
const submit = () =>
  screen.getByRole("button", { name: "仅用于本次查询" }) as HTMLButtonElement;
test("save-and-ask runs exactly once, then resubmits the original question with a single matching choice", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce(ambiguous)
    .mockResolvedValueOnce({
      text: "许青 → 任职于 → 白鹭社",
      status: "full",
      ids: ["f0"],
      anchor: "",
    });
  graph();
  const rows = await screen.findAllByRole("radio");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(submit().disabled).toBe(true);
  fireEvent.click(rows[0]);
  fireEvent.click(submit());
  await screen.findByText("许青 → 任职于 → 白鹭社");
  expect(invoke).toHaveBeenLastCalledWith("graph_ask", {
    projectId: "A",
    question,
    expected: "1",
    choice: "key0",
  });
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByText("继续追问")).toBeNull();
  vi.mocked(invoke).mockResolvedValueOnce(ambiguous);
  fireEvent.click(screen.getByRole("button", { name: "重新选择" }));
  await screen.findAllByRole("radio");
  expect(submit().disabled).toBe(true);
  expect(invoke).toHaveBeenLastCalledWith("graph_ask", {
    projectId: "A",
    question,
    expected: "1",
  });
});
test("editing, cancelling and dirty drafts never apply a previous match", async () => {
  vi.mocked(invoke).mockResolvedValue(ambiguous);
  graph();
  const rows = await screen.findAllByRole("radio");
  fireEvent.click(rows[1]);
  const field = screen.getByRole("textbox", { name: "图谱问题" });
  fireEvent.change(field, { target: { value: "其他问题" } });
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.change(field, { target: { value: question } });
  expect(submit().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.queryByRole("radio")).toBeNull();
  cleanup();
  graph(true);
  await new Promise((resolve) => setTimeout(resolve, 15));
  expect(invoke).toHaveBeenCalledTimes(1);
});
test("space Q&A loads authorized choices by active candidate only and discards them on source changes", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ choices: options })
    .mockRejectedValueOnce("changed");
  render(
    <ChatGraphChoice
      conversationId="c"
      candidateId="a"
      general
      onOpen={vi.fn()}
    />,
  );
  fireEvent.click((await screen.findAllByRole("radio"))[1]);
  fireEvent.click(submit());
  await screen.findByText(/当前问题或原文无法重新核对/);
  expect(invoke).toHaveBeenLastCalledWith("graph_resolve_chat", {
    conversationId: "c",
    candidateId: "a",
    general: true,
    choice: "key1",
  });
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByText(/山丘社/)).toBeNull();
});
test("chat preview has its own checked sources, works in English, and can be dismissed", async () => {
  setLanguagePreference("en");
  const row = { id: 2, title: "A", startLine: 2, text: "Team B" };
  const onOpen = vi.fn();
  vi.mocked(invoke)
    .mockResolvedValueOnce({ choices: options })
    .mockResolvedValueOnce({
      answer: { text: "Answer B", sources: [row] },
    });
  render(
    <ChatGraphChoice
      conversationId="c"
      candidateId="a"
      general={false}
      onOpen={onOpen}
    />,
  );
  fireEvent.click((await screen.findAllByRole("radio"))[1]);
  fireEvent.click(
    screen.getByRole("button", { name: "Use for this question" }),
  );
  await screen.findByText("Answer B");
  fireEvent.click(screen.getByRole("button", { name: /Team B/ }));
  expect(onOpen).toHaveBeenCalledWith(row, [row], expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(screen.queryByText("Answer B")).toBeNull());
});

test.each([
  ["zh-CN", "missing", "缺少回答所需的依据"],
  ["zh-CN", "conflict", "相关记录有冲突"],
  ["en", "partial", "Only some links could be verified"],
  ["en", "clarify", "Several matches are still possible"],
  ["en", "unknown raw branch value", "This record lacks the evidence"],
] as const)(
  "chat explains %s %s without showing an uncited value",
  async (lang, unresolved, message) => {
    setLanguagePreference(lang);
    vi.mocked(invoke)
      .mockResolvedValueOnce({ choices: options })
      .mockResolvedValueOnce({ unresolved });
    render(
      <ChatGraphChoice
        conversationId="c"
        candidateId="a"
        general
        onOpen={vi.fn()}
      />,
    );
    fireEvent.click((await screen.findAllByRole("radio"))[0]);
    fireEvent.click(
      screen.getByRole("button", {
        name: /仅用于本次查询|Use for this question/,
      }),
    );
    await screen.findByText(message, { exact: false });
    expect(screen.queryByText(unresolved)).toBeNull();
    expect(screen.queryByRole("button", { name: /Line|第 2 行/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: /重选主体|Choose again/ }),
    ).toBeTruthy();
  },
);
