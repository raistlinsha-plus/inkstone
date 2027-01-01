// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { exportSvg } from "./Graph";
import StandaloneMindmap from "./StandaloneMindmap";
import { editMind, outlineTree } from "../content/mindmap";
vi.mock("./Graph", () => ({ default: () => null, exportSvg: vi.fn(async () => {}) }));
afterEach(cleanup);

test("an unfinished child name survives leaving the canvas and cannot overwrite a changed source", () => {
  const source = "# 想法\n\n- A\n";
  const props = {
    title: "想法",
    source,
    onApply: vi.fn(),
    onError: vi.fn(),
    onHistory: vi.fn(),
    viewKey: "draft-check",
  };
  const first = render(<StandaloneMindmap {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "新增子节点" }));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "中文命名" },
  });
  first.unmount();
  const second = render(<StandaloneMindmap {...props} />);
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toEqual(
    "中文命名",
  );
  second.rerender(
    <StandaloneMindmap {...props} source={source.replace("- A", "- B")} />,
  );
  expect(
    (screen.getByRole("button", { name: "保存" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(props.onApply).not.toHaveBeenCalled();
});

test("adding under a file with multiple top-level branches preserves its existing headings", () => {
  const source = "# A\r\n\r\n- detail\r\n\r\n# B\r\n";
  const next = editMind(source, outlineTree(source), "child", "C[1]");
  expect(next.startsWith(source)).toBe(true);
  expect(outlineTree(next).children.map((n) => n.label)).toEqual([
    "A",
    "B",
    "C[1]",
  ]);
  expect(next).toContain("\r\n# C\\[1\\]\r\n");
});

test.each(["markdown", "mermaid"] as const)("continues writing siblings and children with the committed source in %s", (format) => {
  const original = format === "markdown" ? "# Map\n\n- Topic\n" : "mindmap\n  root((Map))\n    Topic\n";
  let source = original;
  function view() {
    return <StandaloneMindmap source={source} title="Map" format={format} viewKey={"continuous-" + format}
      onApply={(base, next) => { expect(base).toEqual(source); source = next; }}
      onError={message => { throw new Error(message); }} onHistory={vi.fn()} />;
  }
  const app = render(view());
  fireEvent.keyDown(screen.getByRole("treeitem", { name: "Topic" }), {key:"Enter"});
  const field = () => screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(field(), {target:{value:"读书笔记"}});
  fireEvent.keyDown(field(), {key:"Enter", shiftKey:true, isComposing:true, keyCode:229});
  expect(source).toBe(original);
  fireEvent.keyUp(field(), {key:"Enter"});
  fireEvent.keyDown(field(), {key:"Enter", shiftKey:true});
  app.rerender(view());
  expect(field().value).toBe("");
  fireEvent.change(field(), {target:{value:"Plan"}});
  fireEvent.keyDown(field(), {key:"Enter", metaKey:true});
  app.rerender(view());
  expect(field().value).toBe("");
  fireEvent.change(field(), {target:{value:"Child"}});
  fireEvent.click(screen.getByRole("button",{name:"保存"}));
  app.rerender(view());
  expect(screen.getByRole("treeitem",{name:"Child"}).getAttribute("aria-level")).toBe("3");
  expect(screen.getByRole("treeitem",{name:"读书笔记"}).getAttribute("aria-level")).toBe("2");
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a legacy circular center fits its title and shares the selection frame, while circular subtopics keep their shape", () => {
  const onApply = vi.fn();
  render(<StandaloneMindmap title="阅读" format="mermaid" viewKey="legacy-center"
    source={"mindmap\n  root((假期阅读安排))\n    child((书单))\n"} onApply={onApply}
    onError={vi.fn()} onHistory={vi.fn()} />);
  const center = screen.getByRole("treeitem", {name:"假期阅读安排"});
  const frame = center.querySelector(":scope > rect:not([data-ui])")!;
  const selection = center.querySelector(".mind-node-highlight")!;
  expect(center.querySelector(":scope > ellipse")).toBeNull();
  expect(Number(frame.getAttribute("width"))).toBeGreaterThan(Number(frame.getAttribute("height")) * 2);
  for (const attr of ["width", "height", "rx"]) expect(selection.getAttribute(attr)).toBe(frame.getAttribute(attr));
  expect(screen.getByRole("treeitem", {name:"书单"}).querySelector("ellipse")).toBeTruthy();
  expect(onApply).not.toHaveBeenCalled();
});

test("a WebKit pointer blur without a new focus target keeps the style option mounted until click", () => {
  const source = "mindmap\n  root((Map))\n    A\n";
  const onApply = vi.fn();
  render(<StandaloneMindmap title="Map" format="mermaid" viewKey="webkit-style"
    source={source} onApply={onApply} onError={vi.fn()} onHistory={vi.fn()} />);
  const toggle = screen.getByRole("button", { name: "样式" });
  fireEvent.click(toggle);
  const color = screen.getByRole("menuitemradio", { name: "彩色分支" });
  fireEvent.pointerDown(color);
  fireEvent.mouseDown(color);
  fireEvent.blur(document.activeElement!, { relatedTarget: null });
  expect(color.isConnected).toBe(true);
  fireEvent.mouseUp(color);
  fireEvent.click(color);
  expect(onApply).toHaveBeenCalledWith(source, source.replace("mindmap\n", "mindmap\n%% inkstone-mind-style: color\n"));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(toggle);
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: "彩色分支" }));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(toggle);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
});

