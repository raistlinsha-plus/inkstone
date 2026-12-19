// @vitest-environment jsdom
import {
  fireEvent,
  render,
  screen,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import QuickNote from "./shell/QuickNote";
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
const props = () => ({
  library: "private",
  projects: [{ id: "space", title: "手记" }],
  begin: vi.fn(() => true),
  end: vi.fn(),
  saved: vi.fn(),
  close: vi.fn(),
});
const type = (text: string) =>
  fireEvent.change(screen.getByLabelText("快记正文"), {
    target: { value: text },
  });
test("local drafts keep the original destination and recover after a failed write", async () => {
  const p = props();
  const one = render(<QuickNote {...p} />);
  type("周末看海\n- 带相机");
  vi.mocked(confirm).mockResolvedValueOnce(false);
  fireEvent.click(screen.getByText("丢弃草稿"));
  await waitFor(() =>
    expect((screen.getByText("丢弃草稿") as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect(confirm).toHaveBeenCalledOnce();
  one.unmount();
  render(
    <QuickNote
      {...p}
      projects={[{ id: "new", title: "工作" }, ...p.projects]}
      current="new"
    />,
  );
  vi.mocked(invoke)
    .mockRejectedValueOnce("busy")
    .mockResolvedValueOnce({ id: "a" });
  const body = screen.getByLabelText("快记正文");
  fireEvent.keyDown(body, { key: "Enter", ctrlKey: true, isComposing: true });
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("保存笔记"));
  await screen.findByRole("alert");
  expect(p.saved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("保存并打开"));
  await waitFor(() => expect(p.saved).toHaveBeenCalledWith({ id: "a" }, true));
  expect(invoke).toHaveBeenLastCalledWith("library_create_document", {
    projectId: "space",
    title: "周末看海.md",
    content: "周末看海\n- 带相机\n",
  });
  expect(localStorage.getItem("inkstone:quick-note:v1:private")).toBeNull();
  expect(p.end).toHaveBeenCalledTimes(2);
});
test("no space is created until save, even two clicks create one", async () => {
  const p = props();
  render(<QuickNote {...p} projects={[]} />);
  type("纸鱼");
  expect(invoke).not.toHaveBeenCalled();
  vi.mocked(invoke)
    .mockResolvedValueOnce({ id: "space", title: "我的笔记" })
    .mockResolvedValueOnce({ id: "fish" });
  const save = screen.getByText("保存笔记");
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() =>
    expect(p.saved).toHaveBeenCalledWith({ id: "fish" }, false),
  );
  expect(invoke).toHaveBeenCalledTimes(2);
});
