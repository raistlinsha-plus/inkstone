// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import ConversationSidebar from "./ConversationSidebar";
import { ConversationHeader } from "./ConversationHeader";
import type { AssistantController, ConversationTarget } from "./useAssistant";

afterEach(cleanup);
const rows = [
  {id:"a", title:"本文", revision:3, turnCount:2},
  {id:"b", title:"旧资料", revision:7, turnCount:1},
];
const expected = {id:"b", title:"旧资料", revision:7, workspaceKey:"general:", active:false};
function fixture() {
  const search = vi.fn().mockResolvedValue(rows);
  const rename = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(false);
  const reviewRemoval = vi.fn(async (target: ConversationTarget) => ({target, counts:[3,1,2]}));
  const controller = {
    conversation:{...rows[0], turns:[]}, summaries:rows, workspaceKey:"general:",
    general:true, search, rename, reviewRemoval, remove, isRunning:() => false,
  } as unknown as AssistantController;
  const props = {controller, disabled:false, onNew:vi.fn(), onSelect:vi.fn()};
  return {props, search, rename, remove, reviewRemoval};
}

test("the row menu handles right click and keyboard without opening another chat", async () => {
  const {props, rename} = fixture();
  render(<ConversationSidebar {...props}/>);
  const row = screen.getByRole("button", {name:"旧资料"});
  const more = screen.getByRole("button", {name:"更多会话操作 · 旧资料"});
  fireEvent.contextMenu(row,{clientX:180,clientY:110});
  expect(document.activeElement?.textContent).toBe("重命名会话");
  fireEvent.keyDown(document.activeElement!,{key:"ArrowDown"});
  expect(document.activeElement?.textContent).toBe("删除会话…");
  fireEvent.keyDown(document.activeElement!,{key:"Escape"});
  expect(document.activeElement).toBe(more);
  fireEvent.keyDown(row,{key:"F10",shiftKey:true});
  fireEvent.click(screen.getByRole("menuitem",{name:"重命名会话"}));
  const input = screen.getByLabelText("会话标题");
  fireEvent.change(input,{target:{value:"  "}});
  expect((screen.getByText("保存标题") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input,{target:{value:"  新标题  "}});
  fireEvent.click(screen.getByText("保存标题"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(rename).toHaveBeenCalledWith(expected,"新标题");
  expect(props.onSelect).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(more);
});

test("failure keeps the approved title and removal requires a fresh review", async () => {
  const {props, remove, reviewRemoval} = fixture();
  remove.mockRejectedValueOnce("REVISION_CONFLICT:会话已变化，请刷新后重试。");
  render(<ConversationSidebar {...props}/>);
  fireEvent.click(screen.getByLabelText("更多会话操作 · 旧资料"));
  fireEvent.click(screen.getByRole("menuitem",{name:"删除会话…"}));
  expect((await screen.findByRole("status")).textContent).toContain("删除改稿 2");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("删除此会话"));
  expect((await screen.findByRole("alert")).textContent).toBe("会话已变化，请刷新后重试。");
  expect(remove).toHaveBeenCalledWith(false,[3,1,2],expected);
  expect(screen.queryByText("删除此会话")).toBeNull();
  fireEvent.click(screen.getByText("重新核对"));
  await screen.findByRole("status");
  expect(reviewRemoval).toHaveBeenCalledTimes(2);
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByText("删除此会话"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(remove).toHaveBeenLastCalledWith(true,[3,1,2],expected);
  expect(props.onSelect).not.toHaveBeenCalled();
  expect(props.onNew).not.toHaveBeenCalled();
});

test("a queued chat still opens but cannot be modified until generation ends", () => {
  const {props} = fixture();
  render(<ConversationSidebar {...props} running={id=>id==="b"}/>);
  const row = screen.getByRole("button", {name:"旧资料"});
  fireEvent.contextMenu(row);
  expect(screen.queryByRole("menu")).toBeNull();
  expect((screen.getByLabelText("更多会话操作 · 旧资料") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(row);
  expect(props.onSelect).toHaveBeenCalledWith("b");
});

test("history manages an inactive row without leaving the search or resetting the editor", async () => {
  const {props, search, rename, remove} = fixture();
  render(<ConversationHeader {...props} expanded onExpand={vi.fn()} onActivate={vi.fn()} onError={vi.fn()}/>);
  fireEvent.click(screen.getByLabelText("会话"));
  fireEvent.click(await screen.findByLabelText("改名 · 旧资料"));
  fireEvent.change(screen.getByLabelText("会话标题"),{target:{value:"改过的资料"}});
  fireEvent.click(screen.getByText("保存标题"));
  await waitFor(()=>expect(search).toHaveBeenCalledTimes(2));
  expect(rename).toHaveBeenCalledWith(expected,"改过的资料");
  fireEvent.click(await screen.findByLabelText("删除会话… · 旧资料"));
  await screen.findByRole("status");
  expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("删除问答会话");
  fireEvent.click(screen.getByText("删除此会话"));
  await waitFor(()=>expect(search).toHaveBeenCalledTimes(3));
  expect(remove).toHaveBeenCalledWith(true,[3,1,2],expected);
  expect(props.onNew).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("问答会话");
});