test.each(["markdown", "mermaid"] as const)("enforces the 500-node boundary and recovers an oversized %s source", (format) => {
  const mermaid = format === "mermaid";
  const row = (name: string) => (mermaid ? "    " : "- ") + name + "\n";
  let source = (mermaid ? "mindmap\n  root(Map)\n" : "# Map\n\n")
    + Array.from({ length: 498 }, (_, i) => row("topic" + i)).join("");
  const onOpenSource = vi.fn();
  const view = () => <StandaloneMindmap title="Map" viewKey={"limit-" + format} format={format} source={source}
    onApply={(base, next) => { expect(base).toBe(source); source = next; }} onOpenSource={onOpenSource}
    onHistory={vi.fn()} onError={message => { throw new Error(message); }} />;
  const app = render(view());
  const tool = (name: string) => screen.getByRole("button", {name}) as HTMLButtonElement;
  fireEvent.keyDown(app.container.querySelector('[role="treeitem"][aria-label="topic0"]')!, {key: "Enter"});
  const field = screen.getByRole("textbox");
  fireEvent.change(field, {target: {value:"last available slot"}});
  expect(tool("保存并新增同级").disabled).toBe(true);
  expect(tool("保存并新增子节点").disabled).toBe(true);
  fireEvent.keyDown(field, {key:"Enter", shiftKey:true});
  app.rerender(view());
  expect(app.container.querySelectorAll('[role="treeitem"]')).toHaveLength(500);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(tool("新增子节点").disabled).toBe(true);
  expect(tool("新增同级").disabled).toBe(true);
  expect(tool("重命名").disabled).toBe(false);
  expect(tool("删除子树").disabled).toBe(false);
  expect(tool("导出 SVG").disabled).toBe(false);
  const leaf = app.container.querySelector('[role="treeitem"][aria-label="topic0"]')!;
  for (const key of ["Enter", "Tab"]) fireEvent.keyDown(leaf, {key});
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(tool("重命名"));
  fireEvent.change(screen.getByRole("textbox"), {target:{value:"renamed"}});
  fireEvent.click(tool("保存"));
  app.rerender(view());
  expect(app.container.querySelector('[role="treeitem"][aria-label="renamed"]')).toBeTruthy();
  fireEvent.click(tool("导出 SVG"));
  expect(exportSvg).toHaveBeenCalledWith(expect.stringContaining("renamed"));
  const valid = source;
  source += row("legacy extra");
  app.rerender(view());
  expect(app.container.querySelector('[role="tree"]')).toBeNull();
  fireEvent.click(tool("打开源码"));
  expect(onOpenSource).toHaveBeenCalledOnce();
  source = valid;
  app.rerender(view());
  expect(app.container.querySelectorAll('[role="treeitem"]')).toHaveLength(500);
  fireEvent.keyDown(app.container.querySelector('[role="treeitem"][aria-label="renamed"]')!, {key:"Delete"});
  fireEvent.click(tool("确认删除"));
  app.rerender(view());
  expect(app.container.querySelectorAll('[role="treeitem"]')).toHaveLength(499);
  expect(tool("新增子节点").disabled).toBe(false);
}, 30000);

