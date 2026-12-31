// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { LibraryView, LibraryDocument } from "../library";
const api = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: api }));
import { FileCollection, type Collection } from "./FileCollection";
import { recentKey } from "../shell/deskActivity";
import SpaceProfile from "../space/SpaceProfile";
import { boardName, mindName, imageName } from "./mediaTypes";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem(recentKey);
});

function setup(collection: Exclude<Collection, "trash">, navigation?: object) {
  const doc = (projectId: string, opened = 0): LibraryDocument => ({
    id: "file-" + projectId,
    projectId,
    opened,
    updated: 0,
    title: "计划.md",
    path: "计划.md",
    source: "",
    status: "ready",
  });
  const view: LibraryView = {
    projects: [
      { id: "p1", title: "个人" },
      { id: "p2", title: "旅行" },
      { id: "p3", title: "旧空间", archived: true },
    ],
    documents: [
      doc("p1"),
      doc("p2", 12),
      doc("p3", 90),
      { ...doc("p1", 24), id: "trash", title: "删除", status: "trashed" },
    ],
    pendingImports: [],
  };
  api.mockImplementation(async (command: string) => {
    switch (command) {
      case "epub_files":
        return [
          {
            id: "1",
            title: "旧电子书",
            author: "王一",
            progress: 70,
            imported: true,
          },
          {
            id: "2",
            title: "北欧",
            author: "林澈",
            progress: 45,
            opened: 22,
            imported: false,
          },
        ];
      case "library_collection_metadata":
        return { "file-p2": { folder: "夏天", pinned: true } };
      default:
        throw new Error(command);
    }
  });
  const open = vi.fn();
  render(
    <FileCollection
      collection={collection}
      navigation={navigation}
      view={view}
      selectedProject="p1"
      open={open}
      back={() => {}}
      busy={false}
    />,
  );
  return { open, view };
}
test("all files disambiguates matching paths and routes local EPUB originals and copies by id", async () => {
  const { open, view } = setup("files");
  const target = await screen.findByText("旅行 / 夏天");
  fireEvent.click(target);
  expect(open).toHaveBeenCalledWith(view.documents[1]);
  expect(screen.queryByText("删除")).toBeNull();
  expect(screen.queryByText("旧空间")).toBeNull();
  expect(screen.getAllByText("计划.md")).toHaveLength(2);
  const seen: string[] = [];
  const handler = (e: Event) => seen.push((e as CustomEvent).detail.id);
  window.addEventListener("inkstone:books", handler);
  try {
    fireEvent.click(screen.getByText("导入副本"));
    fireEvent.click(screen.getByText("本机原书"));
    expect(seen).toEqual(["1", "2"]);
    const box = screen.getByRole("searchbox");
    fireEvent.change(box, { target: { value: "林澈" } });
    await waitFor(() => expect(screen.queryByText("导入副本")).toBeNull());
    expect(screen.getByText("本机原书")).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(2);
  } finally {
    window.removeEventListener("inkstone:books", handler);
  }
});
test("recent interleaves known visits without inventing activity for legacy books", async () => {
  setup("recent");
  await screen.findByText("旅行 / 夏天");
  const items = document.querySelectorAll(".dc-name");
  expect([...items].map((item) => item.textContent)).toEqual([
    "北欧.epub林澈",
    "计划.md",
  ]);
});
test("privacy preference suppresses both history and metadata fetches", () => {
  localStorage.setItem(recentKey, "1");
  setup("recent");
  expect(screen.getByText(/最近记录已隐藏/)).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
});
test("favorites are saved pins and never trigger book loading", async () => {
  setup("pinned");
  await screen.findByText("旅行 / 夏天");
  expect(screen.getAllByText("计划.md")).toHaveLength(1);
  expect(api.mock.calls.map((row) => row[0])).toEqual([
    "library_collection_metadata",
  ]);
});
test("a profile edit stays scoped to its space, protects changes and releases the mutation guard", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  const row = { folders: [], locations: {}, pinned: false, archived: false };
  api.mockImplementation(async (_, args) =>
    args.action === "profile"
      ? { ...row, profile: JSON.parse(args.value) }
      : row,
  );
  const project = { id: "p1", title: "读书" };
  const library = {
    view: { projects: [project], documents: [], pendingImports: [] },
    onMutationBusy: vi.fn(),
    onRefresh: vi.fn(),
    onOpen: vi.fn(),
    onBeforeAction: vi.fn(),
    onSpaceRename: vi.fn(),
  };
  render(
    <SpaceProfile
      library={library}
      busy={false}
      root="/library"
      project={project}
      manage={() => {}}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "编辑资料" }));
  fireEvent.click(screen.getByRole("button", { name: "玫瑰" }));
  fireEvent.change(screen.getByLabelText("空间简介"), {
    target: { value: "  读书笔记  " },
  });
  expect(
    screen.getByLabelText("空间资料").getAttribute("data-rules-dirty"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "保存资料" }));
  await screen.findByText("读书笔记");
  expect(api.mock.calls.at(-1)?.[1]).toMatchObject({
    projectId: "p1",
    action: "profile",
    value: JSON.stringify({ description: "读书笔记", color: 3 }),
  });
  expect(library.onMutationBusy.mock.calls).toEqual([[true], [false]]);
  expect(library.onRefresh).toHaveBeenCalledTimes(1);
});
test("typed files and their localized copies are never mistaken for plain notes", () => {
  expect(mindName("mind.mindmap.md")).toBe(true);
  expect(mindName("mind.mindmap 副本.md")).toBe(true);
  expect(mindName("notes.mind.md")).toBe(false);
  expect(imageName("scan.JPG 副本.md")).toBe(true);
  expect(boardName("ideas.board 副本2.md")).toBe(true);
  expect(mindName("any.md")).toBe(false);
});

test("returning restores filters and selection only in the same window", async () => {
  const navigation = new Map();
  setup("files", navigation);
  await screen.findByText("旅行 / 夏天");
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "夏天" },
  });
  await waitFor(() => expect(screen.queryByText("导入副本")).toBeNull());
  fireEvent.click(screen.getByText("旅行 / 夏天"));
  cleanup();
  setup("files", navigation);
  const row = await screen.findByText("旅行 / 夏天");
  expect(document.activeElement).toBe(row.closest("button"));
  expect(screen.getByDisplayValue("夏天")).toBeTruthy();
  cleanup();
  setup("files", new Map());
  await screen.findByText("旅行 / 夏天");
  expect(screen.queryByDisplayValue("夏天")).toBeNull();
});

test("all files cannot reveal visit order when recent history is hidden", async () => {
  localStorage.setItem(recentKey, "1");
  setup("files");
  await screen.findByText("旅行 / 夏天");
  expect(screen.queryByRole("combobox", { name: "排序" })).toBeNull();
  expect(screen.queryByText("最近打开")).toBeNull();
});
