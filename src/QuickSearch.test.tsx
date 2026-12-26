// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readEditorSession, saveEditorSession } from "./document/editorSession";
import QuickSearch from "./shell/QuickSearch";
import { searchTasks, searchCreations } from "./space/quickSearch";
import {
  rememberLocation,
  rememberStartup,
  restoreLocation,
  searchPinned,
} from "./shell/workLocation";
import { setLanguagePreference } from "./i18n";
import type { Workspace } from "./types";
import type { LibraryDocument } from "./library";

const api = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: api }));
const workspace: Workspace = {
  root: "/library/a",
  name: "Notes",
  managedProjectId: "a",
  files: [],
  stats: { documents: 2, chunks: 2, vectors: 0, embeddingReady: false },
};
const doc = (
  projectId: string,
  title: string,
  status: "ready" | "trashed" = "ready",
): LibraryDocument => ({
  id: projectId + title,
  projectId,
  title,
  path: title,
  updated: 1,
  opened: 0,
  source: "",
  status,
});
const library = {
  projects: [
    { id: "a", title: "Notes" },
    { id: "b", title: "Travel" },
  ],
  documents: [
    doc("a", "Plan"),
    doc("a", "Old plan", "trashed"),
    doc("b", "Trip plan"),
  ],
  pendingImports: [],
};
beforeEach(() => {
  setLanguagePreference("en");
  api.mockReset();
  api.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  setLanguagePreference("zh-CN");
  localStorage.clear();
});
test("visible scope, keyboard open, no stale result during space switch and title matching without an index", async () => {
  let finish!: (v: unknown[]) => void;
  api.mockImplementation((_cmd, args) =>
    args.projectId === "a"
      ? new Promise((r) => {
          finish = r;
        })
      : Promise.resolve([]),
  );
  const open = vi.fn().mockResolvedValue(true),
    close = vi.fn();
  render(
    <QuickSearch
      workspace={workspace}
      library={library}
      onClose={close}
      onOpen={open}
    />,
  );
  const field = screen.getByRole("combobox", {
    name: "Find a title or passage",
  });
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "plan" } });
  expect(screen.getByRole("option", { name: "Documents · Plan" })).toBeTruthy();
  expect(screen.queryByText("Old plan")).toBeNull();
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("quick_search_passages", {
      projectId: "a",
      query: "plan",
      withBudget: true, requestId: expect.any(String),
    }),
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Search in space" }), {
    target: { value: "b" },
  });
  const id = api.mock.calls.find(([name]) => name === "quick_search_passages")![1].requestId;
  expect(api).toHaveBeenCalledWith("cancel_search", { requestId: id });
  await act(async () =>
    finish([{ id: 2, title: "STALE", path: "private", text: "past" }]),
  );
  expect(screen.queryByText(/STALE/)).toBeNull();
  fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
  expect(open).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith({ kind: "file", path: "Trip plan" }, "b"),
  );
  expect(close).toHaveBeenCalledOnce();
});
test("history preserves ownership and search dismissal restores the composer", async () => {
  const composer = document.createElement("textarea");
  document.body.appendChild(composer);
  composer.focus();
  api.mockResolvedValue([
    {
      id: "chat-B",
      general: false,
      title: "Revisions",
      scopeLabel: "Brief.md",
    },
  ]);
  const open = vi.fn().mockResolvedValue(true),
    close = vi.fn();
  const ui = render(
    <QuickSearch
      workspace={workspace}
      library={library}
      onClose={close}
      returnFocus={composer}
      onOpen={open}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
  const row = await screen.findByRole("option", {
    name: "Conversations · Revisions",
  });
  expect(within(row).getByText("Brief.md")).toBeTruthy();
  fireEvent.click(row);
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith(
      { kind: "history", id: "chat-B", general: false },
      "a",
    ),
  );
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  ui.unmount();
  expect(document.activeElement).toBe(composer);
  composer.remove();
});
test("new and returning installs, explicit startup and saved chat selection", () => {
  expect(restoreLocation(false)).toEqual({ destination: "desk" });
  expect(restoreLocation(true)).toEqual({ destination: "documents" });
  rememberLocation({ destination: "chat", project: "a", conversation: "B" });
  expect(restoreLocation(true).conversation).toBe("B");
  rememberStartup("documents");
  expect(restoreLocation(true).destination).toBe("documents");
  expect(restoreLocation(true).conversation).toBeUndefined();
  expect(searchPinned()).toBe(true);
});

