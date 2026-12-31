// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
const api = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
import LibraryBrowser from "./LibraryBrowser";
import type { LibraryDocument } from "./library";
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function renderLibrary(
  refresh: () => Promise<void>,
  documents: LibraryDocument[] = [],
) {
  const onProject = vi.fn(),
    onError = vi.fn(),
    onMutationBusy = vi.fn();
  render(
    <LibraryBrowser
      compact
      view={{
        projects: [{ id: "s1", title: "旧空间" }],
        documents,
        pendingImports: [],
      }}
      projectId="s1"
      busy={false}
      onProject={onProject}
      onOpen={() => {}}
      onNew={() => {}}
      onImport={() => {}}
      onRefresh={refresh}
      onTrash={async () => {}}
      onBeforeAction={async () => true}
      onError={onError}
      onMutationBusy={onMutationBusy}
    />,
  );
  return { onProject, onError, onMutationBusy };
}
test("the space switcher lists spaces and creation, leaving management to settings", () => {
  renderLibrary(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "当前空间" }));
  expect(screen.getByRole("menuitemradio", { name: "旧空间" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "新建空间" })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: /重命名空间|知识图谱|属性表/ })).toBeNull();
});

test("space creation is single flight and stays guarded until its list refresh completes", async () => {
  let commit!: (v: unknown) => void, refresh!: () => void;
  const creation = new Promise((r) => {
    commit = r;
  });
  api.invoke.mockImplementation((name: string) =>
    name === "library_create_project"
      ? creation
      : Promise.resolve({
          version: 1,
          sort: "nameAsc",
          pinnedCollapsed: false,
        }),
  );
  const props = renderLibrary(
    () =>
      new Promise((r) => {
        refresh = r;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "当前空间" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "新建空间" }));
  fireEvent.change(screen.getByLabelText("空间名称"), {
    target: { value: "新空间" },
  });
  const form = screen.getByLabelText("空间名称").closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() =>
    expect(
      api.invoke.mock.calls.filter(
        ([name]) => name === "library_create_project",
      ),
    ).toHaveLength(1),
  );
  await act(async () => commit({ id: "s2" }));
  expect(props.onMutationBusy.mock.calls).toEqual([[true]]);
  expect(screen.queryByLabelText("空间名称")).toBeNull();
  await act(async () => refresh());
  await waitFor(() => expect(props.onProject).toHaveBeenCalledWith("s2", true));
  expect(api.invoke).toHaveBeenCalledWith("library_create_project", {
    title: "新空间",
  });
});
test("a failed refresh after a committed space never leaves a repeatable create form", async () => {
  api.invoke.mockImplementation(async (name: string) =>
    name === "library_create_project"
      ? { id: "s2" }
      : { version: 1, sort: "nameAsc", pinnedCollapsed: false },
  );
  const refresh = vi.fn().mockRejectedValueOnce(Error("刷新中断")).mockResolvedValueOnce(undefined);
  const props = renderLibrary(refresh);
  fireEvent.click(screen.getByRole("button", { name: "当前空间" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "新建空间" }));
  fireEvent.change(screen.getByLabelText("空间名称"), {
    target: { value: "新空间" },
  });
  fireEvent.submit(screen.getByLabelText("空间名称").closest("form")!);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("刷新中断"));
  expect(screen.getByRole("status").textContent).toContain("空间已保存");
  fireEvent.click(screen.getByRole("button", {name:"重新加载列表"}));
  await waitFor(() => expect(props.onProject).toHaveBeenCalledWith("s2", true));
  expect(screen.queryByLabelText("空间名称")).toBeNull();
  expect(
    api.invoke.mock.calls.filter(([name]) => name === "library_create_project"),
  ).toHaveLength(1);
});

function renderHome() {
  const make = (id: string, path: string, projectId = "s1") => ({
    id,
    path,
    title: path,
    projectId,
    source: "",
    updated: 1,
    opened: 1,
    status: "ready" as const,
  });
  const manage = vi.fn();
  const organize = vi.fn();
  const pin = vi.fn().mockResolvedValue(undefined);
  api.invoke.mockImplementation(async (command) => command === "wiki_topic_overview" ? undefined : {});
  render(
    <LibraryBrowser
      view={{
        projects: [
          { id: "s1", title: "研究" },
          { id: "s2", title: "私人" },
        ],
        documents: [
          make("m", "guide.md"),
          make("j", "report.json"),
          make("x", "other.md", "s2"),
        ],
        pendingImports: [],
      }}
      projectId="s1"
      pins={["m"]}
      onPin={pin}
      onManage={manage}
      onOrganize={organize}
      onTopics={vi.fn()}
      busy={false}
      onProject={() => {}}
      onOpen={() => {}}
      onNew={() => {}}
      onImport={() => {}}
      onRefresh={async () => {}}
      onTrash={async () => {}}
      onBeforeAction={async () => true}
      onError={() => {}}
    />,
  );
  return { manage, pin, organize };
}

