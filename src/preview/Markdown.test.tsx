// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import Markdown from "./Markdown";
afterEach(cleanup);
test("split preview renders safe line breaks without executing other HTML or changing code literals", () => {
  const source =
    "前<br />后\n\n<BR>\n\n<script>unsafe()</script>\n\n```text\n<br />\n```";
  const { container } = render(
    <Markdown
      source={source}
      path="test.md"
      onApply={vi.fn()}
      onLocate={vi.fn()}
      onError={vi.fn()}
    />,
  );
  expect(container.querySelectorAll("br")).toHaveLength(2);
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector("pre.raw-html")?.textContent).toBe(
    "<script>unsafe()</script>",
  );
  expect(container.querySelector("pre code")?.textContent).toBe("<br />");
  expect(screen.getByLabelText("Markdown 实时预览")).toBeTruthy();
});

test.each([false, true])("preview omits comments without hiding the enclosed document or code examples (readOnly=%s)", readOnly => {
  const start = "<!-- inkstone-v1121-guide -->";
  const end = "<!-- /inkstone-v1121-guide -->";
  const source = [
    "# 手册", "", start, "", "## 工作<!-- 内部 -->台", "",
    "| 视角 | 说明 |", "| --- | --- |", "| 应用 | 原文 |", "", end, "",
    "`<!-- 行内示例 -->`", "", "```html", start, "```", "",
    "<!-- 注释结束 -->额外文本", "", "<!-- 未闭合", "待补全",
  ].join("\r\n");
  const { container } = render(<Markdown source={source} path="guide.md" readOnly={readOnly} />);
  expect(screen.getByRole("heading", { name: "工作台" }).dataset.heading).toBe("工作台");
  expect(screen.getByRole("cell", { name: "应用" })).toBeTruthy();
  expect(container.textContent).not.toContain(end);
  expect(container.querySelector("p code")?.textContent).toBe("<!-- 行内示例 -->");
  expect(container.querySelector("pre code")?.textContent).toBe(start);
  expect(Array.from(container.querySelectorAll(".raw-html"), n => n.textContent)).toEqual([
    "<!-- 注释结束 -->额外文本", "<!-- 未闭合\r\n待补全",
  ]);
});

const native = vi.hoisted(() => ({ enabled: false, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => native.enabled,
  invoke: (...args: unknown[]) => native.invoke(...args),
}));
vi.mock("./Graph", () => ({
  default: ({ kind, source }: { kind: string; source: string }) => (
    <div data-testid="graph" data-kind={kind}>
      {source}
    </div>
  ),
}));
vi.mock("./Chart", () => ({
  default: ({ sourceRefs }: { sourceRefs?: string[] }) => (
    <div aria-label="测试图表">{sourceRefs?.join(",")}</div>
  ),
}));

import { fireEvent, waitFor } from "@testing-library/react";
import type { SearchResult } from "../types";
import { answerSourceUrl } from "../content/answerSourceLink";
import { calendarTemplate } from "../content/calendar";
import { safeImageUrl } from "./Markdown";
const citation = {
  id: 1,
  path: "资料.md",
  text: "季度收入120",
  title: "季度资料",
  hash: "v1",
  heading: "",
  startLine: 1,
  endLine: 3,
  score: 1,
} satisfies SearchResult;

test("GFM reading preserves numbered starts, table header alignment and reference links", () => {
  const { container } = render(
    <Markdown
      source={
        "3. 第三项\n4. 第四项\n\n| 左 | 右 |\n| :--- | ---: |\n| A | 12 |\n\n[参考][manual]\n\n[manual]: https://example.com/help"
      }
      path="test.md"
      readOnly
    />,
  );
  expect(container.querySelector("ol")?.getAttribute("start")).toBe("3");
  expect(container.querySelectorAll("thead th")).toHaveLength(2);
  expect(
    (container.querySelectorAll("thead th")[1] as HTMLElement).style.textAlign,
  ).toBe("right");
  expect(screen.getByRole("link", { name: "参考" }).getAttribute("href")).toBe(
    "https://example.com/help",
  );
  expect(container.textContent).not.toContain("[manual]:");
});

