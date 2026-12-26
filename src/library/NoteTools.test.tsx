// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { NoteTools } from "./NoteTools";
import type { LibraryDocument } from "../library";
import MediaViewer from "./MediaViewer";
import StandaloneMindmap from "../preview/StandaloneMindmap";
import { makeMap, materialForMap, splitOrigin } from "../content/noteSnapshot";
import { mindPresentation, withMindStyle } from "../content/editableMind";
const request = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: request }));
afterEach(() => {
  cleanup();
  request.mockReset();
});
function documentOf(title: string, projectId = "space"): LibraryDocument {
  return {
    id: title,
    path: "documents/id-" + title + "/" + title,
    title,
    source: "",
    projectId,
    status: "ready",
    updated: 0,
    opened: 0,
  };
}
const current = documentOf("日记.md"),
  another = documentOf("旅行.md");
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
test("connections only expose current-space notes, snapshot respects selection", async () => {
  const foreign = documentOf("保密.md", "private");
  const space = {
    current,
    documents: [current, another, foreign],
    open: vi.fn(),
    createMap: vi.fn(),
  };
  const draft = {
    mode: "link" as const,
    content: "# 七月\n\n只摘取这一句。",
    selection: "只摘取这一句。",
    insert: vi.fn(),
  };
  render(<NoteTools space={space} draft={draft} onClose={vi.fn()} />);
  expect(screen.queryByText("保密.md")).toBeNull();
  click("旅行.md");
  expect(draft.insert).toHaveBeenCalledTimes(1);
  click("生成脑图");
  click("创建可编辑脑图");
  const [title, value, original] = space.createMap.mock.calls[0];
  expect(title).toBe("日记.mindmap.md");
  expect(splitOrigin(value).body).toContain("只摘取这一句");
  expect(splitOrigin(value).body).not.toContain("七月");
  expect(original).toBe(draft.content);
});
test("change review refreshes a single map node without losing its layout or sibling provenance", async () => {
  const source = makeMap(
    "日记",
    another.id,
    materialForMap("# 海边\n# 登山", ""),
  );
  const refs = splitOrigin(source).references!;
  const first = [...refs.items.keys()][0];
  const saved = withMindStyle(
    source,
    "markdown",
    "minimal",
    new Map([[first, { x: 25, y: 10 }]]),
  );
  const apply = vi.fn();
  request.mockResolvedValue({ hash: "hash", content: "# 湖畔\n# 登山" });
  render(
    <StandaloneMindmap
      noteSpace={{
        current,
        documents: [current, another],
        open: vi.fn(),
        createMap: vi.fn(),
      }}
      title="日记"
      source={saved}
      viewKey="fixture"
      onApply={apply}
      onError={vi.fn()}
      onHistory={vi.fn()}
    />,
  );
  fireEvent.focus(screen.getByRole("treeitem", { name: "海边" }));
  click("回到原文");
  await screen.findByText("# 湖畔");
  expect(apply).not.toHaveBeenCalled();
  click("用此行更新节点");
  const changed = mindPresentation(apply.mock.calls[0][1], "markdown");
  expect(changed.style).toBe("minimal");
  const result = splitOrigin(changed.body);
  const keys = [...result.references!.items.keys()];
  expect(changed.positions.get(keys[0])).toEqual({ x: 25, y: 10 });
  expect(result.references!.items.get(keys[1])?.line).toBe(2);
  expect(result.body).toContain("- 湖畔");
});
test("gallery scopes thumbnails, shows captions and jumps to a verified source line", async () => {
  const photo = documentOf("日出.jpg.md"),
    other = documentOf("日落.jpg.md"),
    away = documentOf("公园.jpg.md");
  const documents = [photo, other, away, another];
  request.mockImplementation(async (command, args) => {
    if (command === "library_layout")
      return { locations: { [away.id]: "other" } };
    if (command === "note_context")
      return {
        hits: [
          {
            id: args.imagesQuery ? away.id : another.id,
            line: 7,
            snippet: "晚霞",
            hash: "fixture",
          },
        ],
        limited: false,
        skipped: 0,
      };
    return "data:image/jpeg;base64,/9j/";
  });
  const open = vi.fn(),
    append = vi.fn(),
    onReference = vi.fn();
  render(
    <MediaViewer
      path={photo.path}
      content="## 图中文字\n第一天"
      open={open}
      onReference={onReference}
      append={append}
      documents={documents}
    />,
  );
  click("图库");
  await screen.findByText("日落.jpg");
  expect(screen.queryByText("公园.jpg")).toBeNull();
  click("对比 日落.jpg");
  expect(button("对比 日落.jpg").getAttribute("aria-pressed")).toBe("true");
  click("整个空间");
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "晚霞" },
  });
  await waitFor(() => expect(button("公园.jpg")).toBeTruthy());
  click("公园.jpg");
  expect(open).toHaveBeenCalledWith(away);
  click("查看文字");
  fireEvent.change(screen.getByLabelText("添加图注"), {
    target: { value: "小渔村" },
  });
  click("保存图注");
  expect(append).toHaveBeenCalledWith("\n\n## 图注\n\n小渔村\n");
  click("查看引用笔记");
  fireEvent.click(await screen.findByText(/旅行.md/));
  expect(onReference).toHaveBeenCalledWith(
    another,
    expect.objectContaining({ startLine: 7, hash: "fixture" }),
  );
});

test("source review reaches heading 101 without accepting any of the first hundred",async()=>{
  const saved=makeMap("日记",another.id,materialForMap("# 已有关联",""));
  const apply=vi.fn();
  request.mockResolvedValue({hash:"h",content:"# 已有关联\n"+Array.from({length:101},(_,i)=>"# 新增"+(i+1)).join("\n")});
  render(<StandaloneMindmap noteSpace={{current,documents:[current,another],open:vi.fn(),createMap:vi.fn()}} title="日记" source={saved} viewKey="review-101" onApply={apply} onError={vi.fn()} onHistory={vi.fn()} />);
  click("查看变化");
  fireEvent.click(await screen.findByRole("button",{name:"末页"}));
  expect(screen.getByText(/新增101/)).toBeTruthy();
  expect(apply).not.toHaveBeenCalled();
  click("加入脑图");
  expect(apply).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog")).toBeTruthy();
});
