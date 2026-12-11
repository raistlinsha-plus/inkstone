// @vitest-environment jsdom
import { useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { LibraryDocument } from "../library";
import WikiDocumentPicker from "./WikiDocumentPicker";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function file(id: string, title: string): LibraryDocument {
  return {
    id,
    title,
    path: title,
    source: "",
    projectId: "space",
    status: "ready",
    updated: 0,
    opened: 0,
  };
}
function Picker({
  docs,
  mode,
  authorized = [],
}: {
  docs: LibraryDocument[];
  mode: "office" | "topic";
  authorized?: string[];
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  return (
    <WikiDocumentPicker
      documents={docs}
      selectedIds={ids}
      filter={filter}
      mode={mode}
      authorized={authorized}
      onFilter={setFilter}
      onChange={setIds}
      busy={false}
    />
  );
}
test("office distinguishes folders, preserves selections across filters and caps individual choices", async () => {
  const docs = [
    file("a", "接口周报.md"),
    file("b", "接口周报.md"),
    ...Array.from({ length: 108 }, (_, i) =>
      file(String(i), `客户反馈${i}.md`),
    ),
  ];
  vi.mocked(invoke).mockResolvedValue({
    locations: { a: "研发/本周", b: "归档/上周" },
  });
  render(<Picker mode="office" docs={docs} />);
  const query = screen.getByRole("searchbox");
  fireEvent.change(query, { target: { value: " 接口 " } });
  fireEvent.click(
    await screen.findByRole("checkbox", { name: "接口周报.md · 研发/本周" }),
  );
  fireEvent.change(query, { target: { value: "反馈1" } });
  for (const id of [1, 10, 11, 12])
    fireEvent.click(screen.getByRole("checkbox", { name: `客户反馈${id}.md` }));
  expect(
    (
      screen.getByRole("checkbox", {
        name: "客户反馈13.md",
      }) as HTMLInputElement
    ).disabled,
  ).toBe(true);
  const toggle = screen.getByRole("button", { name: "查看已选" });
  fireEvent.click(toggle);
  expect(screen.getAllByRole("checkbox")).toHaveLength(5);
  expect(
    (
      screen.getByRole("checkbox", {
        name: "接口周报.md · 研发/本周",
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
  toggle.focus();
  fireEvent.keyDown(toggle, { key: "Escape" });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("searchbox")),
  );
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe(
    "反馈1",
  );
});
test("topic capacity applies to the union, keeping already authorized sources selectable at 1000", async () => {
  const authorized = Array.from({ length: 999 }, (_, i) => String(i));
  vi.mocked(invoke).mockResolvedValue({ locations: {} });
  render(
    <Picker
      mode="topic"
      docs={[
        file("0", "旧来源.md"),
        file("a", "新来源A.md"),
        file("b", "新来源B.md"),
      ]}
      authorized={authorized}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "新来源A.md" }));
  expect(
    (screen.getByRole("checkbox", { name: "新来源B.md" }) as HTMLInputElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "旧来源.md" }));
  expect(
    (screen.getByRole("checkbox", { name: "旧来源.md" }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "新来源A.md" }));
  expect(
    (screen.getByRole("checkbox", { name: "新来源B.md" }) as HTMLInputElement)
      .disabled,
  ).toBe(false);
  await screen.findAllByText(/空间根目录/);
});