test("local lookup uses the current space and keeps a query distinct from full search", async () => {
  const open = vi.fn().mockResolvedValue(true);
  render(<QuickSearch workspace={workspace} library={library} onClose={vi.fn()} onOpen={open} />);
  fireEvent.change(screen.getByRole("combobox", {name:"Search in space"}), {target:{value:"b"}});
  fireEvent.change(screen.getByRole("combobox", {name:"Find a title or passage"}), {target:{value:"A-017"}});
  fireEvent.click(screen.getByRole("button", {name:"Prepare local lookup in Chat"}));
  await waitFor(() => expect(open).toHaveBeenCalledWith({kind:"lookup",query:"A-017"}, "b"));
});

test("personal tasks stay global while both media sources use the selected space", async () => {
  api
    .mockResolvedValueOnce([{ id: "task" }])
    .mockResolvedValueOnce([{ createdAt: 2 }])
    .mockResolvedValueOnce([{ createdAt: 3 }]);
  expect(await searchTasks()).toEqual([{ id: "task" }]);
  expect(await searchCreations("b")).toEqual([
    { kind: "video", createdAt: 3 },
    { kind: "image", createdAt: 2 },
  ]);
  expect(api.mock.calls).toEqual([
    ["personal_task_list", {}],
    ["creation_list", { projectId: "b" }],
    ["video_list", { projectId: "b" }],
  ]);
});

test("resume brings back unfinished tasks and pending videos, respecting hide recent",async()=>{
  const open=vi.fn().mockResolvedValue(true);
  api.mockImplementation(async cmd=>{
    if(cmd==="quick_search_history")return [{id:"c",title:"Trip",turn:"last",candidate:"kept",general:true,excerpt:"Leaf only"}];
    if(cmd==="video_list")return [{id:"v",kind:"video",prompt:"Waves",model:"movie",status:"queued",createdAt:9}];
    return [];
  });
  render(<QuickSearch workspace={workspace} library={library} onOpen={open} onClose={vi.fn()}/>);
  await screen.findByText("Leaf only");
  fireEvent.click(await screen.findByText("Waves"));
  await waitFor(()=>expect(open).toHaveBeenCalledWith(expect.objectContaining({kind:"creation"}),"a"));
  fireEvent.click(screen.getByText("Hide recent"));
  expect(screen.queryByText("Waves")).toBeNull();
  expect(screen.queryByText("Leaf only")).toBeNull();
  expect(api.mock.calls.some(c=>c[0]==="video_check")).toBe(false);
  for(const v of ["tasks","calendar"] as const){
    rememberStartup(v);
    expect(restoreLocation(true).destination).toBe(v);
  }
});
test("answer search previews a historical branch without navigating until explicit continuation", async () => {
  const open = vi.fn().mockResolvedValue(true);
  api.mockImplementation(async (cmd) => {
    if (cmd === "quick_search_history") return [{
      id: "c", title: "Conversation", turn: "side", candidate: "selected", general: false, excerpt: "Excerpt",
    }];
    if (cmd === "quick_search_answer") return { question: "Previous question", text: "Entire answer", historical: true };
    return [];
  });
  render(<QuickSearch workspace={workspace} library={library} onOpen={open} onClose={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button", { name: "Chat history" }));
  const input = screen.getByRole("combobox", { name: "Find a chat or question" });
  fireEvent.change(input, { target: { value: "answer" } });
  await screen.findByText("Excerpt");
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText("Entire answer");
  expect(screen.getByText("Earlier branch")).toBeTruthy();
  expect(api).toHaveBeenCalledWith("quick_search_answer", {
    projectId: "a", conversation: "c", general: false, turn: "side", candidate: "selected",
  });
  expect(open).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByText("Back to results"), {key:"Escape"});
  const restored = await screen.findByRole<HTMLInputElement>("combobox", { name:"Find a chat or question" });
  expect(restored.value).toBe("answer");
  await waitFor(()=>expect(document.activeElement).toBe(restored));
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Excerpt"));
  fireEvent.click(await screen.findByText("Continue from here"));
  expect(open).toHaveBeenCalledWith({
    kind: "history", id: "c", general: false, turn: "side", candidate: "selected",
  }, "a");
});

test("a stored branch draft keeps the historical preview read-only", async () => {
  const open = vi.fn();
  api.mockImplementation(async cmd => {
    if (cmd === "quick_search_history") return [{
      id: "chat", title: "Conversation", general: true, turn: "root", candidate: "answer",
    }];
    if (cmd === "quick_search_answer") return {
      question: "Earlier question", text: "Earlier answer", historical: true, draftConflict: true,
    };
    return [];
  });
  render(<QuickSearch workspace={workspace} library={library} onOpen={open} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name:"Chat history"}));
  const field = screen.getByRole("combobox", {name:"Find a chat or question"});
  fireEvent.change(field, {target:{value:"Earlier"}});
  fireEvent.click(await screen.findByRole("option", {name:/Conversation$/}));
  await screen.findByText(/unsent draft belongs to another branch/);
  const button = screen.getByRole<HTMLButtonElement>("button", {name:"Continue from here"});
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Back to results"));
  expect(screen.getByRole<HTMLInputElement>("combobox", {name:"Find a chat or question"}).value).toBe("Earlier");
});