test("citation buttons are limited to prose and do not replace JSON or inline-code literals", () => {
  const open = vi.fn();
  const { container } = render(
    <Markdown
      path=""
      readOnly
      citations={[citation]}
      onCitation={open}
      source={
        '## 回答\n\n有来源的结论。[1] 未知编号[2026]\n\n`arr[1]`\n\n```json\n{"values":[1],"years":[2026]}\n```\n\n[链接 [1]](https://example.com)'
      }
    />,
  );
  const buttons = container.querySelectorAll("button.citation");
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]);
  expect(open).toHaveBeenCalledWith(citation, buttons[0]);
  expect(container.querySelector("p code")?.textContent).toBe("arr[1]");
  expect(container.textContent).toContain("[2026]");
  expect(container.textContent).toContain("[1]");
  expect(container.textContent).not.toContain("引用待核实");
  expect(screen.queryByRole("button", { name: "修改 values" })).toBeNull();
  expect(screen.queryByRole("button", { name: "格式化" })).toBeNull();
});

test("saved answer source links route only through the catalog callback", () => {
  const onOpenAnswerSource = vi.fn();
  const onOpenDoc = vi.fn();
  const onError = vi.fn();
  const source = {
    documentId: "93ecb94d-5701-4f61-a6e4-683fea2f3d43",
    hash: "a".repeat(64),
    startLine: 12,
    endLine: 14,
  };
  const url = answerSourceUrl(source);
  expect(url).toBeDefined();
  render(
    <Markdown
      path="documents/saved.md"
      source={`[核对原文][source]\n\n[伪造目标](inkstone-source:v1/../outside.md)\n\n[source]: ${url}`}
      onOpenAnswerSource={onOpenAnswerSource}
      onOpenDoc={onOpenDoc}
      onError={onError}
    />,
  );
  const link = screen.getByRole("link", { name: "核对原文" });
  expect(link.getAttribute("href")).toBe("#");
  fireEvent.click(link);
  fireEvent.click(screen.getByRole("link", { name: "伪造目标" }));
  expect(onOpenAnswerSource).toHaveBeenCalledExactlyOnceWith(source);
  expect(onOpenDoc).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith("此回答来源链接的格式无效。");
});

test("local image percent filenames cannot throw outside the error boundary", async () => {
  native.enabled = true;
  native.invoke.mockResolvedValue("data:image/png;base64,AA==");
  const { container } = render(
    <Markdown
      source={"![比例][img]\n\n[img]: image%.png\n\n其余正文"}
      path="test.md"
    />,
  );
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith("resolve_image", {
      documentPath: "test.md",
      url: "image%.png",
    }),
  );
  expect(container.textContent).toContain("其余正文");
  expect(container.querySelector("img")?.getAttribute("alt")).toBe("比例");
  native.enabled = false;
  native.invoke.mockClear();
  expect(safeImageUrl("image%25.png")).toBe("image%.png");
  expect(safeImageUrl("image%E4.png")).toBe("image%E4.png");
});

test("answer images never resolve local or remote resources", async () => {
  native.enabled = true;
  native.invoke.mockClear();
  render(
    <Markdown
      readOnly
      source={"![本地](private.png)\n\n![远程](https://example.com/pixel.png)"}
      path="private.md"
    />,
  );
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getAllByText(/图片未自动加载/)).toHaveLength(2);
  expect(native.invoke).not.toHaveBeenCalled();
  native.enabled = false;
});

test("pending and unclosed special fences remain literal instead of rendering previews", () => {
  const { rerender } = render(
    <Markdown
      readOnly
      pending
      path=""
      source={"```mermaid\nflowchart LR\nA-->B\n```"}
    />,
  );
  expect(screen.queryByTestId("graph")).toBeNull();
  expect(screen.getByText(/内容尚未完成/)).toBeTruthy();
  rerender(
    <Markdown readOnly path="" source={"```mermaid\nflowchart LR\nA-->B"} />,
  );
  expect(screen.queryByTestId("graph")).toBeNull();
  expect(screen.getByText(/代码围栏尚未闭合/)).toBeTruthy();
});

