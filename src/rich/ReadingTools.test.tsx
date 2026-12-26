// @vitest-environment jsdom
import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import {test,expect,vi,afterEach} from "vitest";
import {useState} from "react";
import {WritingMenu,SectionList} from "./ReadingTools";
import {pagesOf} from "./sections";
vi.mock("../TextEditor",()=>({default:()=>null}));
vi.mock("../preview/Markdown",()=>({default:()=>null}));
afterEach(()=>{cleanup();localStorage.clear()});
test("sibling sections with identical labels are distinguished by path and line and reveal the destination",async()=>{
  const jump=vi.fn();
  function Doc(){
    const [text,setText]=useState("# 家庭\n## 计划\n甲\n### 子节\n乙\n## 计划\n丙\n");
    return <SectionList text={text} titles={pagesOf(text).titles} jump={jump} apply={(_,value)=>setText(value)}/>;
  }
  render(<Doc/>);
  fireEvent.keyDown(screen.getByLabelText(/移动整节.*计划.*L2/),{key:"ArrowDown"});
  expect(screen.getByText(/家庭 › 计划 · L2.*家庭 › 计划 · L6/)).toBeTruthy();
  expect(screen.getByText(/共 2 个标题/)).toBeTruthy();
  fireEvent.click(screen.getByText("确认移动"));
  await waitFor(()=>expect(jump).toHaveBeenCalledWith(4));
});
test("writing focus can be exited with the menu closed and the find key follows the platform",()=>{
  const root={current:document.createElement("div")};
  render(<WritingMenu root={root} find={vi.fn()}/>);
  fireEvent.click(screen.getByLabelText("写作与查找"));
  expect(screen.getByText(/Mac/i.test(navigator.platform)?"⌘F":"Ctrl + F")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("专注写作"));
  fireEvent.click(screen.getByLabelText("写作与查找"));
  expect(root.current.dataset.focusWriting).toBe("true");
  fireEvent.click(screen.getByText("退出专注"));
  expect(root.current.dataset.focusWriting).toBe("false");
});

test("F8 toggles temporary panel focus independently of text, font and writing preferences",()=>{
  const root={current:document.createElement("div")};
  root.current.textContent="正文保持原样\n";
  const screen=render(<WritingMenu root={root} find={vi.fn()}/>);
  fireEvent.keyDown(window,{key:"F8",isComposing:true});
  expect(root.current.dataset.readingFocus).toBeUndefined();
  fireEvent.keyDown(window,{key:"F8"});
  expect(root.current.dataset.readingFocus).toBe("true");
  fireEvent.click(screen.getByLabelText("写作与查找"));
  fireEvent.change(screen.getByLabelText("正文字体"),{target:{value:"serif"}});
  fireEvent.change(screen.getByLabelText("阅读宽度"),{target:{value:"narrow"}});
  fireEvent.change(screen.getByLabelText("行距"),{target:{value:"loose"}});
  expect(root.current.dataset.noteFont).toBe("serif");
  expect(root.current.style.getPropertyValue("--note-width")).toBe("640px");
  expect(root.current.style.getPropertyValue("--note-leading")).toBe("2.05");
  fireEvent.click(screen.getByLabelText("恢复周边面板"));
  expect(root.current.dataset.readingFocus).toBeUndefined();
  expect(root.current.textContent).toBe("正文保持原样\n");
});
