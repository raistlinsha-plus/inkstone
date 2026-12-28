// @vitest-environment jsdom
import { act, createRef } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import Editor, { type EditorHandle } from "../Editor";
import { sourceFormat } from "./sourceFormat";
import { structuredPaste } from "./pasteWeb";

beforeAll(() => {
  vi.stubGlobal("ClipboardEvent", Event);
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect(0, 0, 1, 16)],
  });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(0, 0, 1, 16),
  });
  vi.spyOn(window, "scrollBy").mockImplementation(() => {});
});
afterAll(() => {
  Reflect.deleteProperty(Range.prototype, "getClientRects");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterEach(cleanup);

async function open(
  content: string,
  mode: "source" | "visual" | "split" = "visual",
) {
  const ref = createRef<EditorHandle>();
  const onError = vi.fn(),
    onOpenDoc = vi.fn();
  const result = render(
    <Editor
      content={content}
      handleRef={ref}
      path="documents/test/note.md"
      mode={mode}
      onChange={vi.fn()}
      onOpenDoc={onOpenDoc}
      onError={onError}
    />,
  );
  await waitFor(() => expect(ref.current?.capturePosition()).toBeDefined());
  return { ...result, editor: ref.current!, onError, onOpenDoc };
}

test("source formatting wraps and toggles a selection, headings edit whole lines", () => {
  expect(sourceFormat("bold", "文本段", 1, 2)).toMatchObject({
    insert: "**本**",
    anchor: 3,
    head: 4,
  });
  expect(sourceFormat("bold", "文**本**段", 3, 4)).toMatchObject({
    from: 1,
    to: 6,
    insert: "本",
  });
  expect(sourceFormat("h2", "文\n# 小节\n尾", 4, 4)).toMatchObject({
    insert: "## 小节",
  });
  expect(sourceFormat("ordered", "a\nb\n", 0, 4)).toMatchObject({
    insert: "1. a\n2. b",
  });
});

test("format controls and structure commands in split mode edit source and undo in one step", async () => {
  const { editor, getByRole } = await open("原文", "split");
  act(() => editor.restorePosition({ selection: 2, anchor: 0, scroll: 0 }));
  fireEvent.click(getByRole("button", { name: "粗体" }));
  expect(editor.getContent()).toBe("**原文**");
  act(() => editor.undo());
  expect(editor.getContent()).toBe("原文");
});

test("a toolbar table starts in a cell and offers column and row edits", async () => {
  const { editor, container, getByRole, findByRole, onError } = await open("");
  for (const name of ["表格", "本地图片", "代码块", "引用", "清除文字格式"])
    expect(getByRole("button", { name })).toBeTruthy();
  fireEvent.pointerDown(getByRole("button", { name: "表格" }));
  await waitFor(() =>
    expect(container.querySelectorAll(".ProseMirror th").length).toBe(3),
  );
  const before = editor.getContent();
  const menu = await findByRole("button", { name: "编辑表格" });
  fireEvent.click(menu);
  fireEvent.click(getByRole("button", { name: "右侧加列" }));
  await waitFor(() =>
    expect(container.querySelectorAll(".ProseMirror th").length).toBe(4),
  );
  fireEvent.click(menu);
  fireEvent.click(getByRole("button", { name: "居中对齐" }));
  expect(editor.getContent()).toMatch(/:-+:/);
  fireEvent.click(menu);
  fireEvent.click(getByRole("button", { name: "下方加行" }));
  await waitFor(() =>
    expect(container.querySelectorAll(".ProseMirror tr").length).toBe(4),
  );
  act(() => editor.undo());
  act(() => editor.undo());
  act(() => editor.undo());
  expect(editor.getContent()).toBe(before);
  expect(onError).not.toHaveBeenCalled();
});

test("the editor keeps image alt text through unrelated edits and reopens a board by immutable card ID", async () => {
  const { editor, onOpenDoc, container } = await open(
    '# 标题\n\n![灯塔](img.png "日落")\n\n[原卡](../board/test.board.md#inkstone-card-xyz-1)\n',
  );
  fireEvent.click(container.querySelector(".ProseMirror a")!, {
    metaKey: true,
  });
  expect(onOpenDoc).toHaveBeenCalledWith(
    "documents/board/test.board.md",
    "xyz-1",
  );
  act(() =>
    editor.restorePosition({
      selection: 3,
      scroll: 0,
      visual: { anchor: 1, head: 3 },
    }),
  );
  fireEvent.pointerDown(
    container.querySelector('.formatting-host [aria-label="粗体"]')!,
  );
  const updated = editor.getContent();
  expect(updated).toContain('![灯塔](img.png "日落")');
  expect(updated).toContain("**标题**");
});
test("structured web paste keeps headings and text but removes remote images and markup with handlers", () => {
  const raw = structuredPaste(
    '<h2>标题</h2><p onclick="bad()"><a href="https://example.com">来源</a></p><img src="https://example.com/tracker">',
  );
  expect(raw?.hasImages).toBe(true);
  expect(raw?.html).toContain("<h2>标题</h2>");
  expect(raw?.html).not.toMatch(/img|onclick|tracker/);
  expect(
    structuredPaste('<h1 data-pm-slice="1">内部复制</h1>'),
  ).toBeUndefined();
});

async function reopenSample(i: number) {
  const samples = [
    "中文 **English** 混排\n\n> “引用”",
    "| 备注 | 值 |\n| :- | -: |\n| A | 3 |",
    "~~~js\nconsole.log('中文');\n~~~",
    '![原图](assets/abc.png "Caption 中文")',
    '<aside data-label="笔记">raw **text**</aside>',
    "~~~future-v42\n[保留](#anchor)\n~~~",
  ];
  const original =
    "# 标题 " +
    i +
    "\n\n" +
    samples[i % samples.length] +
    "\n\n" +
    samples[(i + 1 + Math.floor(i / samples.length)) % samples.length] +
    "\n";
  const first = await open(original);
  const saved = first.editor.getContent();
  expect(saved).toBe(original);
  first.unmount();
  const reopened = await open(saved);
  expect(reopened.editor.getContent()).toBe(original);
  expect(reopened.onError).not.toHaveBeenCalled();
  reopened.unmount();
}

// Keep the full sequence and all 30 inputs in CI while avoiding one shared
// timeout across sixty editor mounts. Set INKSTONE_EDITOR_STRESS=1 to repeat.
const reopenCases = Array.from({ length: 30 }, (_, i) => i);
test.each(reopenCases)("mixed-language note %i reopens byte-for-byte", reopenSample);
if (process.env.INKSTONE_EDITOR_STRESS === "1") {
  test("repeat all thirty notes in one session", async () => {
    for (const i of reopenCases) await reopenSample(i);
  }, 90000);
}

test("MathML equations use one display math command and survive undo", async () => {
  const { editor, getByRole, container } = await open("");
  fireEvent.click(getByRole("button", { name: "插入" }));
  fireEvent.click(getByRole("menuitem", { name: "独立公式" }));
  expect(editor.getContent()).toContain("$$\nE = mc^2\n$$");
  await waitFor(() =>
    expect(container.querySelector("math msup")).toBeTruthy(),
  );
  act(() => editor.undo());
  expect(editor.getContent()).toBe("");
});

test("web paste waits for a decision, then inserts one formatted undo step", async () => {
  const { editor, container, findByRole } = await open("");
  const pm = container.querySelector(".ProseMirror")!;
  fireEvent.paste(pm, {
    clipboardData: {
      getData: (type: string) =>
        type === "text/plain" ? "本地" : "<h2>本地</h2>",
    },
  });
  expect(editor.getContent()).toBe("");
  fireEvent.click(await findByRole("button", { name: "保留结构" }));
  expect(editor.getContent()).toContain("## 本地");
  act(() => editor.undo());
  expect(editor.getContent()).toBe("");
});

test("inline and display formulas retain TeX, original delimiters and CRLF after an edit and undo", async () => {
  const original = "能量 $E=mc^2$，分式 \\(\\frac{1}{n}\\)\r\n\r\n$$\r\n\\sum_{i=1}^n i\r\n$$\r\n";
  const { editor, container, getByRole, onError } = await open(original);
  expect(editor.getContent()).toBe(original);
  expect(container.querySelectorAll(".ProseMirror math")).toHaveLength(3);
  expect(container.querySelector(".ProseMirror mfrac")).toBeTruthy();
  const inline = getByRole("button", { name: /编辑公式 · E/ });
  fireEvent.click(inline);
  const latex = getByRole("textbox", { name: "LaTeX" });
  fireEvent.change(latex, { target: { value: "\\frac{" } });
  expect(getByRole("button", {name:"应用"}).hasAttribute("disabled")).toBe(true);
  expect(editor.getContent()).toBe(original);
  fireEvent.change(latex, { target: { value: "E=mc^{2}" } });
  fireEvent.click(getByRole("button", {name:"应用"}));
  expect(editor.getContent()).toBe(original.replace("mc^2","mc^{2}"));
  act(() => editor.undo());
  expect(editor.getContent()).toBe(original);
  expect(onError).not.toHaveBeenCalled();
});

test("visual and source insertion wrap just the selected text", async () => {
  for(const mode of ["visual","split"] as const) {
    const { editor, getByRole, container, unmount } = await open("值 x^2。",mode);
    act(() => editor.restorePosition({selection:5, anchor:2, scroll:0, visual:{anchor:3,head:6}}));
    fireEvent.click(getByRole("button",{name:"插入"}));
    fireEvent.click(getByRole("menuitem",{name:"行内公式"}));
    expect(editor.getContent().trim()).toBe("值 $x^2$。");
    await waitFor(()=>expect(container.querySelector("math msup")).toBeTruthy());
    act(() => editor.undo());
    expect(editor.getContent()).toBe("值 x^2。");
    unmount();
  }
});

test("formula rendering keeps malformed input, disallows active content, and retains old fenced math", async () => {
  const original = "值 $\\invalid{$，$\\href{javascript:alert(1)}{x}$ 与 $\\includegraphics{https://example.org/pic.png}$\n\n~~~math\n\\frac{1}{2}\n~~~";
  const { container, editor } = await open(original, "split");
  await waitFor(()=>expect(container.querySelector("math mfrac")).toBeTruthy());
  const preview = container.querySelector(".markdown-preview")!;
  expect(preview.querySelector("img, a, script, [href]")).toBeNull();
  expect(preview.querySelector(".note-formula[data-invalid]")?.textContent).toBe("$\\invalid{$");
  expect(editor.getContent()).toBe(original);
});

test("paste rectangular TSV from the active cell, confirm overwrites and undo in a single step", async () => {
  const {editor,getByRole,findByRole,container,onError} = await open("");
  fireEvent.pointerDown(getByRole("button",{name:"表格"}));
  const root=container.querySelector(".ProseMirror")!;
  await waitFor(()=>expect(root.querySelectorAll("th").length).toBe(3));
  const paste=(text:string)=>fireEvent.paste(root,{clipboardData:{getData:(key:string)=>key==="text/plain"?text:"",files:[]}});
  paste("姓名\t单位\t备注\n甲\t\t准备\n乙\t学校\t结束\n");
  await waitFor(()=>expect(root.textContent).toContain("学校"));
  const base=editor.getContent();
  expect(base).toContain("甲");
  paste("A\tB\tC\tD\n1\t2\t3\t4");
  expect(editor.getContent()).toBe(base);
  fireEvent.click(await findByRole("button",{name:"确认粘贴"}));
  await waitFor(()=>expect(root.querySelectorAll("th").length).toBe(4));
  expect(editor.getContent()).toContain("D");
  expect(editor.getContent()).toContain("学校");
  act(()=>editor.undo());
  expect(editor.getContent()).toBe(base);
  expect(onError).not.toHaveBeenCalled();
});

test("tab selects cell contents, IME confirmation stays put, deleting a row leaves the next cell active", async()=>{
  const {editor,getByRole,findByRole,container}=await open("");
  fireEvent.pointerDown(getByRole("button",{name:"表格"}));
  const root=container.querySelector(".ProseMirror")!;
  await waitFor(()=>expect(root.querySelectorAll("th").length).toBe(3));
  fireEvent.paste(root,{clipboardData:{getData:(key:string)=>key==="text/plain"?"A\tB\tC\na\tb\tc\nx\ty\tz":"",files:[]}});
  fireEvent.keyDown(root,{key:"Tab"});
  expect(editor.selectedText()).toBe("B");
  fireEvent.keyDown(root,{key:"Enter",keyCode:229});
  expect(editor.selectedText()).toBe("B");
  fireEvent.keyDown(root,{key:"Enter"});
  expect(editor.selectedText()).toBe("b");
  fireEvent.click(await findByRole("button",{name:"编辑表格"}));
  fireEvent.click(getByRole("button",{name:"删除行"}));
  expect(editor.selectedText()).toBe("y");
  expect(root.querySelectorAll("tr").length).toBe(2);
  fireEvent.keyDown(root,{key:"Tab"});
  fireEvent.keyDown(root,{key:"Tab"});
  expect(root.querySelectorAll("tr").length).toBe(3);
});

test("nonadjacent columns can be removed as a group and restored",async()=>{
  const {editor,getByRole,findByRole,container}=await open("");
  fireEvent.pointerDown(getByRole("button",{name:"表格"}));
  const root=container.querySelector(".ProseMirror")!;
  await waitFor(()=>expect(root.querySelectorAll("th").length).toBe(3));
  fireEvent.paste(root,{clipboardData:{getData:(key:string)=>key==="text/plain"?"甲\t乙\t丙\na\tb\tc":"",files:[]}});
  const base=editor.getContent();
  fireEvent.click(await findByRole("button",{name:"编辑表格"}));
  fireEvent.click(getByRole("button",{name:"批量编辑列"}));
  fireEvent.click(await findByRole("button",{name:/1.*甲/}));
  fireEvent.click(getByRole("button",{name:/3.*丙/}));
  fireEvent.click(getByRole("button",{name:"删除选中项"}));
  expect(root.querySelectorAll("th").length).toBe(1);
  expect(root.querySelector("th")?.textContent).toContain("乙");
  act(()=>editor.undo());
  expect(editor.getContent()).toBe(base);
});
