// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Turn, Conversation } from "../assistant/types";
import { priorDiscussion } from "./decisionDiscussion";
import { DiscussionPicker } from "./DiscussionPicker";
afterEach(cleanup);

const turn = (id: string, parent: string | null): Turn => ({
  id,
  parentTurnId: parent,
  question: id,
  selectedCandidateId: "ok",
  createdAt: "2026-01-01T12:00:00Z",
  sources: { projectId: "space" },
  candidates: [
    {
      id: "ok",
      requestId: "r",
      createdAt: "2026-01-01T12:00:04Z",
      status: "complete",
      error: null,
      response: {
        text: "answer " + id,
        warning: null,
        sources: [],
        finishReason: "stop",
      },
    },
  ],
});
it("only offers completed earlier turns from the selected branch and project", () => {
  const a = turn("a", null),
    b = turn("b", "a"),
    c = turn("c", "b");
  const conversation = {
    turns: [a, b, c, turn("other", "a")],
    activeLeafId: "c",
  } as Conversation;
  expect(
    priorDiscussion(conversation, b, "space", true).map((x) => x.question),
  ).toEqual(["a"]);
  expect(
    priorDiscussion(conversation, c, "space", false).map((x) => x.question),
  ).toEqual(["b", "a"]);
  b.candidates[0].status = "source_changed";
  expect(
    priorDiscussion(conversation, c, "space", true).map((x) => x.question),
  ).toEqual(["a"]);
  for (const scope of [
    { projectId: "other" },
    { image: { documentId: "f", mode: "ocr" as const } },
    { attachments: ["f"] },
  ]) {
    a.sources = scope;
    expect(priorDiscussion(conversation, c, "space", false)).toEqual([]);
  }
  a.sources = undefined;
  expect(priorDiscussion(conversation, c, "space", true)).toEqual([]);
  c.sources = { documentIds: ["visible"] };
  expect(priorDiscussion(conversation, c, "space", false)).toEqual([]);
  a.sources = { documentIds: ["visible"] };
  expect(priorDiscussion(conversation, c, "space", false)).toHaveLength(1);
});
it("keeps speakers separate and appends only the chosen passage to the intended section", async () => {
  const append = vi.fn();
  const current = {
    question: "如何选择",
    askedAt: "",
    answer: "本轮",
    answeredAt: "",
  };
  render(
    <DiscussionPicker
      current={current}
      previous={[{ ...current, question: "上次提问", answer: "前段\n\n后段" }]}
      fields={{ reason: "", counter: "已有异议", pending: "" }}
      labels={{ reason: "理由", counter: "异议", pending: "未知" }}
      append={append}
    />,
  );
  fireEvent.click(screen.getByText("从讨论中摘录"));
  const [turnSelect, kind] = await screen.findAllByRole("combobox");
  fireEvent.change(turnSelect, { target: { value: "1" } });
  fireEvent.change(kind, { target: { value: "counter" } });
  expect(append).not.toHaveBeenCalled();
  const add = screen.getAllByRole("button", { name: "异议" });
  fireEvent.click(add[2]);
  expect(append).toHaveBeenCalledWith(
    "counter",
    "已有异议\n\n【模型回答】 后段",
  );
  fireEvent.click(add[0]);
  expect(append).toHaveBeenCalledWith(
    "counter",
    "已有异议\n\n【我的提问】 上次提问",
  );
});
