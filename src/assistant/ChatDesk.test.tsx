// @vitest-environment jsdom
import { afterEach, it, expect, vi } from "vitest";
import {
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import ChatDesk from "./ChatDesk";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../Answer", () => ({
  default: ({ text }: { text: string }) => <div>{text}</div>,
}));
const fill = vi.fn(),
  choose = vi.fn();
function Test({ draft = "" }: { draft?: string }) {
  const input = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <textarea ref={input} defaultValue={draft} aria-label="message" />
      <ChatDesk
        input={input}
        draft={draft}
        disabled={false}
        selected="A"
        choose={choose}
        fill={fill}
        catalog={{
          revision: 1,
          defaults: { chat: "A" },
          services: ["A", "B", "C", "D"].map((id) => ({
            id,
            enabled: true,
            hasKey: true,
            name: id,
            address: "https://" + id + ".example",
            models: [{ id: "shared", reference: id, uses: ["chat"] }],
          })),
        }}
      />
    </>
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});
it("slash respects composition, prepends only after selection and never sends", () => {
  render(<Test />);
  const field = screen.getByLabelText("message");
  fireEvent.keyDown(field, { key: "/", isComposing: true });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.keyDown(field, { key: "/" });
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "润色" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(fill).toHaveBeenCalledWith(expect.stringContaining("语气"));
  expect(invoke).not.toHaveBeenCalled();
});
it("compares confirmed destinations only, retries just one failure and preserves draft", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ text: "Answer A", finishReason: "stop" })
    .mockRejectedValueOnce("offline")
    .mockResolvedValueOnce({ text: "Answer B", finishReason: "stop" });
  render(<Test draft="hello" />);
  fireEvent.click(screen.getByText("模型对比"));
  const boxes = screen.getAllByRole("checkbox");
  fireEvent.click(boxes[2]);
  expect((boxes[3] as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(boxes[2]);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(/发送给/));
  await screen.findByText("Answer A");
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(vi.mocked(invoke).mock.calls[1][1]).toEqual({
    reference: "B",
    model: "shared",
    address: "https://B.example",
    requestId: expect.stringMatching(/^temp-compare-/),
    question: "hello",
  });
  fireEvent.click(screen.getByText("仅重试此模型"));
  await screen.findByText("Answer B");
  fireEvent.click(screen.getAllByText("后续用此模型")[1]);
  expect(choose).toHaveBeenCalledWith("B");
  expect(fill).not.toHaveBeenCalled();
});
it("unmount cancels both pending comparison requests", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "compare_question") return new Promise(() => {});
  });
  const v = render(<Test draft="x" />);
  fireEvent.click(screen.getByText("模型对比"));
  fireEvent.click(screen.getByText(/发送给/));
  v.unmount();
  await waitFor(() =>
    expect(
      vi.mocked(invoke).mock.calls.filter((c) => c[0] === "cancel_chat"),
    ).toHaveLength(2),
  );
});
it("never silently truncates the original question when adding a recipe", () => {
  render(<Test draft={"x".repeat(1500)} />);
  fireEvent.click(screen.getByText("提示词"));
  fireEvent.click(screen.getByText("校对润色"));
  expect(screen.getByRole("alert").textContent).toContain("1500");
  expect(fill).not.toHaveBeenCalled();
});
