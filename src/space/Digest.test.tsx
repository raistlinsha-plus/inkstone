// @vitest-environment jsdom
import {
  cleanup,
  render,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, test, expect, vi } from "vitest";
import { setLanguagePreference } from "../i18n";
import Digest from "./Digest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
});
const props = {
  project: "space",
  documents: ["a", "b", "c"].map((id, i) => ({
    id,
    title: id + ".md",
    path: id + ".md",
    source: "",
    projectId: i === 2 ? "foreign" : "space",
    opened: 1,
    updated: i,
    status: "ready" as const,
  })),
};
const report = {
  enabled: true,
  watch: "",
  token: "v1",
  checked: 2,
  skipped: 1,
  rows: props.documents.map(({ id }) => ({
    id,
    hash: id + "-1",
    match: id !== "b",
    new: true,
  })),
};
test("a filtered draft and read acknowledgements include only shown versions from the active space", async () => {
  setLanguagePreference("en");
  invoke.mockResolvedValue(report);
  const { container } = render(<Digest {...props} />);
  await screen.findByText("a.md");
  expect(screen.queryByText("c.md")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Draft update/ }));
  const draft = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(draft.value).toContain("a.md");
  expect(draft.value).not.toContain("b.md");
  expect(container.querySelector('[data-rules-dirty="true"]')).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Discard draft/ }));
  fireEvent.click(screen.getByRole("button", { name: /Mark shown/ }));
  await waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("space_digest", {
      request: expect.objectContaining({ token: "v1", seen: { a: "a-1" } }),
    }),
  );
});
test("disabled briefings never show an alert or start tracking on their own", async () => {
  invoke.mockResolvedValue({ enabled: false, token: "none" });
  const { container } = render(<Digest {...props} compact />);
  await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
  expect(invoke.mock.calls[0][1].request.action).toBe("read");
  expect(container.textContent).toBe("");
});
