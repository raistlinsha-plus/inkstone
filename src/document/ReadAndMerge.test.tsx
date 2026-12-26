// @vitest-environment jsdom
import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import {test,expect,vi,afterEach} from "vitest";
import {MergeDraft,LongReader} from "./ReadAndMerge";
const invoke=vi.hoisted(()=>vi.fn());
vi.mock("../platform/ipc",()=>({invoke}));
afterEach(()=>{cleanup();invoke.mockReset()});
test("keeps a combined draft on a second disk change and saves only after rechecking",async()=>{
  const apply=vi.fn().mockResolvedValue(undefined),close=vi.fn();
  const latest={hash:"two",content:"来自磁盘。再改一次。"};
  invoke.mockResolvedValueOnce({hash:"one",content:"来自磁盘。"}).mockResolvedValue(latest);
  render(<MergeDraft file={{path:"x.md",base:"旧稿。",draft:"我的句子。"}} close={close} apply={apply}/>);
  fireEvent.click(await screen.findByText("保留我的草稿"));
  const combined="我的句子。来自磁盘。";
  fireEvent.change(screen.getByLabelText("最终稿预览与编辑"),{target:{value:combined}});
  fireEvent.click(screen.getByText("确认合并并保存"));
  await screen.findByText(/磁盘再次变更/);
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue(combined)).toBeTruthy();
  fireEvent.click(screen.getByText("保留当前合并稿，重新比较"));
  fireEvent.click(screen.getByText("保留我的草稿"));
  const result=combined+"再改一次。";
  fireEvent.change(screen.getByLabelText("最终稿预览与编辑"),{target:{value:result}});
  fireEvent.click(screen.getByText("确认合并并保存"));
  await waitFor(()=>expect(apply).toHaveBeenCalledWith(result,latest.content,latest.hash));
  expect(close).toHaveBeenCalledOnce();
});
test("keeps previous text on a page error, retries with the stamp and reopens a changed file",async()=>{
  const first={text:"原第一段",size:4000,pages:3,stamp:"old"};
  invoke.mockResolvedValueOnce(first).mockRejectedValueOnce(Error("读取失败")).mockResolvedValueOnce({...first,text:"原第二段"})
    .mockRejectedValueOnce(Error("文档已变化，请关闭后重新打开。")).mockResolvedValueOnce({...first,text:"新第一段",stamp:"new"});
  render(<LongReader path="long.log" root="workspace" close={vi.fn()}/>);
  await screen.findByText("原第一段");
  fireEvent.click(screen.getByLabelText("下一段"));
  await screen.findByRole("alert");
  expect(screen.getByText("原第一段")).toBeTruthy();
  fireEvent.click(screen.getByText("重试本段"));
  await screen.findByText("原第二段");
  expect(invoke.mock.calls[2][1]).toMatchObject({page:1,stamp:"old"});
  fireEvent.click(screen.getByLabelText("下一段"));
  fireEvent.click(await screen.findByText("从当前版本重新打开"));
  await screen.findByText("新第一段");
  expect(invoke.mock.calls[4][1]).toMatchObject({page:0,stamp:undefined});
});

test("manual full-text editing preserves Windows line endings",async()=>{
  const apply=vi.fn().mockResolvedValue(undefined);
  invoke.mockResolvedValue({hash:"one",content:"A\r\nB\r\n"});
  render(<MergeDraft file={{path:"x.md",base:"A\r\nB\r\n",draft:"C\r\nB\r\n"}} close={vi.fn()} apply={apply}/>);
  fireEvent.change(await screen.findByLabelText("最终稿预览与编辑"),{target:{value:"D\nB\n"}});
  fireEvent.click(screen.getByText("确认合并并保存"));
  await waitFor(()=>expect(apply).toHaveBeenCalledWith("D\r\nB\r\n","A\r\nB\r\n","one"));
});