test("home only shows extraction actions for selected text notes and returns focus on clear", async () => {
  const { manage, organize } = renderHome();
  fireEvent.click(screen.getByRole("button", { name: "管理此空间" }));
  expect(manage).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: /知识图谱|属性表|提取属性|提取到图谱/ })).toBeNull();
  const note = screen.getByRole<HTMLInputElement>("checkbox", { name: "选择 guide.md" });
  fireEvent.click(note);
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 report.json" }));
  fireEvent.click(screen.getByRole("button", { name: "帮我整理 · 1" }));
  expect(organize).toHaveBeenCalledWith(["m"]);
  expect(screen.getByRole("button", { name: "提取属性 · 1" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "提取到图谱 · 1" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "清除全部选择" }));
  expect(note.checked).toBe(false);
  expect(document.activeElement).toBe(note);
  expect(screen.queryByRole("group", { name: "处理已选笔记" })).toBeNull();
});

test("the workbench scopes recent documents, pinning and type views without repeating sidebar controls", async () => {
  const { pin } = renderHome();
  expect(screen.queryByText("other.md")).toBeNull();
  expect(screen.queryByLabelText("文档空间")).toBeNull();
  expect(screen.queryByPlaceholderText("查找文档标题…")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "置顶" }));
  expect(screen.queryByText("report.json")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "文档操作 guide.md" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "取消置顶" }));
  await waitFor(() => expect(pin).toHaveBeenCalledWith("m", false));
  fireEvent.click(screen.getByRole("button", { name: "全部资料" }));
  fireEvent.change(screen.getByRole("combobox", { name: "文档类型筛选" }), {target:{value:"json"}});
  expect(screen.queryByText("guide.md")).toBeNull();
  expect(screen.getByText("report.json")).toBeTruthy();
});

test("document actions dismiss on the first outside click or key without stealing the new focus or clearing a rename", async () => {
  const doc = (id: string) => ({
    id,
    title: id + ".md",
    path: id + ".md",
    projectId: "s1",
    status: "ready" as const,
    source: "",
    updated: 1,
    opened: 1,
  });
  renderLibrary(async () => {}, [doc("one"), doc("two")]);
  const one = screen.getByRole("button", { name: "文档操作 one.md" });
  const two = screen.getByRole("button", { name: "文档操作 two.md" });
  fireEvent.click(screen.getByRole("button", { name: "查找文档" }));
  const search = screen.getByRole("textbox", { name: "查找文档" });
  fireEvent.click(one);
  expect(screen.getByRole("menu")).toBeTruthy();
  fireEvent.pointerMove(search);
  expect(screen.getByRole("menu")).toBeTruthy();
  fireEvent.pointerDown(search);
  expect(screen.queryByRole("menu")).toBeNull();
  act(() => search.focus());
  fireEvent.click(search);
  fireEvent.change(search, { target: { value: "o" } });
  expect(document.activeElement).toBe(search);
  fireEvent.click(one);
  fireEvent.pointerDown(two);
  fireEvent.click(two);
  expect(screen.getByRole("menu", { name: "two.md的操作" })).toBeTruthy();
  expect(one.getAttribute("aria-expanded")).toBe("false");
  const rename = screen.getByRole("menuitem", { name: "重命名标题" });
  expect(document.activeElement).toBe(rename);
  fireEvent.keyDown(rename, { key: "ArrowUp" });
  expect(document.activeElement?.textContent).toBe("移到回收站");
  fireEvent.keyDown(document.activeElement!, {
    key: "Escape",
    isComposing: true,
  });
  expect(screen.getByRole("menu")).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(two);
  fireEvent.keyDown(two, { key: "ArrowUp" });
  fireEvent.click(screen.getByRole("menuitem", { name: "重命名标题" }));
  const draft = screen.getByRole("textbox", { name: "新文档标题" });
  expect(document.activeElement).toBe(draft);
  fireEvent.change(draft, { target: { value: "草稿" } });
  fireEvent.pointerDown(search);
  expect((draft as HTMLInputElement).value).toBe("草稿");
});

