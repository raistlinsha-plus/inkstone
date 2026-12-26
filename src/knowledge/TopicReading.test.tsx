// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import TopicCreator from "./TopicCreator";
import { draftKey, readDraft } from "./topicDraft";
import type { TopicRange } from "./TopicReading";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});
const head = { startLine: 1, endLine: 3 };
const tail = { startLine: 9, endLine: 9, startChar: 3601, endChar: 3610 };
const spans = [
  { heading: "介绍", range: head },
  { heading: "决定", range: tail },
];
const doc = {
  id: "d",
  title: "周报.md",
  projectId: "p",
  path: "周报.md",
  source: "",
  opened: 0,
  updated: 0,
  status: "ready" as const,
};
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const fixture = (remaining = 5, stale = false) => {
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "organization_view") return { locations: {} };
    if (cmd !== "wiki_topic_reading") throw Error(cmd);
    const r = (args as { ranges?: TopicRange[] })?.ranges?.[0];
    const selected =
      r && !stale
        ? {
            startLine: r.startLine,
            endLine: r.endLine,
            startChar: r.startChar,
            endChar: r.endChar,
          }
        : head;
    return {
      remaining,
      documents: [
        {
          documentId: "d",
          title: doc.title,
          revision: stale ? "new" : "v1",
          lineCount: 9,
          selected,
          sections: spans,
          text: selected.startLine === 1 ? "开头原文" : "清单延期，验收待复核",
          next: tail,
          sent: stale ? [] : [head],
          cited: stale ? [] : [{ startLine: 2, endLine: 2 }],
          unread: [tail],
          stale,
          unknown: stale ? [] : [{ startLine: 5, endLine: 6 }],
          outside: [selected.startLine === 1 ? tail : head],
        },
      ],
    };
  });
};
function mount() {
  const submit = vi.fn();
  const rendered = render(
    <TopicCreator
      docs={[doc]}
      projectId="p"
      initial={["d"]}
      workspaceRoot="/synthetic"
      topics={[]}
      authorized={["d"]}
      automatic={false}
      provider={{ baseUrl: "https://fixture.invalid", model: "fixture" }}
      busy={false}
      onCancel={vi.fn()}
      onSubmit={submit}
    />,
  );
  const field = screen.getByLabelText("专题名称") as HTMLInputElement;
  if (!readDraft(draftKey("/synthetic", "p"))) {
    expect(field.value).toBe("周报");
    fireEvent.change(field, { target: { value: "评审" } });
  } else {
    expect(field.value).toBe("评审");
  }
  fireEvent.click(button("核对节选"));
  return { ...rendered, submit };
}
test("long topic previews and resumes exact character windows without storing text or sending twice", async () => {
  fixture();
  const one = mount();
  await screen.findByText("开头原文");
  expect(screen.getByText(/已发送 1 段，已引用 1 处/)).toBeTruthy();
  expect(screen.getByText(/可能已计费/)).toBeTruthy();
  expect(screen.getByText(/本次不发送 · 第 9 行/)).toBeTruthy();
  fireEvent.click(button("末尾"));
  await screen.findByText("清单延期，验收待复核");
  expect(one.submit).not.toHaveBeenCalled();
  const ranges = [{ documentId: "d", revision: "v1", ...tail }];
  const draft = readDraft(draftKey("/synthetic", "p"));
  expect(draft?.ranges).toEqual(ranges);
  expect(JSON.stringify(draft)).not.toContain("清单延期");
  one.unmount();
  const next = mount();
  await screen.findByText("清单延期，验收待复核");
  expect(next.submit).not.toHaveBeenCalled();
  fireEvent.click(button("确认资料并生成待审稿"));
  fireEvent.click(button("确认资料并生成待审稿"));
  expect(next.submit).toHaveBeenCalledTimes(1);
  expect(next.submit).toHaveBeenCalledWith(
    expect.objectContaining({ title: "评审", documentIds: ["d"], ranges }),
  );
});
test("partial-line edits block sending until re-previewed and are discarded on a revision change", async () => {
  fixture();
  const { submit } = mount();
  await screen.findByText("开头原文");
  fireEvent.click(button("补选未发送部分"));
  await screen.findByText("清单延期，验收待复核");
  fireEvent.click(button("指定行段"));
  expect(button("确认资料并生成待审稿").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("起始字（可选）"), {
    target: { value: "3612" },
  });
  expect(button("预览这段").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("起始字（可选）"), {
    target: { value: "3605" },
  });
  fireEvent.click(button("预览这段"));
  await screen.findByText(/本次只发节选 · 第 9 行 · 第 3605–3610 字/);
  fixture(4, true);
  fireEvent.click(button("刷新"));
  await screen.findByText(/来源已更新，旧进度已失效/);
  expect(screen.queryByText("清单延期，验收待复核")).toBeNull();
  expect(readDraft(draftKey("/synthetic", "p"))?.ranges).toEqual([
    { documentId: "d", revision: "new", ...head },
  ]);
  expect(submit).not.toHaveBeenCalled();
});
test("at quota users can still review a different chapter locally and back out", async () => {
  fixture(0);
  const { submit } = mount();
  await screen.findByText(/已达上限/);
  expect(button("确认资料并生成待审稿").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("选择章节 · 周报.md"), {
    target: { value: "1" },
  });
  await screen.findByText("清单延期，验收待复核");
  expect(button("确认资料并生成待审稿").disabled).toBe(true);
  fireEvent.click(button("返回选材"));
  await waitFor(() =>
    expect((screen.getByLabelText("专题名称") as HTMLInputElement).value).toBe(
      "评审",
    ),
  );
  expect(submit).not.toHaveBeenCalled();
});

test("drag selection preserves scalar offsets, base line and multi-line boundaries",async()=>{
  const {excerptSelection}=await import("./TopicReading");
  expect(excerptSelection("甲😀乙丙", {startLine:9,endLine:9,startChar:3601},1,4)).toEqual({startLine:9,endLine:9,startChar:3602,endChar:3603});
  expect(excerptSelection("甲\n乙\n丙", {startLine:5,endLine:7},1,5)).toEqual({startLine:6,endLine:7});
  expect(excerptSelection("甲\n乙", {startLine:5,endLine:6},0,2)).toEqual({startLine:5,endLine:5,startChar:1,endChar:1});
});