test("composition does not add a node, Escape abandons, and branch deletion offers undo",()=>{
  let source="# 思路\n\n- 甲\n  - 乙\n";
  const onHistory=vi.fn(),onApply=vi.fn((_:string,next:string)=>{source=next});
  const view=()=> <StandaloneMindmap source={source} title="思路" viewKey="delete-undo" onHistory={onHistory} onError={vi.fn()} onApply={onApply}/>;
  const app=render(view());
  fireEvent.click(screen.getByRole("button",{name:"新增子节点"}));
  const field=screen.getByRole("textbox");
  fireEvent.change(field,{target:{value:"草稿"}});
  fireEvent.compositionStart(field);
  fireEvent.keyDown(field,{key:"Enter",isComposing:true,shiftKey:true});
  fireEvent.compositionEnd(field);
  fireEvent.keyDown(field,{key:"Enter",keyCode:229});
  fireEvent.keyUp(field,{key:"Enter"});
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.keyDown(field,{key:"Escape"});
  expect(screen.queryByRole("textbox")).toBeNull();
  const node=app.container.querySelector('[role="treeitem"][aria-label="甲"]')!;
  fireEvent.keyDown(node,{key:"Delete"});
  expect(screen.getByText(/2 个节点（含折叠项）/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"确认删除"}));
  app.rerender(view());
  fireEvent.click(screen.getByRole("button",{name:/撤销删除.*2/}));
  expect(onHistory).toHaveBeenCalledWith(true);
});

test("find reveals a hidden branch, cycles through hits and exits to the highlighted node",()=>{
  const source="# 思路\n\n- 分支\n  - 匹配一\n  - 匹配二\n";
  const app=render(<StandaloneMindmap source={source} title="思路" viewKey="find-fold" onHistory={vi.fn()} onError={vi.fn()} onApply={vi.fn()}/>);
  const branch=app.container.querySelector('[role="treeitem"][aria-label="分支"]')!;
  fireEvent.keyDown(branch,{key:"/",metaKey:true});
  expect(screen.queryByRole("treeitem",{name:"匹配一"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"查找节点"}));
  const find=screen.getByRole("searchbox",{name:"查找节点"});
  fireEvent.change(find,{target:{value:"匹配"}});
  expect(screen.getByRole("treeitem",{name:"匹配一"}).getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(find,{key:"Enter"});
  expect(screen.getByRole("treeitem",{name:"匹配二"}).getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(find,{key:"Escape"});
  expect(screen.queryByRole("searchbox")).toBeNull();
});

test("a regular note previews a heading rename and requires approval before writing",()=>{
  const source="# 日记\n\n一段正文。\n\n## 沿途\n\n> 句子\n";
  const props={source,title:"日记",viewKey:"outline-review",onLocate:vi.fn(),onError:vi.fn(),onApply:vi.fn(),onHistory:vi.fn()};
  render(<StandaloneMindmap {...props}/>);
  expect(screen.queryByRole("button",{name:"新增子节点"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"重命名"}));
  fireEvent.change(screen.getByRole("textbox",{name:"脑图节点名称"}),{target:{value:"明天"}});
  fireEvent.click(screen.getByRole("button",{name:"保存"}));
  expect(props.onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"应用到原文"}));
  expect(props.onApply).toHaveBeenCalledWith(source,source.replace("日记","明天"));
});
