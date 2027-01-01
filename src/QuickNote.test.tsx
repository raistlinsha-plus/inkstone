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

test("recovered quick notes never silently switch an archived space to a new empty library", async () => {
  const p = props();
  const {unmount} = render(<QuickNote {...p}/>);
  type("新任务");
  unmount();
  render(<QuickNote {...p} projects={[]}/>);
  expect(screen.getByText(/已恢复此设备.*手记/)).toBeTruthy();
  const save = screen.getByRole<HTMLButtonElement>("button",{name:"保存笔记"});
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button",{name:"改存新空间「我的笔记」"}));
  expect(save.disabled).toBe(false);
  fireEvent.keyDown(screen.getByLabelText("快记正文"),{key:"Enter",metaKey:true,repeat:true});
  expect(invoke).not.toHaveBeenCalled();
});

test("an interrupted write blocks accidental second submission",async()=>{
  const p=props();render(<QuickNote {...p}/>);
  type("不要重复");
  vi.mocked(invoke).mockRejectedValueOnce("文档创建中断，请核对文档库");
  fireEvent.click(screen.getByText("保存笔记"));
  await screen.findByText("已核对，继续编辑");
  cleanup();
  render(<QuickNote {...p}/>);
  fireEvent.keyDown(screen.getByLabelText("快记正文"),{key:"Enter",metaKey:true});
  expect(invoke).toHaveBeenCalledTimes(1);
  expect((screen.getByText("保存笔记") as HTMLButtonElement).disabled).toBe(true);
});
test("a failed draft removal cannot revive a committed note",async()=>{
  const p=props();render(<QuickNote {...p}/>);
  type("已保存在本地");
  const remove=vi.spyOn(Storage.prototype,"removeItem").mockImplementation(()=>{throw Error("blocked")});
  try {
    vi.mocked(invoke).mockResolvedValueOnce({id:"written"});
    fireEvent.click(screen.getByText("保存笔记"));
    await waitFor(()=>expect(p.saved).toHaveBeenCalledTimes(1));
    cleanup();
    render(<QuickNote {...p}/>);
    expect((screen.getByLabelText("快记正文") as HTMLTextAreaElement).value).toBe("");
  } finally { remove.mockRestore(); }
});

test("capture an explicit selection into an existing offline draft before switching to file import",()=>{
  const p=props(),files=vi.fn();
  const app=render(<QuickNote {...p} selection={()=>"  选中的文字  "} importFiles={files}/>);
  type("草稿");
  fireEvent.click(screen.getByText("加入选段"));
  fireEvent.click(screen.getByText("导入文件…"));
  expect(files).toHaveBeenCalledWith("space");
  expect(invoke).not.toHaveBeenCalled();
  app.unmount();
  render(<QuickNote {...p}/>);
  expect((screen.getByLabelText("快记正文") as HTMLTextAreaElement).value).toBe("草稿\n\n选中的文字");
});
