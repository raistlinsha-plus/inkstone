// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import SpaceReview from "./SpaceReview";
import type { RetrievalTrace } from "./types";

afterEach(cleanup);
const trace: RetrievalTrace = {
  route: "local", unread: ["原文已变动 · 通知.md"], steps: [],
  inventory: {
    total: 70, read: 0, skipped: 0, failed: 1, remaining: 69,
    batch: 0, estimate: 6, characters: 6000, shown: 0,
  },
};

test("preview discloses gaps and prepares one batch on explicit request only", () => {
  const onNext = vi.fn();
  const view = render(<SpaceReview trace={trace} disabled onNext={onNext} />);
  expect(screen.getByText(/0\/70/)).toBeTruthy();
  expect(screen.getByText(/通知.md/)).toBeTruthy();
  const button = screen.getByRole("button", {name: /准备第一批|Prepare first batch/});
  fireEvent.click(button);
  expect(onNext).not.toHaveBeenCalled();
  view.rerender(<SpaceReview trace={trace} disabled={false} onNext={onNext} />);
  fireEvent.click(button);
  expect(onNext).toHaveBeenCalledOnce();
});

test("more matches is available only on an eligible branch with undisplayed hits", () => {
  const partial = {...trace, inventory: {...trace.inventory!, batch: 1, remaining: 0, read: 69, matches: 15, shown: 12}};
  const view = render(<SpaceReview trace={partial} disabled={false} />);
  expect(screen.queryByRole("button")).toBeNull();
  view.rerender(<SpaceReview trace={partial} disabled={false} onNext={vi.fn()} />);
  expect(screen.getByRole("button", {name: /更多原句|More matches/})).toBeTruthy();
  view.rerender(<SpaceReview trace={{...partial, inventory: {...partial.inventory, shown: 15}}} disabled={false} onNext={vi.fn()} />);
  expect(screen.queryByRole("button")).toBeNull();
});

test("local search distinguishes document count from hit count and can check each listed omission", () => {
  const onCheck = vi.fn(), onSummarize = vi.fn();
  const partial = { ...trace, unread: Array.from({ length: 9 }, (_, i) => "遗漏 " + i), inventory: {
    ...trace.inventory!, batch: 1, failed: 9, remaining: 0, read: 61, matches: 15, shown: 12,
    matchingDocuments: 7, issueIds: Array.from({ length: 9 }, (_, i) => "note" + i),
  }};
  render(<SpaceReview trace={partial} disabled={false} onCheck={onCheck} onSummarize={onSummarize}
    excerptCount={5} provider={{model:"summary-model", baseUrl:"https://summary.invalid/v1"}}/>);
  expect(screen.getByText(/(当前接收模型|Current recipient).*summary-model.*summary.invalid/)).toBeTruthy();
  expect(screen.getByText(/仅总结本页原句.*5.*尚未展示.*3.*跳过或失败.*9/)).toBeTruthy();
  expect(onSummarize).not.toHaveBeenCalled();
  expect(screen.getByText(/命中文档 7|Matching documents 7/)).toBeTruthy();
  fireEvent.click(screen.getByText(/AI 总结本页原句|Summarize this page/));
  expect(onSummarize).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText(/未计入|Not included/));
  expect(screen.queryByText("遗漏 8")).toBeNull();
  fireEvent.click(screen.getByText(/显示更多|Show more/));
  fireEvent.click(screen.getAllByText(/单独核对|Check separately/)[8]);
  expect(onCheck).toHaveBeenCalledWith("note8");
});
test("finished jobs include every selected batch with an explicit synthesis action",()=>{
 const onAggregate=vi.fn();
 const page=(batch:number)=>({...trace,inventory:{...trace.inventory!,batch,job:"abcde0123456",remaining:2-batch}});
 const history=[1,2].map(i=>({id:"turn"+i,selectedCandidateId:"c",candidates:[{id:"c",status:"complete",response:{finishReason:"stop",trace:page(i),text:"batch-content"+i}}]})) as unknown as import("./types").Turn[];
 render(<SpaceReview trace={page(2)} disabled={false} onAggregate={onAggregate} history={history}/>);
 expect(screen.getByText("batch-content1")).toBeTruthy();
 expect(screen.getByText("batch-content2")).toBeTruthy();
 expect(onAggregate).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText("准备跨批汇总"));
 expect(onAggregate).toHaveBeenCalledTimes(1);
});