test("an entered folder lists only direct children and all create paths use the breadcrumb destination", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const tree = {
    folders: ["A", "A/B", "A/B/C", "Other"],
    locations: { note: "A", deep: "A/B" },
    archived: false,
    pinned: false,
  };
  const docs = ["note", "deep", "root"].map((id) => ({
    id,
    projectId: "s1",
    title: id + ".md",
    path: id + ".md",
    source: "",
    updated: 1,
    opened: 0,
    status: "ready" as const,
  }));
  const open = vi.fn(),
    add = vi.fn(),
    copy = vi.fn(),
    navigate = vi.fn();
  api.invoke.mockImplementation(async (cmd) =>
    cmd === "library_layout"
      ? tree
      : cmd === "library_create_document"
        ? docs[0]
        : null,
  );
  try {
    render(
      <LibraryBrowser
        view={{
          projects: [{ id: "s1", title: "资料" }],
          documents: docs,
          pendingImports: [],
        }}
        projectId="s1"
        busy={false}
        browseFolder="A"
        onBrowseFolder={navigate}
        onNew={add}
        onImport={copy}
        onProject={vi.fn()}
        onOpen={open}
        onRefresh={async () => {}}
        onTrash={async () => {}}
        onBeforeAction={async () => true}
        onError={(e) => {
          throw e;
        }}
      />,
    );
    const child = await screen.findByRole("button", { name: "B" });
    expect(screen.getByTitle("note.md")).toBeTruthy();
    expect(screen.queryByTitle("deep.md")).toBeNull();
    expect(screen.queryByTitle("root.md")).toBeNull();
    expect(screen.queryByRole("button", { name: "C" })).toBeNull();
    fireEvent.click(child);
    expect(navigate).toHaveBeenCalledWith("A/B");
    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "新建文档" }));
    expect(add).toHaveBeenCalledWith("A", { kind: "note", folders: tree.folders });
    fireEvent.click(screen.getByRole("button", { name: "导入文档" }));
    expect(copy).toHaveBeenCalledWith(undefined, "A");
    const area = screen.getByRole("region", { name: "我的文档" });
    fireEvent.paste(area, { clipboardData: { getData: () => "# 资料\n内容" } });
    expect(add).toHaveBeenLastCalledWith("A", {
      kind: "paste",
      folders: tree.folders,
      text: "# 资料\n内容",
    });
    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "新建文件夹" }));
    fireEvent.change(screen.getByLabelText("文件夹名称"), {target:{value:"新目录"}});
    fireEvent.change(screen.getByLabelText("创建位置"), {target:{value:"Other"}});
    fireEvent.click(screen.getByRole("button", { name: "创建" }));
    await waitFor(() => expect(navigate).toHaveBeenLastCalledWith("Other/新目录"));
    expect(api.invoke).toHaveBeenCalledWith("library_layout", {
      projectId:"s1", action:"folder", value:"Other/新目录", documentId:undefined,
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("all ready notes remain searchable beyond the first page and old list limit", async () => {
  const notes = Array.from({ length: 2001 }, (_, index) => ({
    id: String(index),
    path: String(index),
    title: `资料${index + 1}.md`,
    status: "ready" as const, projectId: "s1", updated: 1, opened: 1, source: "",
  }));
  renderLibrary(async () => {}, notes);
  const more = document.querySelector<HTMLButtonElement>(".library-more")!;
  expect(more.textContent).toContain("60 / 2001");
  fireEvent.click(more);
  expect(more.textContent).toContain("120 / 2001");
  fireEvent.click(screen.getByRole("button",{name:"定位末项"}));
  expect(screen.queryByText(/加载更多/)).toBeNull();
  expect(screen.getByText(/加载前面的文档/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "查找文档" }));
  fireEvent.change(screen.getByRole("textbox", { name: "查找文档" }), { target: { value: "资料2001" } });
  expect(screen.getByText("资料2001.md")).toBeTruthy();
  expect(screen.queryByText(/加载更多/)).toBeNull();
}, 12000);

test("single-note ZIPs start private and export only the last reviewed file manifest", async () => {
  const d = { id: "1", title: "导出.md", path: "1.md", status: "ready" as const, projectId: "s1", updated: 1, opened: 1, source: "" };
  api.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "library_bundle_preview") return { files: args.options.linked ? ["导出.md","相关.md"] : ["导出.md"], digest: args.options.linked ? "all" : "self", warnings: ["缺失的图片"], documents:1, bytes:100 };
    if(cmd === "library_export")return;
    return {version:1,sort:"nameAsc",pinnedCollapsed:false};
  });
  renderLibrary(async () => {}, [d]);
  fireEvent.click(screen.getByLabelText("文档操作 导出.md"));
  fireEvent.click(await screen.findByText("导出含附件包"));
  await screen.findByText("缺失的图片");
  expect(api.invoke).toHaveBeenCalledWith("library_bundle_preview",{projectId:"s1",documentId:"1",options:{linked:false,originals:false}});
  expect(api.invoke.mock.calls.some(([cmd])=>cmd==="library_export")).toBe(false);
  fireEvent.click(screen.getByLabelText("包含本空间的关联文档及其后续链接"));
  await screen.findByText("相关.md");
  fireEvent.click(screen.getByRole("button",{name:"导出 ZIP…"}));
  expect(api.invoke).toHaveBeenCalledWith("library_export",{projectId:"s1",documentId:"1",options:{linked:true,originals:false},bundle:true,digest:"all"});
});