test("reading position controls clear only session data and can prevent future writes", () => {
  saveEditorSession("a", "first.md", "source");
  render(<QuickSearch workspace={workspace} library={library} onOpen={vi.fn()} onClose={vi.fn()} />);
  fireEvent.click(screen.getByText("Reading positions and privacy"));
  fireEvent.click(screen.getByRole("button", {name:"Clear all reading positions"}));
  expect(readEditorSession("a")?.path).toBe("first.md");
  fireEvent.click(screen.getByRole("button", {name:"Cancel"}));
  expect(readEditorSession("a")?.path).toBe("first.md");
  fireEvent.click(screen.getByRole("button", {name:"Clear all reading positions"}));
  fireEvent.click(screen.getByRole("button", {name:"Confirm clear positions"}));
  expect(readEditorSession("a")).toBeUndefined();
  saveEditorSession("a", "second.md", "source");
  expect(readEditorSession("a")?.path).toBe("second.md");
  fireEvent.click(screen.getByRole("checkbox", {name:"Remember reading positions"}));
  saveEditorSession("a", "third.md", "source");
  expect(readEditorSession("a")).toBeUndefined();
  fireEvent.click(screen.getByRole("checkbox", {name:"Remember reading positions"}));
  expect(readEditorSession("a")?.path).toBe("second.md");
});

test("a delayed history item cannot change the note selected for resume", async () => {
  let resolve!: (items: unknown[]) => void;
  const pending = new Promise<unknown[]>(finish => { resolve = finish; });
  api.mockImplementation(async name => name === "quick_search_history" ? pending : []);
  const open = vi.fn().mockResolvedValue(true);
  const recent = [
    { ...doc("a", "First.md"), opened: 20 },
    { ...doc("a", "Second.md"), opened: 10 },
  ];
  render(<QuickSearch workspace={workspace} library={{ ...library, documents: recent }} onOpen={open} onClose={vi.fn()} />);
  const field = screen.getByRole("combobox", {name:"Find a title or passage"});
  fireEvent.keyDown(field, {key:"ArrowDown"});
  const selected = screen.getByRole("option", {name:"Resume · Second.md"});
  expect(selected.getAttribute("aria-selected")).toBe("true");
  await act(async () => resolve([{id:"chat",title:"New conversation",general:true,updatedAt:"2026-12-19T00:00:00Z"}]));
  await screen.findByRole("option", {name:"Resume · New conversation"});
  expect(selected.getAttribute("aria-selected")).toBe("true");
  expect(field.getAttribute("aria-activedescendant")).toBe(selected.id);
  fireEvent.keyDown(field, {key:"Enter"});
  await waitFor(() => expect(open).toHaveBeenCalledWith({kind:"file",path:"Second.md"},"a"));
});

test("a bounded search keeps title hits and distinguishes partial results from no matches", async () => {
  api.mockImplementation(async(cmd) => cmd === "quick_search_passages"
    ? {results:[],warning:"budget"} : []);
  render(<QuickSearch workspace={workspace} library={library} onClose={vi.fn()} onOpen={vi.fn()}/>);
  fireEvent.change(screen.getByRole("combobox",{name:"Find a title or passage"}),{target:{value:"plan"}});
  expect(await screen.findByText(/Search limit reached/)).toBeTruthy();
  expect(screen.getByRole("option",{name:"Documents · Plan"})).toBeTruthy();
});
