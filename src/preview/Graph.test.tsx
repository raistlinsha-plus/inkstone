// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useState } from "react";
import { chartTemplate } from "../content/chart";
import Chart from "./Chart";
import Graph, { diagramProblem } from "./Graph";
import Markdown from "./Markdown";
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete document.documentElement.dataset.theme;
});
test("a completed answer previews retrieval labels as SVG text without changing Mermaid code", () => {
  const source = [
    "flowchart TD",
    "A[用户提问<br>Query] --> B[多路检索 (Hybrid)]",
    "B --> C[关键词检索<br/>BM25]",
    'B --> D["向量检索<br />Embedding (语义)"]',
    "B --> E[图谱<BR  />关系（实体）]",
    "E -->|合并<br>RRF| F{重排 (Rerank)}",
    "F --> G[(资料库)] --> H((已完成))",
    "H --> I([问题 (Query)]) --> J[\"\x60第一行<br>第二行\x60\"]",
  ].join("\n");
  const answer = `~~~mermaid\n${source}\n~~~`;
  const { rerender } = render(<Markdown readOnly path="" source={answer} pending />);
  expect(screen.queryByTitle("Mermaid 本地预览")).toBeNull();
  expect(document.querySelector("code")?.textContent).toContain(source);
  rerender(<Markdown readOnly path="" source={answer} />);
  const iframe = screen.getByTitle("Mermaid 本地预览") as HTMLIFrameElement;
  expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
  const posted = vi.spyOn(iframe.contentWindow!, "postMessage");
  fireEvent.load(iframe);
  expect(posted.mock.calls[0][0].source).toBe([
    "flowchart TD",
    'A[用户提问\\nQuery] --> B["多路检索 (Hybrid)"]',
    "B --> C[关键词检索\\nBM25]",
    'B --> D["向量检索\\nEmbedding (语义)"]',
    "B --> E[图谱\\n关系（实体）]",
    'E -->|合并\\nRRF| F{"重排 (Rerank)"}',
    "F --> G[(资料库)] --> H((已完成))",
    'H --> I(["问题 (Query)"]) --> J["\x60第一行\n第二行\x60"]',
  ].join("\n"));
});

test("only literal line breaks within flowchart labels are accepted", () => {
  expect(diagramProblem("graph LR\nA[输入<br />检索] --> B[完成]")).toBeNull();
  for (const bad of [
    "<br onclick=x>", "<BR style='x'/>", "<br / >", "</br>", "<break>",
    "<br/><script>x</script>", "<br><img src=x>", "<br />https://example.test",
    "<br>url(x)", "<br>@import x", "<br />click A callback", "<br>%%{init:{}}%%",
  ]) expect(diagramProblem("graph LR\nA[问题" + bad + "] --> B")).toContain("HTML");
  expect(diagramProblem("graph LR\nA --> B<br>")).toContain("HTML");
  expect(diagramProblem("graph LR\nA[\"\x60首行<br>---<br>正文\x60\"]")).toContain("HTML");
  expect(diagramProblem("sequenceDiagram\nA->>B: [内容<br>正文]")).toContain("HTML");
  expect(diagramProblem("graph LR\nA[" + "<br>".repeat(200) + "]")).toContain("200 行");
});

test("repairing a rejected diagram never posts the blocked draft during debounce", async () => {
  vi.useFakeTimers();
  const view = render(<Graph kind="mermaid" source={"graph LR\nA[<img src=x>]"} />);
  expect(screen.queryByTitle("Mermaid 本地预览")).toBeNull();
  view.rerender(<Graph kind="mermaid" source={"graph LR\nA[问题<br>答案]"} />);
  const iframe = screen.getByTitle("Mermaid 本地预览") as HTMLIFrameElement;
  const posted = vi.spyOn(iframe.contentWindow!, "postMessage");
  fireEvent.load(iframe);
  expect(posted).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(posted).toHaveBeenCalledTimes(1);
  expect(posted.mock.calls[0][0].source).toBe("graph LR\nA[问题\\n答案]");
});

