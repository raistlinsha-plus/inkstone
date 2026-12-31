// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { MiniChat, MiniTrigger, setAssistantRole } from "./MiniChat";
import type { Conversation } from "./types";

const conversation: Conversation = {
  id: "1",
  title: "本周计划",
  scope: null,
  scopeLabel: "",
  archived: false,
  draft: "",
  revision: 1,
  createdAt: "",
  updatedAt: "",
  activeLeafId: "t",
  turns: [
    {
      id: "t",
      parentTurnId: null,
      question: "问题",
      createdAt: "",
      selectedCandidateId: "v1",
      candidates: ["v1", "v2"].map((id) => ({
        id,
        requestId: id,
        status: "complete",
        createdAt: "",
        error: null,
        response: {
          finishReason: "stop",
          text: "## **选中的回答** [" + id + "](https://example.invalid/)",
          sources: [],
          warning: null,
        },
      })),
    },
  ],
};
const defaults = () => ({
  conversation,
  draft: "原草稿",
  general: true,
  disabled: false,
  running: false,
  visible: true,
  model: "Local model",
  onDraft: vi.fn(),
  onExpand: vi.fn(),
  onSend: vi.fn(),
  onStop: vi.fn(),
});
function open() {
  fireEvent.keyDown(window, { code: "Space", altKey: true });
}
afterEach(() => {
  cleanup();
  setAssistantRole(null);
  localStorage.clear();
});

test("uses the active branch and one draft in both directions without sending a selection", () => {
  const props = defaults();
  function Host() {
    const [draft, setDraft] = useState(props.draft);
    return (
      <>
        <MiniTrigger />
        <output>{draft}</output>
        <MiniChat
          {...props}
          visible={false}
          requireReview
          draft={draft}
          onDraft={setDraft}
        />
      </>
    );
  }
  render(<Host />);
  fireEvent.click(screen.getByRole("button", { name: "迷你助手" }));
  expect(screen.getByText("选中的回答 v1")).toBeTruthy();
  expect(screen.queryByText("选中的回答 v2")).toBeNull();
  const input = screen.getByRole("textbox", { name: "问答草稿" });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "接着讨论" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(props.onExpand).toHaveBeenCalledOnce();
  expect(props.onSend).not.toHaveBeenCalled();
  expect(screen.getByText("接着讨论")).toBeTruthy();
  open();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe(
    "接着讨论",
  );
});

test("respects IME composition, command-enter preference and dialog boundaries", () => {
  const props = defaults();
  localStorage.setItem("inkstone.chat.submit", "command");
  const { rerender } = render(
    <>
      <div aria-modal="true" />
      <MiniChat {...props} />
    </>,
  );
  open();
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(<MiniChat {...props} />);
  fireEvent.keyDown(window, { code: "Space", altKey: true, isComposing: true });
  expect(screen.queryByRole("dialog")).toBeNull();
  open();
  const input = screen.getByRole("textbox");
  fireEvent.keyDown(input, { key: "Enter", metaKey: true, keyCode: 229 });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter", metaKey: true, shiftKey: true });
  expect(props.onSend).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter", metaKey: true });
  expect(props.onSend).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("clears the preview on blur or a changed conversation, mirrors stop and never sends a background draft", () => {
  const props = { ...defaults(), running: true, liveText: "正在生成原文" };
  const { rerender } = render(<MiniChat {...props} />);
  open();
  expect(screen.getByText("正在生成原文")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "停止生成" }));
  expect(props.onStop).toHaveBeenCalledOnce();
  fireEvent.blur(window);
  expect(screen.queryByRole("dialog")).toBeNull();
  open();
  rerender(<MiniChat {...props} conversation={{ ...conversation, id: "2" }} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(props.onSend).not.toHaveBeenCalled();
});

test.each([
  { disabled: true },
  { general: false },
  { visible: false },
  { requireReview: true },
  { conversation: { ...conversation, archived: true } },
])(
  "returns restricted and contextual drafts to the full chat (%j)",
  (overrides) => {
    const props = { ...defaults(), ...overrides };
    render(<MiniChat {...props} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "核对并继续" }));
    expect(props.onExpand).toHaveBeenCalledOnce();
    expect(props.onSend).not.toHaveBeenCalled();
  },
);

test("binding a new draft to the first saved conversation keeps its editor but a new space cannot inherit it", () => {
  const props = { ...defaults(), draft: "", scopeKey: "workspace-1" };
  const view = render(<MiniChat {...props} conversation={null} />);
  open();
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "草稿" } });
  const saved = {
    ...conversation,
    turns: [],
    activeLeafId: null,
    draft: "草稿",
  };
  view.rerender(<MiniChat {...props} draft="草稿" conversation={saved} />);
  expect(screen.getByRole("textbox")).toBe(input);
  expect(document.activeElement).toBe(input);
  view.rerender(
    <MiniChat {...props} scopeKey="workspace-2" conversation={saved} />,
  );
  expect(screen.queryByRole("textbox")).toBeNull();
});
