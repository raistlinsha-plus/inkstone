// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { decode } from "../board/board";
import { CreateEntry } from "./CreateEntry";
import { NewMenu } from "./LibraryMenus";

afterEach(cleanup);

function entry(
  kind: "note" | "map" | "board" | "folder" | "paste",
  initialText?: string,
) {
  const submit = vi.fn();
  render(
    <CreateEntry
      kind={kind}
      submit={submit}
      close={vi.fn()}
      space="旅行"
      folder="欧洲"
      folders={["欧洲", "欧洲/安纳西"]}
      initialText={initialText}
      busy={false}
      error=""
    />,
  );
  const input = screen.getByLabelText(
    kind === "folder" ? "文件夹名称" : "标题",
  ) as HTMLInputElement;
  const name = (value: string) =>
    fireEvent.change(input, { target: { value } });
  const form = input.closest("form")!;
  const save = () => fireEvent.submit(form);
  return { submit, name, input, save };
}

test("keyboard opens the create menu, wraps, dismisses, then leaves focus with the outside target", () => {
  const start = vi.fn();
  render(
    <>
      <NewMenu
        space="旅行"
        folder="欧洲/安纳西"
        disabled={false}
        start={start}
        importDoc={vi.fn()}
        openImages={vi.fn()}
      />
      <button>其他</button>
    </>,
  );
  const button = screen.getByRole("button", { name: "新建" });
  const key = (key: string) =>
    fireEvent.keyDown(document.activeElement!, { key });
  const item = (name: string) => screen.getByRole("menuitem", { name });
  button.focus();
  key("ArrowUp");
  expect(document.activeElement).toBe(item("生成图片"));
  key("ArrowDown");
  expect(document.activeElement).toBe(item("新建文档"));
  key("End");
  expect(document.activeElement).toBe(item("生成图片"));
  key("Home");
  key("ArrowDown");
  expect(document.activeElement).toBe(item("新建白板"));
  key("Escape");
  expect(document.activeElement).toBe(button);
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(button);
  fireEvent.click(item("新建脑图"));
  expect(start).toHaveBeenCalledWith("map");
  expect(button.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(button);
  const other = screen.getByRole("button", { name: "其他" });
  fireEvent.pointerDown(other);
  other.focus();
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(other);
});

test("a selected board title accepts IME confirmation without accidental creation", () => {
  const { input, name, save, submit } = entry("board");
  expect(document.activeElement).toBe(input);
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe(
    "未命名白板",
  );
  fireEvent.compositionStart(input);
  name("出行.board.md");
  fireEvent.compositionEnd(input);
  save();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.keyUp(input, { key: "Enter" });
  save();
  const result = submit.mock.calls[0][0];
  expect(result.title).toBe("出行.board.md");
  expect(result.folder).toBe("欧洲");
  expect(decode(result.content)?.board).toMatchObject({
    title: "出行",
    cards: [],
    links: [],
  });
});

test("mind maps get one suffix and the heading uses just the entered title", () => {
  const { name, save, submit } = entry("map");
  name("路线.mindmap.md");
  fireEvent.change(screen.getByLabelText("创建位置"), {
    target: { value: "" },
  });
  save();
  expect(submit).toHaveBeenCalledWith({
    title: "路线.mindmap.md",
    content: "# 路线\n\n- 第一个想法\n",
    folder: "",
  });
});

test("plain documents accept existing extensions but cannot masquerade as typed boards", () => {
  const { name, save, submit } = entry("note");
  for (const value of [
    "",
    "../出行",
    "出行.board.md",
    "出行.mindmap",
    "出行.jpg",
    "文".repeat(118),
  ]) {
    name(value);
    save();
  }
  expect(submit).not.toHaveBeenCalled();
  name("出行.txt");
  expect((screen.getByLabelText("文档格式") as HTMLSelectElement).value).toBe(
    "txt",
  );
  fireEvent.change(screen.getByLabelText("文档格式"), {
    target: { value: "json" },
  });
  save();
  expect(submit).toHaveBeenCalledWith({
    title: "出行.json",
    content: "",
    folder: "欧洲",
  });
});

test("clipboard text stays verbatim and typing the extension does not duplicate it", () => {
  const content = "  # 资料\n\n- 行程\n";
  const { name, save, submit } = entry("paste", content);
  name("资料.md");
  save();
  expect(submit).toHaveBeenCalledWith({
    title: "资料.md",
    content,
    folder: "欧洲",
  });
});

test("folder validation follows the selected parent and the backend UTF-8 byte limit", () => {
  const { name, save, submit } = entry("folder");
  name("安纳西");
  save();
  expect(screen.getByRole("alert").textContent).toContain("同名文件夹");
  name("安".repeat(41));
  save();
  expect(screen.getByRole("alert").textContent).toContain("120 字节");
  expect(submit).not.toHaveBeenCalled();
  name("安纳西");
  fireEvent.change(screen.getByLabelText("创建位置"), {
    target: { value: "" },
  });
  save();
  expect(submit).toHaveBeenCalledWith({
    title: "安纳西",
    content: "",
    folder: "",
  });
});