test("rejected chart indexes refer to chart fences rather than all code blocks", () => {
  const source =
    '```text\nplain\n```\n\n```chart\n{"first":1}\n```\n\n```chart\n{"second":2}\n```';
  const { container } = render(
    <Markdown
      readOnly
      path=""
      citations={[citation]}
      rejectedCharts={[0]}
      source={source}
    />,
  );
  expect(screen.getAllByLabelText("测试图表")).toHaveLength(1);
  expect(screen.getByLabelText("测试图表").textContent).toBe("S1");
  expect(container.querySelectorAll("pre code")[1]?.textContent).toBe(
    '{"first":1}',
  );
  expect(screen.getByText(/图表数值或来源待核实/)).toBeTruthy();
});

test("calendar fences use the shared read-only calendar instead of raw JSON", async () => {
  render(
    <Markdown
      readOnly
      path=""
      source={"```calendar\n" + calendarTemplate() + "\n```"}
    />,
  );
  // Wait for the real lazy import and flush its Suspense retry.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(screen.getByLabelText("正文日程日历")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "＋ 新增事项" })).toBeNull();
  expect(screen.queryByRole("button", { name: "导出 ICS" })).toBeNull();
});

test("anchors scroll and focus only the matching heading in this reading surface", () => {
  const { container } = render(
    <Markdown
      readOnly
      path=""
      source={"[跳转](#第二节)\n\n## 第二节\n\n正文"}
    />,
  );
  const heading = container.querySelector("h2")!;
  const scroll = vi.fn();
  heading.scrollIntoView = scroll;
  fireEvent.click(screen.getByRole("link", { name: "跳转" }));
  expect(scroll).toHaveBeenCalledWith({ block: "start" });
  expect(document.activeElement).toBe(heading);
});

test("tracked task preview exposes planning details and edits exactly the source checkbox; answers and quoted examples stay read-only", () => {
  const marker = '<!--inkstone-task:v1 {"id":"58fddc4e-f74b-44eb-96ad-38110b402ca2","due":"2026-11-29"}-->';
  const source = ['# Plan', '', '- [ ] **Visit**   '+marker, '', '> - [ ] Example '+marker, '', '- [ ] Regular'].join('\r\n');
  const apply = vi.fn();
  const { container, rerender } = render(<Markdown source={source} path="plan.md" onApply={apply}/>);
  expect(container.querySelectorAll(".document-task-row")).toHaveLength(1);
  expect(screen.getByText("截止 2026-11-29")).toBeTruthy();
  const [tracked, quoted, regular] = screen.getAllByRole("checkbox") as HTMLInputElement[];
  expect(quoted.disabled && regular.disabled).toBe(true);
  fireEvent.click(tracked);
  expect(apply).toHaveBeenCalledExactlyOnceWith(source, source.replace("- [ ] **Visit**", "- [x] **Visit**"));
  rerender(<Markdown readOnly source={source} path="" onApply={apply}/>);
  expect((screen.getAllByRole("checkbox")[0] as HTMLInputElement).disabled).toBe(true);
  expect(container.textContent).not.toContain("inkstone-task");
});

test("promotes only the clicked ordinary checklist and opens its stable task across preview updates", async () => {
  const source = "> - [ ] 示例\r\n\r\n- [x] **交付**\r\n- [ ] 交付\r\n";
  const apply = vi.fn(), open = vi.fn();
  const props = { path: "plan.md", onApply: apply, onOpenTask: open };
  const { rerender } = render(<Markdown source={source} {...props} />);
  const choices = screen.getAllByRole("button", { name: "跟踪为任务" });
  expect(choices).toHaveLength(2);
  fireEvent.click(choices[0]);
  const [before, after] = apply.mock.calls[0];
  expect(before).toBe(source);
  expect(after.replace(/ <!--inkstone-task:v1 .*?-->/, "")).toBe(source);
  const { scanTrackedTasks } = await import("../content/tasks");
  const [item] = scanTrackedTasks(after);
  expect(item).toMatchObject({ title: "**交付**", done: true, line: 3 });
  rerender(<Markdown source={after} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "查看任务" }));
  expect(open).toHaveBeenCalledWith(item.id);
  rerender(<Markdown source={after} readOnly {...props} />);
  expect(screen.queryByRole("button", { name: /查看任务|跟踪为任务/ })).toBeNull();
});