test("load and ready handshakes send one render and ignore stale revisions", async () => {
  vi.useFakeTimers();
  const rendered = render(<Graph kind="mindmap" source="- 原始" />);
  const iframe = screen.getByTitle("Markdown 脑图") as HTMLIFrameElement;
  const posted = vi.spyOn(iframe.contentWindow!, "postMessage");
  fireEvent.load(iframe);
  window.dispatchEvent(
    new MessageEvent("message", {
      source: iframe.contentWindow!,
      data: { type: "frame-loaded" },
    }),
  );
  expect(
    posted.mock.calls.filter(([data]) => data.type === "render"),
  ).toHaveLength(1);
  const first = posted.mock.calls[0][0];
  rendered.rerender(<Graph kind="mindmap" source="- 修改" />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  const jobs = posted.mock.calls.filter(([data]) => data.type === "render");
  expect(jobs).toHaveLength(2);
  const latest = jobs[1][0];
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        source: iframe.contentWindow!,
        data: { ...first, type: "ready" },
      }),
    );
  });
  expect(
    screen.getByRole("button", { name: "导出 SVG" }).hasAttribute("disabled"),
  ).toBe(true);
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        source: iframe.contentWindow!,
        data: { ...latest, type: "ready" },
      }),
    );
  });
  expect(
    screen.getByRole("button", { name: "导出 SVG" }).hasAttribute("disabled"),
  ).toBe(false);
});
test("chart validation fails closed and its own frame enables SVG and PNG only for the latest ready source", () => {
  const invalid = render(<Graph kind="chart" source='{"type":"custom"}' />);
  expect(screen.queryByTitle("数据图表本地预览")).toBeNull();
  invalid.unmount();
  const source = JSON.stringify({
    schemaVersion: 1,
    type: "bar",
    title: "数字",
    x: { label: "季度", values: ["Q1"] },
    y: { label: "数量", unit: "项" },
    series: [{ name: "数量", values: [2] }],
  });
  render(<Graph kind="chart" source={source} />);
  const iframe = screen.getByTitle("数据图表本地预览") as HTMLIFrameElement;
  expect(iframe.getAttribute("src")).toBe("./inkstone-chart.html");
  expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
  const posted = vi.spyOn(iframe.contentWindow!, "postMessage");
  fireEvent.load(iframe);
  const job = posted.mock.calls.find(([data]) => data.type === "render")![0];
  expect(
    screen.getByRole("button", { name: "导出 PNG" }).hasAttribute("disabled"),
  ).toBe(true);
  act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        source: iframe.contentWindow!,
        data: { ...job, type: "ready" },
      }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "导出 PNG" }));
  expect(posted.mock.calls.at(-1)?.[0]).toMatchObject({
    type: "command",
    action: "export",
    format: "png",
    requestId: job.requestId,
  });
});

test("chart view controls stay in the block toolbar while export follows the rendered view", () => {
  function ChartBlock() {
    const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
    return (
      <article>
        <header aria-label="块工具" ref={setToolbar} />
        <Chart source={chartTemplate} toolbarHost={toolbar} readOnly />
      </article>
    );
  }
  const { container } = render(<ChartBlock />);
  const toolbar = within(container.querySelector("header")!);
  const button = (name: string) => toolbar.getByRole("button", { name });
  const tableButton = button("数据表");
  expect(button("图表").getAttribute("aria-pressed")).toBe("true");
  expect(button("导出 SVG")).toBeDefined();
  expect(button("导出 PNG")).toBeDefined();
  expect(toolbar.queryByRole("button", { name: "编辑图表" })).toBeNull();
  fireEvent.click(tableButton);
  expect(button("数据表")).toBe(tableButton);
  expect(tableButton.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("table")).toBeDefined();
  expect(toolbar.queryByRole("button", { name: "导出 SVG" })).toBeNull();
  fireEvent.click(button("源码"));
  expect(container.querySelector("code")?.textContent).toBe(chartTemplate);
  fireEvent.click(button("图表"));
  expect(screen.getByTitle("数据图表本地预览")).toBeDefined();
  expect(button("导出 SVG")).toBeDefined();
});

test("graph sizes are bounded, revision-owned and expandable without changing source", () => {
  render(<Graph kind="mermaid" source="flowchart LR\n A-->B" />);
  const iframe = screen.getByTitle("Mermaid 本地预览") as HTMLIFrameElement;
  const posted = vi.spyOn(iframe.contentWindow!, "postMessage");
  fireEvent.load(iframe);
  const job = posted.mock.calls.find(([data]) => data.type === "render")![0];
  const container = iframe.closest(".graph-preview") as HTMLElement;
  const size = (height: number, revision = job.revision) =>
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          source: iframe.contentWindow!,
          data: { ...job, type: "size", height, revision },
        }),
      ),
    );
  size(180);
  expect(container.style.getPropertyValue("--graph-height")).toBe("180px");
  size(999999);
  expect(container.style.getPropertyValue("--graph-height")).toBe("16384px");
  size(920);
  expect(container.style.getPropertyValue("--graph-height")).toBe("920px");
  size(200, job.revision - 1);
  size(NaN);
  expect(container.style.getPropertyValue("--graph-height")).toBe("920px");
  fireEvent.click(screen.getByRole("button", { name: "展开画布" }));
  expect(container.style.getPropertyValue("--graph-height")).toBe("1080px");
  fireEvent.click(screen.getByRole("button", { name: "收起画布" }));
  expect(container.style.getPropertyValue("--graph-height")).toBe("920px");
});

