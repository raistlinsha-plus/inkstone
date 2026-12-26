// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import ImageRegionEditor from "./ImageRegionEditor";
import type { ImageRegion } from "./imageRegion";
import { answerLanguage } from "./ServiceDisclosure";
import { ConversationHeader } from "./ConversationHeader";
import type { AssistantController } from "./useAssistant";
import ContextReceipt from "./ContextReceipt";
import type { Candidate, Turn } from "./types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {cleanup();vi.resetAllMocks();});

it("keeps incomplete box fields editable and never submits old bounds while a field is invalid", () => {
  function Region() {
    const [region,set] = useState<ImageRegion|null>({left:25,right:75,top:25,bottom:75});
    const [bad,invalid] = useState(false);
    return <><ImageRegionEditor url="ref" disabled={false} value={region} change={set} onInvalid={invalid}/>
      <button disabled={bad}>Submit</button></>;
  }
  render(<Region/>);
  const [left,right,top,bottom] = screen.getAllByRole("spinbutton");
  const submit = screen.getByText("Submit") as HTMLButtonElement;
  for (const field of [left,right,top,bottom]) fireEvent.change(field,{target:{value:""}});
  expect(submit.disabled).toBe(true);
  for (const [field,value] of [[left,80],[right,70],[top,5],[bottom,100]] as const) {
    fireEvent.change(field,{target:{value}});
  }
  expect(submit.disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("左边界");
  fireEvent.change(left,{target:{value:50}});
  expect(submit.disabled).toBe(false);
  expect((right as HTMLInputElement).value).toBe("70");
});

it("prefers an enabled space preference over global and supports one-turn exclusion", () => {
  const global = {key:"language",scope:"global",enabled:true,value:"en"};
  const space = {...global,scope:"space",value:"ja"};
  expect(answerLanguage([global,space],false)).toBe("空间 · 日语");
  expect(answerLanguage([global,{...space,enabled:false}],false)).toBe("全局 · 英语");
  expect(answerLanguage([global,space],true)).toBe("本轮停用 · 随提问");
});

it("shows deletion impact, defaults to keeping cards and carries the approved counts into the mutation", async () => {
  const target = {id:"c",revision:9,title:"Draft chat",active:true,workspaceKey:"general:"};
  const reviewRemoval = vi.fn().mockResolvedValue({target,counts:[2,3,1]});
  const remove = vi.fn().mockResolvedValue(undefined);
  const controller = {conversation:{id:"c",revision:9,title:"Draft chat",turns:[]},general:true,workspaceKey:"general:",reviewRemoval,remove} as unknown as AssistantController;
  render(<ConversationHeader controller={controller} disabled={false} expanded={false} onExpand={vi.fn()} onNew={vi.fn()} onActivate={vi.fn()} onError={vi.fn()}/>);
  fireEvent.click(screen.getByLabelText("管理当前会话"));
  fireEvent.click(screen.getByText("删除会话…"));
  expect((await screen.findByRole("status")).textContent).toContain("任务进度 3");
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByText("删除此会话"));
  await waitFor(()=>expect(remove).toHaveBeenCalledWith(true,[2,3,1],target));
});

it("does not treat missing or failed request receipts as a local-only answer", () => {
  const draw = (contextReceipt:Candidate["contextReceipt"]) => <ContextReceipt candidate={{contextReceipt} as Candidate} turn={{} as Turn}/>;
  const {rerender} = render(draw(undefined));
  expect(screen.getByText(/无记录/)).toBeTruthy();
  rerender(draw({attempts:[],overflow:0}));
  expect(screen.getByText(/仅本机/)).toBeTruthy();
  rerender(draw({attempts:[{service:"webSearch",httpStatus:429,inputTokens:null,outputTokens:null,inputChars:12}],overflow:0}));
  expect(screen.getByText(/已尝试外部请求/)).toBeTruthy();
  expect(screen.getByText(/网页服务限流/)).toBeTruthy();
});