test("only the active frame can reveal diagram controls when the pointer enters its sandbox", () => {
  render(<Graph kind="mermaid" source="flowchart LR\nA --> B" />);
  const frame = screen.getByTitle("Mermaid 本地预览") as HTMLIFrameElement;
  const posted = vi.spyOn(frame.contentWindow!, "postMessage");
  fireEvent.load(frame);
  const job = posted.mock.calls[0][0];
  const preview = frame.closest(".diagram-preview")!;
  const send = (
    inside: boolean,
    source: Window = frame.contentWindow!,
    revision = job.revision,
  ) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          data: { ...job, type: "diagram-pointer", inside, revision },
        }),
      );
    });
  send(true, window);
  send(true, frame.contentWindow!, job.revision - 1);
  expect(preview.hasAttribute("data-frame-hover")).toBe(false);
  send(true);
  expect(preview.hasAttribute("data-frame-hover")).toBe(true);
  fireEvent.pointerMove(document.body);
  expect(preview.hasAttribute("data-frame-hover")).toBe(false);
  expect(posted.mock.calls.at(-1)?.[0]).toMatchObject({
    action: "pointer-left-frame",
  });
  send(true);
  expect(preview.hasAttribute("data-frame-hover")).toBe(true);
  send(false);
  expect(preview.hasAttribute("data-frame-hover")).toBe(false);
});

test("moving directly to a second sandbox dismisses the first diagram toolbar", () => {
  render(
    <>
      <Graph kind="mermaid" source="graph LR\nA --> B" />
      <Graph kind="mindmap" source="- B" />
    </>,
  );
  const diagrams = screen
    .getAllByTitle(/Mermaid 本地预览|Markdown 脑图/)
    .map((element) => {
      const frame = element as HTMLIFrameElement;
      const posted = vi.spyOn(frame.contentWindow!, "postMessage");
      fireEvent.load(frame);
      const job = posted.mock.calls.find(
        ([data]) => data.type === "render",
      )![0];
      return {
        preview: frame.closest(".diagram-preview")!,
        enter: () =>
          act(() => {
            window.dispatchEvent(
              new MessageEvent("message", {
                source: frame.contentWindow!,
                data: { ...job, type: "diagram-pointer", inside: true },
              }),
            );
          }),
      };
    });
  diagrams[0].enter();
  expect(diagrams[0].preview.hasAttribute("data-frame-hover")).toBe(true);
  diagrams[1].enter();
  expect(diagrams[0].preview.hasAttribute("data-frame-hover")).toBe(false);
  expect(diagrams[1].preview.hasAttribute("data-frame-hover")).toBe(true);
});

test("switching appearance rerenders the same sandbox and passes through the saved viewport", async () => {
  render(<Graph kind="mindmap" source="- 原始" />);
  const iframe = screen.getByTitle("Markdown 脑图") as HTMLIFrameElement;
  const posted = vi.spyOn(iframe.contentWindow!, "postMessage");
  fireEvent.load(iframe);
  const initial = posted.mock.calls[0][0];
  expect(initial).toMatchObject({ theme: "light", preserveView: false });
  act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        source: iframe.contentWindow!,
        data: {
          ...initial,
          type: "viewport",
          x: 80,
          y: 50,
          scale: 1.5,
          remember: true,
        },
      }),
    ),
  );
  await act(async () => {
    document.documentElement.dataset.theme = "dark";
  });
  expect(screen.getByTitle("Markdown 脑图")).toBe(iframe);
  expect(posted.mock.calls.at(-1)?.[0]).toMatchObject({
    type: "render",
    theme: "dark",
    source: initial.source,
    revision: initial.revision + 1,
    preserveView: true,
    viewport: { x: 80, y: 50, scale: 1.5 },
  });
});

test.each(["erDiagram\n A ||--o{ B : owns","timeline\n 2026 : 发布"])("safe body and answer preview keep the same original diagram source %s",(source)=>{
  expect(diagramProblem(source)).toBeNull();
  expect(diagramProblem(source+"\nclick A callback")).not.toBeNull();
  const answer="~~~mermaid\n"+source+"\n~~~";
  const view=render(<Markdown path="" source={answer} readOnly/>);
  for(const readOnly of [true,false]){
    view.rerender(<Markdown path="" source={answer} readOnly={readOnly}/>);
    const iframe=screen.getByTitle("Mermaid 本地预览") as HTMLIFrameElement;
    const send=vi.spyOn(iframe.contentWindow!,"postMessage");
    fireEvent.load(iframe);
    expect(send.mock.calls[0][0].source).toBe(source);
  }
});
