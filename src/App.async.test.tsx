import type { Conversation } from "./assistant/types";
// @vitest-environment jsdom
import { useImperativeHandle, useLayoutEffect, useRef } from "react";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  getConfig,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LibraryDocument, LibraryView } from "./library";
import type { CalendarDocument } from "./content/calendar";
import {
  answerSourceUrl,
  parseAnswerSourceUrl,
  type AnswerSourceLink,
} from "./content/answerSourceLink";
import type { EditorHandle } from "./Editor";
import type { ComponentProps, Ref } from "react";
import type { FileData, Settings, Workspace } from "./types";
import { appVersion } from "./version";

// These full-shell workflows cross several renders and mocked IPC round trips.
// Give each async query its own limit inside the overall workflow budget.
vi.setConfig({ testTimeout: 20_000 });
const originalQueryTimeout = getConfig().asyncUtilTimeout;
configure({ asyncUtilTimeout: 5_000 });
afterAll(() => {
  configure({ asyncUtilTimeout: originalQueryTimeout });
  vi.resetConfig();
});

const api = vi.hoisted(() => ({
  invoke: vi.fn(),
  confirm: vi.fn(),
  realLibrary: false,
  checkDecision: undefined as undefined | (() => Promise<boolean>),
  events: new Map<string, (event: any) => void | Promise<void>>(),
  drop: undefined as
    | undefined
    | ((event: { payload: { type: string; paths: string[]; position?: {x:number;y:number} } }) => void),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: api.invoke,
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, callback: (event: any) => void) => {
    api.events.set(name, callback);
    return Promise.resolve(() => {
      if (api.events.get(name) === callback) api.events.delete(name);
    });
  },
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (callback: typeof api.drop) => {
      api.drop = callback;
      return Promise.resolve(() => {});
    },
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  confirm: api.confirm,
}));
vi.mock("./parser.worker?worker&inline", () => ({
  default: class {
    terminate() {}
  },
}));
vi.mock("./Editor", () => ({
  default: ({
    handleRef,
    content,
    onChange,
    path,
    line,
    position,
    onRange,
    onOpenAnswerSource,
  }: {
    handleRef: Ref<EditorHandle>;
    content: string;
    onChange: (s: string) => void;
    path: string;
    line?: number;
    position?: { selection: number; anchor?: number; scroll: number };
    onRange?: (selected: boolean) => void;
    onOpenAnswerSource?: (source: AnswerSourceLink) => void;
  }) => {
    const surface = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
      if (position && surface.current) {
        surface.current.setSelectionRange(position.anchor ?? position.selection, position.selection);
        surface.current.scrollTop = position.scroll;
      }
    }, []);
    useImperativeHandle(handleRef, () => ({
      focus: () => surface.current?.focus(),
      selectedText: () => content.slice(surface.current?.selectionStart, surface.current?.selectionEnd),
      restorePosition: ({ anchor, selection, scroll }) => {
        if (!surface.current) return;
        surface.current.focus();
        surface.current.setSelectionRange(anchor ?? selection, selection);
        surface.current.scrollTop = scroll;
      },
      capturePosition: () => surface.current ? {
        selection: surface.current.selectionEnd,
        anchor: surface.current.selectionStart,
        scroll: surface.current.scrollTop,
      } : undefined,
      getContent: () => content,
      undo() {},
      redo() {},
      captureInsertion: () => ({
        revision: 0,
        selection: { mode: "source", head: content.length },
      }),
      insertMarkdown: (text, target) =>
        onChange(
          content.slice(0, target.selection.head) +
            "\n\n" +
            text +
            "\n\n" +
            content.slice(target.selection.head),
        ),
    }));
    const href = content.match(/\]\((inkstone-source:[^)]+)\)/)?.[1];
    const citation = href && parseAnswerSourceUrl(href);
    return (
      <>
        <output data-testid="opened-path">
          {path}:{line ?? ""}
        </output>
        {citation && (
          <button onClick={() => onOpenAnswerSource?.(citation)}>
            测试打开回答来源
          </button>
        )}
        <textarea
          ref={surface}
          aria-label="测试正文"
          onSelect={({ currentTarget }) => onRange?.(currentTarget.selectionStart !== currentTarget.selectionEnd)}
          value={content}
          onChange={(e) => onChange(e.target.value)}
        />
      </>
    );
  },
}));
vi.mock("./space/SpaceManager", async (importOriginal) => {
  const module = await importOriginal<typeof import("./space/SpaceManager")>();
  return { ...module, default: (props: ComponentProps<typeof module.default>) => {
    const check = api.checkDecision;
    return check ? <button onClick={()=>props.onOpenDocument?.("b.md",1,{
      project:"p1",hash:"hash-b.md",endLine:1,check,
    })}>测试核对决策来源</button> : <module.default {...props}/>;
  }};
});
vi.mock("./LibraryBrowser", async () => {
  const { default: ActualLibraryBrowser } =
    await vi.importActual<typeof import("./LibraryBrowser")>(
      "./LibraryBrowser",
    );
  return {
    default: ({
      view,
      projectId,
      onOpen,
      onProject,
      onNew,
      compact,
      onBeforeAction,
      onMutationBusy,
      onDocumentChanged,
      ...rest
    }: ComponentProps<typeof ActualLibraryBrowser>) =>
      api.realLibrary ? (
        <ActualLibraryBrowser
          {...rest}
          view={view}
          projectId={projectId}
          onOpen={onOpen}
          onProject={onProject}
          onNew={onNew}
          compact={compact}
          onBeforeAction={onBeforeAction}
          onMutationBusy={onMutationBusy}
          onDocumentChanged={onDocumentChanged}
        />
      ) : !compact ? (
        <div>文档空间首页{rest.onTopics && <button onClick={()=>rest.onTopics?.()}>知识专题</button>}</div>
      ) : (
        <div aria-label="测试文档库">
          <button onClick={rest.onIndex}>资料与搜索</button>
          {api.checkDecision && <button onClick={rest.onManage}>测试管理空间</button>}
          {view.projects.map((p) => (
            <button key={p.id} onClick={() => onProject(p.id)}>
              项目 {p.title}
            </button>
          ))}
          {view.documents
            .filter((d) => d.projectId === projectId)
            .map((d) => (
              <button key={d.id} onClick={() => onOpen(d)}>
                打开 {d.path}
              </button>
            ))}
          <button onClick={()=>onNew()}>测试新建文档</button>
          <button
            onClick={() =>
              void (async () => {
                if (!(await onBeforeAction())) return;
                onMutationBusy?.(true);
                try {
                  await api.invoke("test_source_apply");
                  await onDocumentChanged?.(view.documents[0]);
                } finally {
                  onMutationBusy?.(false);
                }
              })()
            }
          >
            测试来源更新
          </button>
        </div>
      ),
  };
});
vi.mock("./calendar/ProjectCalendar", () => ({
  default: ({
    spacePicker,
    documents,
    onPatch,
    onOpen,
    onUndo,
    canUndo,
  }: {
    spacePicker?: React.ReactNode;
    documents: CalendarDocument[];
    onPatch: (p: {
      documentId: string;
      expectedHash: string;
      content: string;
    }) => Promise<void>;
    onOpen: (p: { path: string; line: number }) => void;
    onUndo: () => void;
    canUndo: boolean;
  }) => (
    <div aria-label="测试项目日历">
      {spacePicker}
      <output data-testid="calendar-documents">
        {documents.map((d) => d.path).join(",")}
      </output>
      <button
        onClick={() => {
          const d = documents[0];
          if (d)
            void onPatch({
              documentId: d.documentId,
              expectedHash: d.hash,
              content: d.content + "\n日程已修改",
            }).catch(() => {});
        }}
      >
        测试修改事项
      </button>
      <button
        onClick={() => {
          if (documents[0]) onOpen({ path: documents[0].path, line: 7 });
        }}
      >
        测试打开原文
      </button>
      <button onClick={onUndo} disabled={!canUndo}>
        测试撤销事项
      </button>

    </div>
  ),
}));
vi.mock("./companion/CompanionDock", () => ({ default: () => null }));
import App from "./App";
import { scanTrackedTasks } from "./content/tasks";
import { defaultRerankProvider } from "./types";
import bundledSample from "../examples/v0.8.5/离线体验：社区阅读活动.md?raw";

const stats = { documents: 0, chunks: 0, vectors: 0, embeddingReady: false };
const provider = {
  enabled: false,
  baseUrl: "",
  model: "",
  dimensions: null,
  maxInputChars: 1800,
  batchSize: 8,
  contextChars: 16000,
};
const settings: Settings = {
  embedding: { ...provider },
  chat: { ...provider },
  rerank: { ...defaultRerankProvider },
  hasEmbeddingKey: false,
  hasChatKey: false,
  hasRerankKey: false,
};
const workspace = (id: string): Workspace => ({
  root: "/library/" + id,
  name: id,
  managedProjectId: id,
  files: [],
  stats,
});
const libraryDoc = (path: string, projectId = "p1"): LibraryDocument => ({
  id: path,
  projectId,
  path,
  title: path,
  source: "",
  updated: 0,
  opened: 0,
  status: "ready",
});
const view: LibraryView = {
  projects: [
    { id: "p1", title: "p1" },
    { id: "p2", title: "p2" },
  ],
  documents: [libraryDoc("a.md"), libraryDoc("b.md"), libraryDoc("c.md", "p2")],
  pendingImports: [],
};
const disk = new Map<string, FileData>();
const overrides = new Map<string, (args: Record<string, any>) => unknown>();
let mockConversation: any = null;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
const file = (path: string, content = "正文 " + path): FileData => ({
  path,
  content,
  hash: "hash-" + path,
  draft: null,
  missing: false,
});
function calls(command: string) {
  return api.invoke.mock.calls.filter(([name]) => name === command);
}
async function boot() {
  render(<App />);
  await screen.findByRole("button", { name: "打开 a.md" });
}
async function readyComposer(label: string) {
  const composer = (await screen.findByLabelText(label)) as HTMLTextAreaElement;
  await waitFor(() => expect(composer.disabled).toBe(false));
  return composer;
}
async function openDetailedSearch() {
  fireEvent.click(screen.getByRole("button", { name: "搜索与继续" }));
  fireEvent.click(await screen.findByRole("button", { name: "进入完整资料检索" }));
  await waitFor(() => expect(screen.queryByRole("dialog", {name:"搜索与继续"})).toBeNull());
}
async function openDocument(path: string) {
  fireEvent.click(screen.getByRole("button", { name: "打开 " + path }));
  await waitFor(() =>
    expect(
      (screen.getByLabelText("测试正文") as HTMLTextAreaElement).value,
    ).toBe(disk.get(path)?.content),
  );
}

test("the managed workbench offers the first-question guide on startup", async () => {
  api.realLibrary = true;
  render(<App />);
  const guide = await screen.findByRole("region", { name: "开始使用" });
  fireEvent.click(within(guide).getByText("从资料到第一条回答"));
  expect(
    within(guide).getByRole("button", { name: "导入我的资料" }),
  ).toBeTruthy();
  fireEvent.click(within(guide).getByRole("button", { name: "打开问答" }));
  const composer = await readyComposer("向当前空间提问");
  expect(document.activeElement).toBe(composer);
});

async function openSampleAndSearch(content = bundledSample) {
  api.realLibrary = true;
  const sample = {
    ...libraryDoc("离线体验：社区阅读活动.md", "demo-project"),
    id: "17903a22-3f62-4bcd-8691-8720c50478a7",
  };
  const saving = deferred<LibraryDocument>();
  const saved = { ...file(sample.path, content), hash: "a".repeat(64) };
  disk.set(sample.path, saved);
  let prepared = false;
  overrides.set("library_list", () =>
    prepared
      ? {
          ...view,
          projects: [...view.projects, { id: sample.projectId, title: "离线体验" }],
          documents: [...view.documents, sample],
        }
      : view,
  );
  overrides.set("library_prepare_local_example", () => saving.promise);
  overrides.set("search", () => ({
    results: [
      {
        id: 1,
        path: sample.path,
        title: sample.title,
        hash: saved.hash,
        startLine: 7,
        endLine: 7,
        heading: "活动安排",
        text: "计划开展 4 场阅读活动。",
        evidence: true,
      },
    ],
    evidenceCount: 1,
    candidateCount: 1,
    warning: null,
    semantic: false,
    retrievalMode: "bm25",
    rerankStatus: "not-requested",
  }));
  render(<App />);
  const guide = within(await screen.findByRole("region", { name: "开始使用" }));
  fireEvent.click(guide.getByText("从资料到第一条回答"));
  const start = guide.getByRole("button", { name: "用示例体验" });
  expect(calls("library_prepare_local_example")).toHaveLength(0);
  act(() => {
    fireEvent.click(start);
    fireEvent.click(start);
  });
  await waitFor(() =>
    expect(calls("library_prepare_local_example")).toEqual([
      ["library_prepare_local_example", undefined],
    ]),
  );
  prepared = true;
  await act(async () => saving.resolve(sample));
  const search = await screen.findByLabelText<HTMLInputElement>("搜索资料", { selector: "input" });
  const searchPanel = within(search.closest("aside")!);
  expect(search.value).toBe("阅读活动");
  expect(calls("open_library").at(-1)?.[1]).toEqual({ projectId: sample.projectId });
  const openSearch = within(search.form!).getByRole("button", { name: "执行搜索" });
  fireEvent.click(openSearch);
  const source = await searchPanel.findByRole("button", {
    name: /关键词命中.*计划开展 4 场阅读活动/,
  });
  expect(screen.getByText("本地关键词（BM25）")).toBeTruthy();
  expect(screen.queryByText(/not-requested/)).toBeNull();
  expect(calls("search")).toEqual([
    [
      "search",
      expect.objectContaining({
        query: "阅读活动",
        scope: sample.path,
        semantic: false,
        retrievalMode: "keyword",
      }),
    ],
  ]);
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(source);
  await waitFor(() =>
    expect(screen.getByTestId("opened-path").textContent).toBe(
      `${sample.path}:7`,
    ),
  );
  return sample;
}

test("offline practice follows the selected chat space and saves only to the space explicitly chosen",async () => {
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
  fireEvent.change(screen.getByRole("combobox", { name: "知识空间" }), { target: { value: "p2" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "c.md" }));
  fireEvent.click(screen.getByRole("button", { name: "完成选择" }));
  fireEvent.click(screen.getByRole("button",{name:"离线练习 · 核对两条通知"}));
  const modal = within(await screen.findByRole("dialog", { name: "双通知练习" }));
  fireEvent.click(modal.getByRole("button", { name: /周五/ }));
  fireEvent.click(modal.getByRole("button", { name: "应用这处修订" }));
  const destination = modal.getByRole<HTMLSelectElement>("combobox",{name:"保存到空间"});
  expect(destination.value).toBe("p2");
  fireEvent.change(destination,{target:{value:"p1"}});
  overrides.set("library_create_document",()=>{throw Error("temporary error")});
  fireEvent.click(modal.getByRole("button", { name: "保存为新笔记并打开" }));
  await modal.findByRole("alert");
  expect(destination.value).toBe("p1");
  expect(calls("library_create_document")).toHaveLength(1);
  expect(calls("library_create_document")[0][1]).toMatchObject({projectId:"p1"});
  expect(calls("assistant_ask")).toHaveLength(0);
});

test("native quit and shortcuts respect an edited practice even when the dialog loses focus", async () => {
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"AI 助手"}));
  await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button", {name:"离线练习 · 核对两条通知"}));
  const modal = within(await screen.findByRole("dialog", {name:"双通知练习"}));
  fireEvent.click(modal.getByRole("button", {name:/周五/}));
  fireEvent.click(modal.getByRole("button", {name:"应用这处修订"}));
  const task = modal.getByRole<HTMLInputElement>("textbox");
  fireEvent.change(task, {target:{value:"联系摄影师"}});
  expect(fireEvent.keyDown(document.body, {key:"o",metaKey:true})).toBe(true);
  expect(fireEvent.keyDown(document.body, {key:"s",metaKey:true})).toBe(true);
  api.confirm.mockResolvedValueOnce(false);
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(api.confirm.mock.calls.at(-1)?.[0]).toContain("未保存的修改");
  expect(calls("cancel_app_quit")).toHaveLength(1);
  expect(calls("quit_app")).toHaveLength(0);
  expect(modal.getByRole<HTMLInputElement>("textbox").value).toBe("联系摄影师");
  api.confirm.mockResolvedValueOnce(true);
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(calls("quit_app")).toHaveLength(1);
});

test("an empty library can check two notices and save one real tracked task without a model", async () => {
  const created = libraryDoc("周末拍摄集合安排.md");
  overrides.set("library_list", () => ({ ...view, projects:[view.projects[0]], documents: disk.has(created.path) ? [created] : [] }));
  overrides.set("library_create_document", ({ content }) => {
    disk.set(created.path, file(created.path, content));
    return created;
  });
  render(<App />);
  await screen.findByRole("button", {name:"离线练习 · 核对两条通知"});
  await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button", { name: "离线练习 · 核对两条通知" }));
  const modal = within(await screen.findByRole("dialog", { name: "双通知练习" }));
  fireEvent.click(modal.getByRole("button", { name: /周二/ }));
  expect(modal.queryByRole("button", { name: "应用这处修订" })).toBeNull();
  fireEvent.click(modal.getByRole("button", { name: /周五/ }));
  fireEvent.click(modal.getByRole("button", { name: "应用这处修订" }));
  fireEvent.click(modal.getByRole("button", { name: "撤销修订" }));
  expect(modal.queryByRole("textbox")).toBeNull();
  fireEvent.click(modal.getByRole("button", { name: "应用这处修订" }));
  fireEvent.change(modal.getByRole("textbox"), {target: {value: "提醒志愿者到东门集合"}});
  expect(calls("library_create_document")).toHaveLength(0);
  fireEvent.click(modal.getByRole("button", { name: "保存为新笔记并打开" }));
  const text = (await screen.findByLabelText<HTMLTextAreaElement>("测试正文")).value;
  expect(text.split("##")[0]).toContain("周六 15:30 在东门集合。 18:00 一起吃晚饭，周一前交稿。");
  expect(text).toContain("周二 · 拍摄通知（虚构）");
  const tasks = scanTrackedTasks(text);
  expect(tasks).toMatchObject([{title:"提醒志愿者到东门集合", done:false}]);
  expect(tasks[0].due).toBeUndefined();
  expect(tasks[0].slot).toBeUndefined();
  expect(calls("library_create_document")).toHaveLength(1);
  expect(calls("assistant_ask")).toHaveLength(0);
  expect(calls("test_provider")).toHaveLength(0);
});

test("the isolated example can disclose missing evidence and preserve a versioned original without any model call", async () => {
  const sample = await openSampleAndSearch();
  fireEvent.click(screen.getByRole("button", { name: "体验模拟问答" }));
  fireEvent.click(screen.getByRole("button", { name: "满意度怎么样？" }));
  expect(screen.getByText(/模拟回答 · 这份资料没有提供满意度结果/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "查看原文 · 第 11 行" }));
  expect(within(screen.getByRole("region", { name: "离线问答练习" }))
    .getByText(/当前资料没有提供实际到场人数/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "打开原文" }));
  await waitFor(() => expect(screen.getByTestId("opened-path").textContent).toBe(
    `${sample.path}:11`,
  ));
  overrides.set("library_create_document", () => libraryDoc("体验回答.md", sample.projectId));
  fireEvent.click(screen.getByRole("button", { name: "保存示例回答" }));
  const modal = await screen.findByRole("dialog", { name: "保存回答为文档" });
  fireEvent.click(within(modal).getByRole("button", { name: "保存新文档" }));
  await waitFor(() => expect(calls("library_create_document").at(-1)?.[1]).toMatchObject({
    projectId: sample.projectId,
    content: expect.stringContaining(`inkstone-source:v1/${sample.id}/${"a".repeat(64)}/11-11`),
  }));
  expect(calls("assistant_ask")).toHaveLength(0);
  expect(calls("test_provider")).toHaveLength(0);
});

test("first question setup preserves both the unsent question and current document", async () => {
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "问这篇文档" }));
  const composer = await readyComposer("向当前文档提问");
  fireEvent.change(composer, { target: { value: "这篇资料讲了什么？" } });
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  const modal = await screen.findByRole("dialog", { name: "模型设置" });
  expect(within(modal).getByRole("heading", { name: "连接问答模型" })).toBeTruthy();
  expect(within(modal).queryByRole("tab", { name: /向量化模型/ })).toBeNull();
  expect(calls("assistant_ask")).toHaveLength(0);
  overrides.set("save_settings", () => ({
    ...settings,
    chat: { ...settings.chat, enabled: true, model: "fixture" },
  }));
  fireEvent.click(within(modal).getByRole("button", { name: "保存设置" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "模型设置" })).toBeNull());
  expect(composer.value).toBe("这篇资料讲了什么？");
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(1));
  expect(calls("assistant_create").at(-1)?.[1]).toMatchObject({ scope: "a.md" });
});

test("modified sample recovery writes only a new practice copy and keeps the edited original", async () => {
  const content = bundledSample + "\n自己的新增内容。\n";
  const original = await openSampleAndSearch(content);
  fireEvent.click(screen.getByRole("button", { name: "体验模拟问答" }));
  fireEvent.click(screen.getByRole("button", { name: "计划举办几场阅读活动？" }));
  expect(screen.getByText("返回我的空间")).toBeTruthy();
  overrides.set("library_create_document", args => {
    disk.set(args.title,file(args.title,args.content));
    return libraryDoc(args.title,original.projectId);
  });
  fireEvent.click(screen.getByText("重建一份练习副本"));
  await waitFor(()=>expect(calls("library_create_document")).toHaveLength(1));
  expect(calls("library_create_document")[0][1]).toMatchObject({projectId:original.projectId,content:bundledSample});
  expect(disk.get(original.path)?.content).toBe(content);
  expect(calls("assistant_ask")).toHaveLength(0);
});

test("a modified sample cannot reuse fixed answers and the import action returns to personal space first", async () => {
  await openSampleAndSearch(bundledSample + "\n后来安排调整为 2 场。\n");
  const demo = within(screen.getByRole("region", { name: "离线问答练习" }));
  fireEvent.click(demo.getByRole("button", { name: "体验模拟问答" }));
  fireEvent.click(demo.getByRole("button", { name: "计划举办几场阅读活动？" }));
  expect(demo.getByText(/样例正文已改动/)).toBeTruthy();
  expect(demo.queryByRole("button", { name: "保存示例回答" })).toBeNull();
  fireEvent.click(demo.getByRole("button", { name: "导入我的资料" }));
  const importer = await screen.findByRole("dialog", { name: "导入本地文档" });
  expect(calls("open_library").at(-1)?.[1]).toEqual({ projectId: "p1" });
  expect((within(importer).getByLabelText("导入目标空间") as HTMLSelectElement).value)
    .toBe("p1");
  expect(calls("assistant_ask")).toHaveLength(0);
});

test("asking about the example starts a new document-scoped draft without sharing the previous conversation", async () => {
  enableTestChat();
  overrides.set("ask_question", () => syntheticAnswer);
  mockConversation = {
    id: "old-space-chat",
    title: "之前的问题",
    scope: null,
    scopeLabel: "整个空间",
    archived: false,
    draft: "应该保留的旧草稿",
    revision: 1,
    turns: [],
  };
  const sample = await openSampleAndSearch();
  fireEvent.click(screen.getByText("对样例提问", { selector: "button" }));
  const composer = await readyComposer("向当前文档提问");
  expect(composer.value).toBe("");
  expect(mockConversation.draft).toBe("应该保留的旧草稿");
  expect(calls("assistant_create")).toHaveLength(0);
  expect(calls("assistant_ask")).toHaveLength(0);
  const panel = within(composer.closest("aside")!);
  expect(panel.getByRole<HTMLInputElement>("checkbox", { name: "按需搜索网页" }).checked).toBe(false);
  fireEvent.click(panel.getByText("社区读书会计划开展几场阅读活动？", { selector: "button" }));
  fireEvent.click(panel.getByRole("button", { name: "发送问题" }));
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(1));
  expect(calls("assistant_create")[0][1]).toMatchObject({ scope: sample.path });
  expect(calls("assistant_ask")[0][1]).toMatchObject({
    semantic: false,
    retrievalMode: "keyword",
    webAccess: "local-only",
  });
});

test("the offline example action leaves the workspace available for retry after a local preparation error", async () => {
  api.realLibrary = true;
  overrides.set("library_prepare_local_example", () =>
    Promise.reject("离线样例在回收站中，请先恢复该文档。"),
  );
  render(<App />);
  fireEvent.click(await screen.findByText("从资料到第一条回答"));
  const start = await screen.findByRole("button", { name: "用示例体验" });
  fireEvent.click(start);
  await screen.findByText(/离线样例在回收站中/);
  expect((start as HTMLButtonElement).disabled).toBe(false);
  expect(calls("search")).toHaveLength(0);
});

test("startup remains loading until the space and its document list have both loaded", async () => {
  const opening = deferred<Workspace>();
  const listing = deferred<LibraryView>();
  overrides.set("open_library", () => opening.promise);
  overrides.set("library_list", () => listing.promise);
  render(<App />);
  await screen.findByText("正在打开文档空间…");
  expect(screen.queryByText("让想法落笔，")).toBeNull();
  expect(screen.queryByText("创建空间，汇集不同位置的文档。")).toBeNull();
  await act(async () => opening.resolve(workspace("p1")));
  expect(screen.getByText("正在打开文档空间…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "打开 a.md" })).toBeNull();
  await act(async () => listing.resolve(view));
  await screen.findByRole("button", { name: "打开 a.md" });
  expect(screen.queryByText("正在打开文档空间…")).toBeNull();
});

test("startup failure is not an empty library and retry can recover without creating documents", async () => {
  overrides.set("open_library", () => Promise.reject("目录暂时不可读取"));
  render(<App />);
  await screen.findByRole("button", { name: "重新打开资料" });
  expect(screen.getByText("资料暂时无法打开")).toBeTruthy();
  expect(screen.queryByText("创建空间，汇集不同位置的文档。")).toBeNull();
  overrides.delete("open_library");
  fireEvent.click(screen.getByRole("button", { name: "重新打开资料" }));
  await screen.findByRole("button", { name: "打开 a.md" });
  expect(screen.queryByText("资料暂时无法打开")).toBeNull();
  expect(calls("library_create_document")).toHaveLength(0);
});

test("pane visibility is restored and deliberate toggles persist for the next launch", async () => {
  localStorage.setItem("inkstone:sidebar-closed", "true");
  localStorage.setItem("inkstone:panel-open", "true");
  render(<App />);
  const sidebar = screen.getByRole("button", { name: "展开文档列表" });
  expect(
    screen.queryByRole("complementary", { name: "文档空间导航" }),
  ).toBeNull();
  fireEvent.click(sidebar);
  await screen.findByRole("button", { name: "打开 a.md" });
  fireEvent.click(screen.getByRole("button", { name: "切换知识侧栏" }));
  expect(localStorage.getItem("inkstone:sidebar-closed")).toBe("false");
  expect(localStorage.getItem("inkstone:panel-open")).toBe("false");
});

test("navigating to the library or a document reveals the destination behind a compact search panel", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  await boot();
  await openDetailedSearch();
  await screen.findByRole("textbox", { name: "搜索资料" });
  fireEvent.click(screen.getByRole("button", { name: "我的文档" }));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "搜索资料" })).toBeNull());
  expect(within(screen.getByRole("main")).getByText("文档空间首页")).toBeTruthy();
  await openDetailedSearch();
  await screen.findByRole("textbox", { name: "搜索资料" });
  await openDocument("a.md");
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "搜索资料" })).toBeNull());
  expect(screen.getByTestId("opened-path").textContent).toContain("a.md");
});

test("restoring the previous document finishes before exposing the workspace", async () => {
  localStorage.setItem(
    "inkstone:session:/library/p1",
    JSON.stringify({ path: "a.md", mode: "source" }),
  );
  const reading = deferred<FileData>();
  overrides.set("read_file", () => reading.promise);
  render(<App />);
  await waitFor(() => expect(calls("read_file")).toHaveLength(1));
  expect(screen.getByText("正在打开文档空间…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "打开 a.md" })).toBeNull();
  await act(async () => reading.resolve(file("a.md")));
  await screen.findByLabelText("测试正文");
  expect(screen.queryByText("正在打开文档空间…")).toBeNull();
});

test("a late index snapshot from the previous space cannot populate the current index panel", async () => {
  const old = deferred<unknown>();
  let current = "p1";
  overrides.set("workspace_index_status", () =>
    current === "p1"
      ? old.promise
      : {
          checkedAt: 1,
          embeddingProfile: "",
          documents: [
            {
              path: "c.md",
              title: "当前空间索引",
              included: true,
              keywordState: "ready",
              vectorState: "disabled",
            },
          ],
        },
  );
  overrides.set("open_library", (args) => {
    current = args.projectId ?? "p1";
    return workspace(current);
  });
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await screen.findByRole("button", { name: "打开 c.md" });
  fireEvent.click(screen.getByRole("button", { name: "资料与搜索" }));
  await screen.findByText("当前空间索引");
  await act(async () =>
    old.resolve({
      checkedAt: 1,
      embeddingProfile: "old",
      documents: [
        {
          path: "a.md",
          title: "旧空间索引",
          included: true,
          keywordState: "ready",
          vectorState: "ready",
        },
      ],
    }),
  );
  expect(screen.queryByText("旧空间索引")).toBeNull();
  expect(screen.getByText("当前空间索引")).toBeTruthy();
});
test("a Finder drop starts at the space root after cancelling a folder import", async () => {
  api.realLibrary = true;
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  overrides.set("library_layout", () => ({ folders: ["A"], locations: {}, archived: false, pinned: false }));
  overrides.set("library_preview_import", () => ({ documents: 1, images: 0, attachments: 0, skipped: 0, warnings: [] }));
  overrides.set("library_import", () => ({ jobId: "root-drop", projectId: "p1", cancelled: false, items: [], warnings: [] }));
  render(<App />);
  const sidebar = within(await screen.findByLabelText("文档库侧栏"));
  const folder = await sidebar.findByText("A", { selector: "button" });
  fireEvent.click(folder);
  await screen.findByRole("heading", {name:"A"});
  fireEvent.click(sidebar.getByRole("button", { name: "新建" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "导入文档" }));
  let importer = within(await screen.findByRole("dialog", { name: "导入本地文档" }));
  expect(importer.getByText(/p1 \/ A/)).toBeTruthy();
  fireEvent.click(importer.getByRole("button", { name: "取消" }));
  const rootButton = sidebar.getByRole("button", { name: "p1" });
  expect(rootButton.getAttribute("data-library-drop-folder")).toBe("");
  const hitTest = vi.fn(() => rootButton);
  Object.defineProperty(document,"elementFromPoint",{value:hitTest, configurable:true});
  await act(async () => api.drop?.({payload: {type:"drop",paths:[]}}));
  expect(screen.queryByRole("dialog",{name:"导入本地文档"})).toBeNull();
  await act(async () => api.drop?.({ payload: { type: "drop", position: {x:24,y:24}, paths: ["/fixture/new.md"] } }));
  importer = within(await screen.findByRole("dialog", { name: "导入本地文档" }));
  expect(importer.getByText(/p1 \/ 根目录/)).toBeTruthy();
  const submit = importer.getByRole("button", { name: "复制导入" });
  await waitFor(() => expect(submit.matches(":disabled")).toBe(false));
  fireEvent.click(submit);
  await waitFor(() => expect(calls("library_import").at(-1)?.[1]).toMatchObject({
    projectId: "p1", folder: "", paths: ["/fixture/new.md"],
  }));
  expect(hitTest).toHaveBeenCalled();
  Reflect.deleteProperty(document,"elementFromPoint");
});

test("import completion and opening the index manager refresh persisted summary counts", async () => {
  let imported = false;
  overrides.set("index_stats", () =>
    imported ? { ...stats, documents: 2, chunks: 5 } : stats,
  );
  overrides.set("workspace_index_status", () => ({
    checkedAt: 1,
    embeddingProfile: "",
    documents: [],
  }));
  overrides.set("library_preview_import", () => ({documents:1, images:0, attachments:0, skipped:0, warnings:[]}));
  overrides.set("library_import", () => {
    imported = true;
    return {
      jobId: "import-summary",
      projectId: "p1",
      cancelled: false,
      warnings: [],
      items: [
        {
          source: "/source/imported.md",
          status: "success",
          documentId: "a.md",
          message: "已复制",
        },
      ],
    };
  });
  await boot();
  await act(async () =>
    api.drop?.({ payload: { type: "drop", paths: ["/source/imported.md"] } }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "复制导入" }));
  const done = await screen.findByRole("button", { name: "完成" });
  await waitFor(() => expect((done as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(done);
  const beforeOpen = calls("index_stats").length;
  fireEvent.click(screen.getByRole("button", { name: "资料与搜索" }));
  const modal = await screen.findByRole("dialog", { name: "资料索引管理" });
  await waitFor(() =>
    expect(
      within(modal)
        .getByText("关键词已入库文档")
        .parentElement?.querySelector("strong")?.textContent,
    ).toBe("2"),
  );
  await waitFor(() =>
    expect(calls("index_stats").length).toBeGreaterThan(beforeOpen),
  );
  imported = false;
  fireEvent.click(within(modal).getByRole("button", { name: "重新核对" }));
  await waitFor(() =>
    expect(
      within(modal)
        .getByText("关键词已入库文档")
        .parentElement?.querySelector("strong")?.textContent,
    ).toBe("0"),
  );
});
test("a late summary response cannot replace stats from the newly selected space", async () => {
  let current = "p1";
  const old = deferred<unknown>();
  overrides.set("open_library", (args) => {
    current = args.projectId ?? "p1";
    return workspace(current);
  });
  overrides.set("index_stats", () =>
    current === "p1" ? old.promise : { ...stats, documents: 3, chunks: 9 },
  );
  overrides.set("workspace_index_status", () => ({
    checkedAt: 1,
    embeddingProfile: "",
    documents: [],
  }));
  await boot();
  await waitFor(() => expect(calls("index_stats").length).toBeGreaterThan(0));
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await screen.findByRole("button", { name: "打开 c.md" });
  fireEvent.click(screen.getByRole("button", { name: "资料与搜索" }));
  const modal = await screen.findByRole("dialog", { name: "资料索引管理" });
  const count = () =>
    within(modal)
      .getByText("关键词已入库文档")
      .parentElement?.querySelector("strong")?.textContent;
  await waitFor(() => expect(count()).toBe("3"));
  await act(async () => old.resolve({ ...stats, documents: 99, chunks: 999 }));
  expect(count()).toBe("3");
});
beforeEach(() => {
  api.events.clear();
  api.realLibrary = false;
  api.checkDecision = undefined;
  localStorage.clear();
  disk.clear();
  overrides.clear();
  mockConversation = null;
  api.confirm.mockResolvedValue(true);
  for (const d of view.documents) disk.set(d.path, file(d.path));
  api.invoke.mockImplementation(
    (command: string, args: Record<string, any> = {}) => {
      if (overrides.has(command))
        return Promise.resolve(overrides.get(command)!(args));
      switch (command) {
        case "assistant_list":
          return Promise.resolve(
            mockConversation
              ? [
                  {
                    ...mockConversation,
                    turnCount: mockConversation.turns.length,
                  },
                ]
              : [],
          );
        case "assistant_create":
          mockConversation = {
            id: "conversation-test",
            title: "新会话",
            scope: args.scope,
            scopeLabel: args.scope
              ? `当前文档 · ${args.scope}`
              : "当前空间 · p1",
            archived: false,
            draft: "",
            revision: 0,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            activeLeafId: null,
            turns: [],
          };
          return Promise.resolve({ ...mockConversation });
        case "assistant_get":
          return Promise.resolve(mockConversation);
        case "assistant_update":
          mockConversation = {
            ...mockConversation,
            ...args,
            revision: mockConversation.revision + 1,
          };
          return Promise.resolve(mockConversation);
        case "assistant_ask": {
          const c = mockConversation;
          // Reuse the original provider fixture while asserting the new durable command boundary.
          return api
            .invoke("ask_question", {
              question: args.question,
              scope: c.scope,
              requestId: args.requestId,
              semantic: args.semantic,
              retrievalMode: args.retrievalMode,
            })
            .then((response: any) => {
              const candidate = {
                id: "candidate-" + args.requestId,
                modelReference: args.memoryOptions?.retryModel ?? args.memoryOptions?.model,
                requestId: args.requestId,
                status: "complete",
                createdAt: new Date().toISOString(),
                error: null,
                response,
              };
              const turn = {
                id: "turn-" + args.requestId,
                parentTurnId: args.parentTurnId,
                question: args.question,
                createdAt: new Date().toISOString(),
                selectedCandidateId: candidate.id,
                candidates: [candidate],
                sources: args.sources,
                webAccess: args.webAccess,
              };
              mockConversation = {
                ...c,
                title: args.question,
                draft: (args.regenerateTurnId || args.memoryOptions?.editedFrom) ? c.draft : "",
                draftContext: (args.regenerateTurnId || args.memoryOptions?.editedFrom) ? c.draftContext : args.sources?.topic
                  ? { sources: args.sources, webAccess: "local-only" } : {},
                revision: c.revision + 2,
                activeLeafId: turn.id,
                turns: [...c.turns, turn],
              };
              return mockConversation;
            });
        }
        case "bootstrap":
          return Promise.resolve({ settings, lastWorkspace: null });
        case "open_library":
          return Promise.resolve(workspace(args.projectId ?? "p1"));
        case "library_list":
          return Promise.resolve(view);
        case "list_files":
          return Promise.resolve([]);
        case "index_stats":
          return Promise.resolve(stats);
        case "read_file":
          return Promise.resolve(disk.get(args.path) ?? file(args.path));
        case "save_file":
          disk.set(args.path, {
            ...file(args.path, args.content),
            hash: "saved-" + args.path,
          });
          return Promise.resolve({
            hash: "saved-" + args.path,
            indexStale: true,
            warning: null,
          });
        case "calendar_list":
          return Promise.resolve({
            sources: Object.fromEntries(view.documents.map(d=>[d.id,d.projectId])),
            documents: view.documents
              .filter(
                (d) => (args.projectId === "*" || d.projectId === args.projectId) && d.path !== "b.md",
              )
              .map((d) => ({
                documentId: d.id,
                title: d.title,
                ...disk.get(d.path)!,
              })),
            warnings: [],
          });
        case "file_hash":
          return Promise.resolve(disk.get(args.path)?.hash);
        case "search":
          return Promise.resolve({
            results: [],
            evidenceCount: 0,
            candidateCount: 0,
            warning: null,
            semantic: false,
            retrievalMode: "bm25",
            rerankStatus: "disabled",
          });
        default:
          return Promise.resolve();
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  api.realLibrary = false;
  api.invoke.mockReset();
  api.confirm.mockReset();
  api.drop = undefined;
});

test("a committed space creation switches the real App while the LibraryBrowser mutation guard is still active", async () => {
  api.realLibrary = true;
  const creation = deferred<{ id: string; title: string }>();
  const newDocument = libraryDoc("新空间笔记.md", "p3");
  const createdView: LibraryView = {
    ...view,
    projects: [...view.projects, { id: "p3", title: "新空间" }],
    documents: [...view.documents, newDocument],
  };
  let created = false;
  disk.set(newDocument.path, file(newDocument.path, "新空间里的正文"));
  overrides.set("library_create_project", () => creation.promise);
  overrides.set("library_list", () => (created ? createdView : view));
  render(<App />);

  const sidebar = await screen.findByLabelText("文档库侧栏");
  await waitFor(() =>
    expect(
      (
        within(sidebar).getByRole("button", {
          name: "当前空间",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  fireEvent.click(within(sidebar).getByRole("button", { name: "当前空间" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "新建空间" }));
  const nameDialog = screen.getByRole("dialog", { name: "新建空间" });
  fireEvent.change(within(nameDialog).getByLabelText("空间名称"), {
    target: { value: "新空间" },
  });
  fireEvent.click(within(nameDialog).getByRole("button", { name: /^创建$/ }));
  await waitFor(() => expect(calls("library_create_project")).toHaveLength(1));
  expect(
    (
      within(sidebar).getByLabelText("当前空间") as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    calls("open_library").some(([, args]) => args.projectId === "p3"),
  ).toBe(false);

  await act(async () => {
    created = true;
    creation.resolve({ id: "p3", title: "新空间" });
  });
  await waitFor(() =>
    expect(
      calls("open_library").some(([, args]) => args.projectId === "p3"),
    ).toBe(true),
  );
  await waitFor(() =>
    expect(
      (
        within(sidebar).getByRole("button", {
          name: "当前空间",
        }) as HTMLButtonElement
      ).title,
    ).toBe("新空间"),
  );
  const openNew = await within(sidebar).findByRole("button", {
    name: /^新空间笔记\.md$/,
  });
  await waitFor(() =>
    expect((openNew as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(openNew);
  await waitFor(() =>
    expect(
      (screen.getByLabelText("测试正文") as HTMLTextAreaElement).value,
    ).toBe("新空间里的正文"),
  );
  expect(calls("library_create_project")).toHaveLength(1);
  expect(calls("read_file").at(-1)?.[1]).toEqual({ path: "新空间笔记.md" });
});

test("a slow document open cannot replace the document selected more recently", async () => {
  const a = deferred<FileData>(),
    b = deferred<FileData>();
  overrides.set("read_file", ({ path }) =>
    path === "a.md" ? a.promise : b.promise,
  );
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "打开 a.md" }));
  await waitFor(() => expect(calls("read_file")).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "打开 b.md" }));
  await waitFor(() => expect(calls("read_file")).toHaveLength(2));
  await act(async () => {
    b.resolve(disk.get("b.md")!);
  });
  await act(async () => {
    a.resolve(disk.get("a.md")!);
  });
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe(
    "正文 b.md",
  );
});

test("edits made while the next document is loading are saved before leaving", async () => {
  await boot();
  await openDocument("a.md");
  const b = deferred<FileData>();
  overrides.set("read_file", () => b.promise);
  fireEvent.click(screen.getByRole("button", { name: "打开 b.md" }));
  await waitFor(() => expect(calls("read_file")).toHaveLength(2));
  fireEvent.change(screen.getByLabelText("测试正文"), {
    target: { value: "加载期间的新内容" },
  });
  await act(async () => {
    b.resolve(disk.get("b.md")!);
  });
  expect(calls("save_file").at(-1)?.[1]).toEqual(
    expect.objectContaining({ path: "a.md", content: "加载期间的新内容" }),
  );
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe(
    "正文 b.md",
  );
});
test("reopening the current document retains edits saved during a slow read", async () => {
  await boot();
  await openDocument("a.md");
  const stale = { ...disk.get("a.md")! },
    read = deferred<FileData>();
  overrides.set("read_file", () => read.promise);
  fireEvent.click(screen.getByRole("button", { name: "打开 a.md" }));
  await waitFor(() => expect(calls("read_file")).toHaveLength(2));
  fireEvent.change(screen.getByLabelText("测试正文"), {
    target: { value: "读取期间写入的新段落" },
  });
  await act(async () => {
    read.resolve(stale);
  });
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe(
    "读取期间写入的新段落",
  );
  expect(disk.get("a.md")?.content).toBe("读取期间写入的新段落");
});

test("calendar notices stay out of tasks, respect dismissal across views and link to the source", async () => {
  const source = file("a.md", "# Original\n~~~calendar\n{bad\n~~~");
  disk.set(source.path, source);
  const warning = { documentId: source.path, sourceHash: source.hash, line: 2, key: "opaque-1", detail: "日历 JSON 无效" };
  overrides.set("calendar_list", () => ({
    documents: [{ ...source, documentId: source.path, title: source.path }],
    sources: { "a.md": "p1" },
    warnings: [warning],
  }));
  await boot();
  const rail = within(document.querySelector<HTMLElement>(".workspace-rail")!);
  fireEvent.click(rail.getByRole("button", { name: "任务" }));
  const summary = await screen.findByLabelText("筛选来源 · 来源提示 1");
  expect(document.querySelector(".calendar-warnings")).toBeNull();
  expect(screen.queryByText(warning.detail)).toBeNull();
  fireEvent.click(summary);
  fireEvent.click(screen.getByRole("button", { name: "来源提示" }));
  const panel = within(screen.getByRole("dialog", { name: "来源提示" }));
  expect(panel.getByText("p1 / a.md · 第 2 行")).toBeTruthy();
  expect(panel.getByText(warning.detail).closest("details")?.open).toBe(false);
  fireEvent.click(panel.getByRole("button", { name: "不再提醒" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(document.activeElement).toBe(summary);
  expect(summary.querySelector("small")).toBeNull();
  fireEvent.click(rail.getByRole("button", { name: "日历" }));
  await screen.findByTestId("calendar-documents");
  const menu = document.querySelector(".plan-source-filter summary")!;
  expect(menu.querySelector("small")).toBeNull();
  fireEvent.click(menu);
  fireEvent.click(screen.getByRole("button", { name: "来源提示" }));
  fireEvent.click(screen.getByRole("button", { name: "恢复提醒" }));
  fireEvent.click(screen.getByRole("button", { name: "打开原文" }));
  await waitFor(() => expect(screen.getByTestId("opened-path").textContent).toBe("a.md:2"));
  expect(calls("calendar_save")).toHaveLength(0);
  expect(calls("save_file")).toHaveLength(0);
  expect(disk.get(source.path)).toEqual(source);
});

test("tasks and calendar have independent entries and leave document navigation to Documents", async () => {
  const personalTasks = new Map();
  overrides.set("calendar_list", () => ({documents:[], warnings:[],personalTasks:[...personalTasks.values()]}));
  overrides.set("personal_task_save", ({id, content, expectedHash}) => {
    expect(personalTasks.get(id)?.hash ?? "").toBe(expectedHash);
    if(content) personalTasks.set(id,{id,content,hash:"new"});
    else personalTasks.delete(id);
    return content ? "new" : "";
  });
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"任务"}));
  await screen.findByRole("heading", {name:"今天"});
  const taskSidebar = screen.getByRole("complementary", { name: "任务导航" });
  expect(within(taskSidebar).getByRole("navigation", { name: "任务视图" })).toBeTruthy();
  expect(screen.queryByRole("complementary", { name: "文档空间导航" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", {name:"任务标题"}),{target:{value:"Write a prototype"}});
  fireEvent.click(screen.getByRole("button", {name:"添加任务"}));
  await screen.findByRole("checkbox",{name:"Write a prototype"});
  expect(calls("task_note_append")).toHaveLength(0);
  expect(calls("personal_task_save")[0][1]).toMatchObject({expectedHash:"", content:expect.stringContaining("Write a prototype")});
  fireEvent.click(screen.getByRole("button",{name:"撤销上次修改"}));
  await waitFor(()=>expect(screen.queryByRole("checkbox",{name:"Write a prototype"})).toBeNull());
  expect(personalTasks.size).toBe(0);
  fireEvent.click(within(screen.getByRole("group",{name:"任务布局"})).getByRole("button", {name:"日历"}));
  await screen.findByTestId("calendar-documents");
  expect(document.querySelector(".sidebar-compact")).toBeNull();
  expect(screen.queryByRole("navigation",{name:"任务视图"})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"我的文档"}));
  await waitFor(()=>expect(document.querySelector(".sidebar-compact")).not.toBeNull());
});

test.each([true, false])("adding to a deferred note checks its hash and keeps existing text (stale %s)", async (stale)=>{
  overrides.set("calendar_list",()=>({documents:[{documentId:"note",path:"a.md",title:"a.md",content:"",hash:"base"}],deferredIds:["note"],warnings:[]}));
  overrides.set("calendar_save",()=>({hash:"saved",indexStale:true}));
  await boot();
  overrides.set("read_file",()=>({...disk.get("a.md"),path:"a.md",hash:stale?"changed":"base",content:"# Keep this title"}));
  fireEvent.click(screen.getByRole("button",{name:"任务"}));
  fireEvent.change(await screen.findByRole("textbox",{name:"任务标题"}),{target:{value:"Prepare breakfast"}});
  await screen.findByRole("option",{name:"a.md"});
  fireEvent.change(screen.getByLabelText("新增任务保存到"),{target:{value:"note"}});
  fireEvent.click(screen.getByRole("button",{name:"添加任务"}));
  if(stale) {
    await screen.findByText(/原文已更改或有未保存的编辑/);
    expect(calls("calendar_save")).toHaveLength(0);
  } else {
    await waitFor(()=>expect(calls("calendar_save")).toHaveLength(1));
    expect(calls("calendar_save")[0][1]).toMatchObject({expectedHash:"base",content:expect.stringMatching(/^# Keep this title[\s\S]*Prepare breakfast/)});
  }
  expect(calls("personal_task_save")).toHaveLength(0);
});

test("the rail keeps its visible controls while document and task panes fold independently", async () => {
  overrides.set("calendar_list", () => ({ documents: [], warnings: [] }));
  await boot();
  await openDocument("a.md");
  const rail = within(document.querySelector<HTMLElement>(".workspace-rail")!);
  const titlebar = within(screen.getByRole("banner"));
  const buttons = () => rail.getAllByRole("button").map(button => button.getAttribute("aria-label"));
  const order = buttons();
  expect(order.slice(0, 6)).toEqual(["我的文档", "AI 助手", "书架", "搜索资料", "任务", "日历"]);
  expect(order.at(-1)).toBe("模型与设置");
  fireEvent.click(titlebar.getByRole("button", { name: "收起文档列表" }));
  expect(titlebar.getByRole("button", { name: "展开文档列表" }).getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(rail.getByRole("button", { name: "任务" }));
  const taskNav = await screen.findByRole("complementary", { name: "任务导航" });
  expect(within(taskNav).queryByRole("combobox", { name: "任务空间" })).toBeNull();
  expect(await within(taskNav).findByRole("navigation", { name: "任务视图" })).toBeTruthy();
  expect(buttons()).toEqual(order);
  fireEvent.click(titlebar.getByRole("button", { name: "收起任务视图" }));
  expect(screen.queryByRole("navigation", { name: "任务视图" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "任务标题" })).toBeTruthy();

  fireEvent.click(rail.getByRole("button", { name: "日历" }));
  await screen.findByTestId("calendar-documents");
  expect(buttons()).toEqual(order);
  expect(screen.queryByRole("complementary", { name: /任务导航|文档空间导航/ })).toBeNull();
  expect(titlebar.queryByRole("button", { name: /任务视图|文档列表/ })).toBeNull();
  expect(within(screen.getByRole("main")).queryByRole("combobox", { name: "日历空间" })).toBeNull();

  fireEvent.click(rail.getByRole("button", { name: "我的文档" }));
  fireEvent.click(await titlebar.findByRole("button", { name: "展开文档列表" }));
  expect(screen.getByRole("complementary", { name: "文档空间导航" })).toBeTruthy();
  fireEvent.click(rail.getByRole("button", { name: "任务" }));
  fireEvent.click(await titlebar.findByRole("button", { name: "展开任务视图" }));
  expect(screen.getByRole("navigation", { name: "任务视图" })).toBeTruthy();
  expect(buttons()).toEqual(order);
});

test("a calendar response from a previous project does not reopen its calendar", async () => {
  const old = deferred<{ documents: CalendarDocument[]; warnings: string[] }>();
  let requests = 0;
  overrides.set("calendar_list", () =>
    ++requests === 1
      ? old.promise
      : {
          documents: [
            {
              documentId: "c",
              path: "c.md",
              title: "c",
              content: "C",
              hash: "c",
            },
          ],
          warnings: [],
        },
  );
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  await waitFor(() => expect(calls("calendar_list")).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "我的文档" }));
  await screen.findByRole("button", { name: "项目 p2" });
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await screen.findByRole("button", { name: "打开 c.md" });
  await act(async () => {
    old.resolve({
      documents: [
        {
          documentId: "old",
          path: "old.md",
          title: "old",
          content: "old",
          hash: "old",
        },
      ],
      warnings: ["旧提示"],
    });
  });
  expect(screen.queryByTestId("calendar-documents")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  await waitFor(() =>
    expect(screen.getByTestId("calendar-documents").textContent).toBe("c.md"),
  );
  expect(screen.queryByText("旧提示")).toBeNull();
  expect(
    screen.getByRole("button", { name: "测试撤销事项" }).matches(":disabled"),
  ).toBe(true);
});

test("a calendar write blocks source navigation and a second write until it completes", async () => {
  const save = deferred<{ hash: string; indexStale: boolean; warning: null }>();
  overrides.set("calendar_save", () => save.promise);
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  await waitFor(() =>
    expect(screen.getByTestId("calendar-documents").textContent).toBe("a.md,c.md"),
  );
  const edit = screen.getByRole("button", { name: "测试修改事项" });
  act(() => {
    fireEvent.click(edit);
    fireEvent.click(edit);
  });
  expect(calls("calendar_save")).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "我的文档" }).matches(":disabled"),
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "测试打开原文" }));
  expect(calls("read_file")).toHaveLength(1);
  const patch = calls("calendar_save")[0][1];
  disk.set("a.md", {
    ...disk.get("a.md")!,
    content: patch.content,
    hash: "calendar-saved",
  });
  await act(async () => {
    save.resolve({ hash: "calendar-saved", indexStale: true, warning: null });
  });
  fireEvent.click(screen.getByRole("button", { name: "测试打开原文" }));
  await waitFor(() =>
    expect(
      (screen.getByLabelText("测试正文") as HTMLTextAreaElement).value,
    ).toContain("日程已修改"),
  );
  expect(screen.getByTestId("opened-path").textContent).toBe("a.md:7");
  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "测试撤销事项" }).matches(":disabled"),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "我的文档" }));
  await screen.findByRole("button", { name: "项目 p2" });
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await screen.findByRole("button", { name: "打开 c.md" });
  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  await waitFor(() =>
    expect(screen.getByTestId("calendar-documents").textContent).toBe("a.md,c.md"),
  );
  expect(
    screen.getByRole("button", { name: "测试撤销事项" }).matches(":disabled"),
  ).toBe(true);
});

test("double clicking a personal event saves once without creating a document or switching space", async () => {
  const saved = deferred<string>();
  overrides.set("calendar_list",()=>({documents:[{documentId:"personal-calendar",path:"",title:"",hash:"initial",content:"[]"}],warnings:[]}));
  overrides.set("personal_calendar_save", () => saved.promise);
  await boot();
  const opened = calls("open_library").length;
  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  const button = await screen.findByRole("button", { name: "测试修改事项" });
  await waitFor(() => expect(calls("calendar_list")).toHaveLength(1));
  act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  await waitFor(() => expect(calls("personal_calendar_save")).toHaveLength(1));
  expect(calls("personal_calendar_save")[0][1]).toMatchObject({expectedHash:"initial"});
  expect(screen.getByRole("button", { name: "我的文档" }).matches(":disabled")).toBe(true);
  await act(async () => { saved.resolve("saved"); });
  await waitFor(() => expect(screen.getByRole("button", { name: "我的文档" }).matches(":disabled")).toBe(false));
  expect(calls("library_create_document")).toHaveLength(0);
  expect(calls("open_library")).toHaveLength(opened);
});

test("a foreign event stays bound to the same document without switching workspaces", async () => {
  overrides.set("calendar_list",()=>({documents:[{documentId:"foreign",path:"a.md",title:"a.md",hash:"other",content:"redacted"}],warnings:[],sources:{foreign:"p2"}}));
  overrides.set("planning_save",()=>({hash:"saved",indexStale:true}));
  await boot();
  await openDocument("a.md");
  const opened=calls("open_library").length;
  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  await waitFor(()=>expect(screen.getByTestId("calendar-documents").textContent).toBe("a.md"));
  fireEvent.click(screen.getByRole("button",{name:"测试修改事项"}));
  await waitFor(()=>expect(calls("planning_save")).toHaveLength(1));
  expect(calls("planning_save")[0][1]).toMatchObject({projectId:"p2",documentId:"foreign",expectedHash:"other",previous:"redacted"});
  expect(calls("calendar_save")).toHaveLength(0);
  expect(calls("open_library")).toHaveLength(opened);
});

test("search never uses the last editor behind the space homepage or silently widens document scope", async () => {
  await boot();
  await openDocument("a.md");
  await openDetailedSearch();
  const scope = screen.getByLabelText("资料范围") as HTMLSelectElement;
  fireEvent.change(scope, { target: { value: "current" } });
  expect(scope.selectedOptions[0].textContent).toContain("a.md");
  fireEvent.click(screen.getByRole("button", { name: "我的文档" }));
  await screen.findByText("文档空间首页");
  await openDetailedSearch();
  const query = screen.getByRole("textbox", { name: "搜索资料" });
  fireEvent.change(query, { target: { value: "今天有哪些事项" } });
  expect(screen.getByRole("button", { name: "执行搜索" }).matches(":disabled")).toBe(true);
  fireEvent.submit(query.closest("form")!);
  expect(calls("search")).toHaveLength(0);
  expect(calls("calendar_list")).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("资料范围"), { target: { value: "workspace" } });
  fireEvent.change(query, { target: { value: "记录" } });
  fireEvent.submit(query.closest("form")!);
  await waitFor(() => expect(calls("search")[0]?.[1]).toMatchObject({ scope: null }));
});

test("changing search scope leaves the question draft bound to the selected document", async () => {
  await boot();
  await openDocument("a.md");
  await openDetailedSearch();
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  await readyComposer("向当前空间提问");
  fireEvent.change(screen.getByLabelText("资料范围"), { target: { value: "current" } });
  fireEvent.click(screen.getByRole("button", { name: /^检索$/ }));
  fireEvent.change(screen.getByLabelText("资料范围"), { target: { value: "workspace" } });
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  const scope = screen.getByLabelText("资料范围") as HTMLSelectElement;
  expect(scope.value).toBe("current");
  expect(scope.selectedOptions[0].textContent).toContain("a.md");
  fireEvent.click(screen.getByRole("button", { name: "我的文档" }));
  await screen.findByText("文档空间首页");
  await openDetailedSearch();
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  const composer = screen.getByLabelText("向当前文档提问") as HTMLTextAreaElement;
  expect(composer.disabled).toBe(true);
  fireEvent.submit(composer.closest("form")!);
  expect(calls("assistant_ask")).toHaveLength(0);
});

test("saving a conflicted managed note as a copy clears only the copied recovery draft", async () => {
  await boot();
  await openDocument("a.md");
  overrides.set("save_file", () => Promise.reject(Error("CONFLICT:原文已变化")));
  overrides.set("library_create_document", ({ content }) => {
    disk.set("copy.md", file("copy.md", content));
    return libraryDoc("copy.md");
  });
  fireEvent.change(screen.getByLabelText("测试正文"), { target: { value: "另存的编辑" } });
  fireEvent.click(screen.getByRole("button", { name: "保存文件" }));
  fireEvent.click(await screen.findByRole("button", { name: "另存为" }));
  const dialog = await screen.findByRole("dialog", { name: "文件名称" });
  fireEvent.submit(within(dialog).getByRole("textbox").closest("form")!);
  await waitFor(() => expect(calls("discard_draft").at(-1)?.[1]).toMatchObject({
    path: "a.md", workspaceRoot: expect.any(String),
    expected: { content: "另存的编辑", baseHash: "hash-a.md" },
  }));
  expect(calls("library_create_document").at(-1)?.[1]).toMatchObject({ content: "另存的编辑", copyFrom: "a.md" });
});

test("cancelled date navigation neither reports success nor starts a fallback RAG request", async () => {
  await boot();
  await openDocument("a.md");
  overrides.set("save_file", () =>
    Promise.reject(Error("CONFLICT:原文已变化")),
  );
  api.confirm.mockResolvedValue(false);
  fireEvent.change(screen.getByLabelText("测试正文"), {
    target: { value: "需保留的正文" },
  });
  await openDetailedSearch();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索资料" }), {
    target: { value: "今天有哪些事项" },
  });
  fireEvent.submit(
    screen.getByRole("textbox", { name: "搜索资料" }).closest("form")!,
  );
  await waitFor(() => expect(api.confirm).toHaveBeenCalled());
  expect(calls("calendar_list")).toHaveLength(0);
  expect(calls("search")).toHaveLength(0);
  expect(screen.queryByText(/已按/)).toBeNull();
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe(
    "需保留的正文",
  );
});

test("the real library opens one pasted document and preserves its body through the app mutation guard", async () => {
  api.realLibrary = true;
  const content = "# 资料\n内容";
  overrides.set("library_create_document", ({title}) => {
    disk.set(title, file(title, content));
    return libraryDoc(title);
  });
  render(<App />);
  const sidebar = await screen.findByLabelText("文档库侧栏");
  const create = within(sidebar).getByRole("button", {name:"新建"});
  await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(create);
  fireEvent.click(screen.getByRole("menuitem", {name:"粘贴为文档"}));
  const form = screen.getByLabelText("粘贴的文本").closest("form")!;
  fireEvent.change(screen.getByLabelText("粘贴的文本"), {target:{value:content}});
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "粘贴为文档" })).toBeNull());
  expect(calls("library_create_document")).toHaveLength(1);
  expect(calls("library_create_document")[0][1]).toEqual({
    title:"剪贴笔记.md", projectId:"p1", folder:"", content,
  });
  expect(screen.getByTestId("opened-path").textContent).toBe("剪贴笔记.md:");
});

test("file naming stays open while saving, ignores duplicate submits and ignores dropped files", async () => {
  const created = deferred<LibraryDocument>();
  overrides.set("library_create_document", () => created.promise);
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "测试新建文档" }));
  const dialog = screen.getByRole("dialog", { name: "文件名称" });
  const form = screen.getByRole("textbox", { name: "文件名" }).closest("form")!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  await waitFor(() => expect(calls("library_create_document")).toHaveLength(1));
  fireEvent.keyDown(dialog, { key: "Escape" });
  act(() => {
    api.drop?.({ payload: { type: "drop", paths: ["/source/late.md"] } });
  });
  expect(screen.getByRole("dialog", { name: "文件名称" })).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "导入本地文档" })).toBeNull();
  await act(async () => {
    created.resolve(libraryDoc("new.md"));
  });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "文件名称" })).toBeNull(),
  );
  expect(screen.getByTestId("opened-path").textContent).toBe("new.md:");
});

test("dated technical searches stay in RAG and remain cancellable without disabling navigation", async () => {
  const response = deferred<unknown>();
  overrides.set("search", () => response.promise);
  await boot();
  await openDetailedSearch();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索资料" }), {
    target: { value: "今天向量检索" },
  });
  fireEvent.submit(
    screen.getByRole("textbox", { name: "搜索资料" }).closest("form")!,
  );
  await screen.findByRole("button", { name: "停止检索" });
  expect(calls("calendar_list")).toHaveLength(0);
  expect(
    screen.getByRole("button", { name: "我的文档" }).matches(":disabled"),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "停止检索" }));
  await act(async () => {
    response.resolve({
      results: [
        {
          id: "stale",
          path: "old.md",
          title: "已取消结果",
          text: "旧内容",
          evidence: true,
          startLine: 1,
          endLine: 1,
        },
      ],
      retrievalMode: "bm25",
      rerankStatus: "disabled",
    });
  });
  expect(screen.queryByText("已取消结果")).toBeNull();
  expect(calls("cancel_search")).toHaveLength(1);
});

async function askSynthetic(response?: unknown) {
  overrides.set("bootstrap", () => ({
    settings: {
      ...settings,
      chat: { ...settings.chat, enabled: true, model: "test-model" },
    },
    lastWorkspace: null,
  }));
  if (response) overrides.set("ask_question", () => response);
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "切换知识侧栏" }));
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  fireEvent.change(screen.getByLabelText("资料范围"), {
    target: { value: "current" },
  });
  fireEvent.change(screen.getByLabelText("检索方式"), {
    target: { value: "keyword" },
  });
  fireEvent.change(await readyComposer("向当前文档提问"), {
    target: { value: "请分析季度资料" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await waitFor(() => expect(calls("ask_question")).toHaveLength(1));
}
const syntheticAnswer = {
  text: "## 季度分析\n\n**收入**增长。\n\n| 季度 | 收入 |\n| --- | --- |\n| Q1 | 120 |\n",
  sources: [],
  warning: null,
  finishReason: "stop",
  retrievalMode: "bm25",
  rerankStatus: "not-requested",
  model: "test-model",
  scope: "a.md",
  chartWarnings: [],
  rejectedCharts: [],
};

test.skipIf(appVersion === "0.7.2")(
  "standalone question needs no workspace and can open a web citation",
  async () => {
    overrides.set("bootstrap", () => ({
      settings: {
        ...settings,
        chat: { ...settings.chat, enabled: true, model: "test-model" },
      },
      lastWorkspace: null,
    }));
    overrides.set("open_library", () => Promise.reject(Error("空间不可用")));
    overrides.set("ask_question", () => ({
      ...syntheticAnswer,
      text: "## 通用回答\n\n来自示例网页 [1]。",
      externalSources: [
        {
          id: "source-web",
          kind: "web",
          label: "示例网页",
          url: "https://example.org/",
          citation: 1,
        },
      ],
      trace: { route: "web", steps: ["查阅网页"], unread: [] },
    }));
    render(<App />);
    await screen.findByRole("button", { name: "重新打开资料" });
    fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
    fireEvent.change(await readyComposer("向 AI 提问"), {
      target: { value: "请说明这个公开问题" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
    await screen.findByRole("heading", { name: "通用回答" });
    expect(calls("assistant_create")[0][1]).toMatchObject({
      general: true,
      scope: null,
    });
    expect(calls("assistant_ask")[0][1]).toMatchObject({
      general: true,
      sources: {},
    });
    fireEvent.click(screen.getByText("技术详情"));
    expect(screen.getByText("本轮查阅")).toBeTruthy();
    expect(
      screen.getByText("公开网页", { selector: ".assistant-evidence small" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByTitle("查看来源 1：示例网页"));
    const preview = await screen.findByRole("complementary", {
      name: "查看来源",
    });
    expect(within(preview).getByText("example.org")).toBeTruthy();
    fireEvent.click(within(preview).getByRole("button", { name: "打开网页" }));
    expect(calls("open_external")[0][1]).toEqual({
      url: "https://example.org/",
    });
  },
);

test("citation conflicts stay visible and survive saving an answer", async () => {
  await askSynthetic({
    ...syntheticAnswer,
    text: "## 有待核对的回答\n\n周末规则为 72 小时 [1]。",
    sources: [
      {
        id: 1,
        path: "a.md",
        title: "周末规则",
        text: "周末规则为 24 小时。",
        heading: "",
        startLine: 1,
        endLine: 1,
        hash: "hash-a.md",
        score: 1,
      },
    ],
    citationChecks: [
      { excerpt: "周末规则为 72 小时", citations: [1], status: "conflict" },
      { excerpt: "另外还有 3 次", citations: [], status: "unverified" },
    ],
  });
  await screen.findByRole("heading", { name: "有待核对的回答" });
  const checks = within(screen.getByRole("region", { name: "引用核对结果" }));
  expect(checks.getByText("与来源不一致")).toBeTruthy();
  expect(checks.getByText("待核对", { exact: true })).toBeTruthy();
  const citation = screen.getByTitle(/查看来源 1：.*有结论与来源不一致/);
  expect(citation.getAttribute("data-review")).toBe("conflict");
  expect(citation.getAttribute("aria-label")).toBe("查看来源 1，周末规则 · L1");
  expect(citation.getAttribute("aria-description")).toBe("第 1 行 · 有结论与来源不一致");
  fireEvent.click(citation);
  const source = await screen.findByRole("dialog", { name: "本轮来源预览" });
  fireEvent.click(within(source).getByRole("button", { name: "回到会话" }));
  fireEvent.click(screen.getByRole("button", { name: "保存为文档" }));
  const transfer = await screen.findByRole("dialog", {
    name: "保存回答为文档",
  });
  expect(transfer.textContent).toContain("部分结论需要核对");
});

function enableTestChat(baseUrl = settings.chat.baseUrl) {
  overrides.set("bootstrap", () => ({
    settings: { ...settings, chat: { ...settings.chat, enabled: true, baseUrl } },
    lastWorkspace: null,
  }));
}

const readingVersion = { document: libraryDoc("c.md", "p2"), hash: "read-v1", archived: false, lines: 20 };

async function requestReadingContinuation(version: () => unknown) {
  enableTestChat();
  overrides.set("library_answer_source", version);
  overrides.set("ask_question", () => ({
    ...syntheticAnswer, scope: null, retrievalMode: "selected",
    externalSources: [{
      id: "one", kind: "document", projectId: "p2", documentId: "c.md",
      label: "c.md", contentHash: readingVersion.hash, citation: 1,
    }],
    trace: {
      route: "direct-document", steps: [], unread: [],
      reading: { hash: readingVersion.hash, sentChars: 25, totalChars: 70, start: 0, next: 25, full: false },
    },
  }));
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  const composer = await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
  fireEvent.change(screen.getByRole("combobox", { name: "知识空间" }), { target: { value: "p2" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "c.md" }));
  fireEvent.click(screen.getByRole("button", { name: "完成选择" }));
  fireEvent.change(composer, { target: { value: "读完这份长文" } });
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  const button = await screen.findByRole("button", { name: "继续阅读" });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(composer.value).toBe("");
  expect(screen.queryByRole("button", { name: "p2 · 1 篇" })).toBeNull();
  expect(calls("library_answer_source")).toHaveLength(0);
  fireEvent.click(button);
  expect(calls("library_answer_source")[0][1]).toEqual({ documentId: "c.md" });
  return composer;
}

test("continue reading restores a verified local source only on click, then waits for explicit send", async () => {
  const composer = await requestReadingContinuation(() => readingVersion);
  await screen.findByRole("button", { name: "p2 · 1 篇" });
  expect(composer.value).toEqual("继续阅读");
  expect(document.activeElement).toBe(composer);
  const parentTurnId = mockConversation.activeLeafId;
  expect(calls("assistant_ask")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(2));
  expect(calls("assistant_ask")[1][1]).toMatchObject({
    question: "继续阅读", webAccess: "local-only", parentTurnId,
    sources: { projectId: "p2", documentIds: ["c.md"] },
  });
});

test.each([{ hash: "read-v2" }, { archived: true }, { document: libraryDoc("c.md", "p1") }])(
  "continue reading leaves the draft empty if the saved version is no longer available (%j)", async changed => {
    const composer = await requestReadingContinuation(() => ({ ...readingVersion, ...changed }));
    await screen.findByText("原文已变化或暂时无法核对，请重新选择文档。");
    expect(composer.value).toBe("");
    expect(screen.queryByRole("button", { name: "p2 · 1 篇" })).toBeNull();
    expect(calls("assistant_ask")).toHaveLength(1);
  }
);

test("continue reading stops as soon as a different leaf is requested, before the branch write finishes", async () => {
  const version = deferred<typeof readingVersion>();
  const branch = deferred<void>();
  overrides.set("assistant_create", () => {
    mockConversation = {
      id: "chat", title: "会话", scope: null, scopeLabel: "通用问答", archived: false,
      draft: "", revision: 1, createdAt: "", updatedAt: "", activeLeafId: null,
      turns: [{ id: "other", parentTurnId: null, question: "另一条分支", createdAt: "", candidates: [], selectedCandidateId: null }],
    };
    return mockConversation;
  });
  const composer = await requestReadingContinuation(() => version.promise);
  overrides.set("assistant_update", async args => {
    await branch.promise;
    return { ...mockConversation, ...args, revision: mockConversation.revision + 1 };
  });
  fireEvent.click(screen.getByText("其他问题分支"));
  fireEvent.click(screen.getByRole("button", { name: /^另一条分支\s*· #/ }));
  await act(async () => { version.resolve(readingVersion); });
  expect(composer.value).toBe("");
  expect(screen.queryByRole("button", { name: "继续阅读" })).toBeNull();
  await act(async () => { branch.resolve(); });
  expect(composer.value).toBe("");
  expect(screen.queryByRole("button", { name: "p2 · 1 篇" })).toBeNull();
  expect(calls("assistant_ask")).toHaveLength(1);
});

test.each(["draft", "scope", "conversation"])("continue reading discards a late verification after a change of %s", async change => {
  const version = deferred<typeof readingVersion>();
  const composer = await requestReadingContinuation(() => version.promise);
  if (change === "draft") {
    fireEvent.change(composer, { target: { value: "新的草稿" } });
  } else if (change === "scope") {
    fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
    fireEvent.change(screen.getByRole("combobox", { name: "知识空间" }), { target: { value: "p1" } });
    fireEvent.click(screen.getByRole("button", { name: "使用整个空间" }));
  } else {
    fireEvent.click(screen.getByTitle("新建会话"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "继续阅读" })).toBeNull());
  }
  await act(async () => { version.resolve(readingVersion); });
  expect((await readyComposer("向 AI 提问")).value).toBe(change === "draft" ? "新的草稿" : "");
  if (change === "scope") expect(screen.getByRole("button", { name: "p1 · 整个空间" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "p2 · 1 篇" })).toBeNull();
  expect(calls("assistant_ask")).toHaveLength(1);
});

test("browsing a space does not attach it to an independent question", async () => {
  enableTestChat();
  overrides.set("ask_question", () => syntheticAnswer);
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  const composer = await readyComposer("向 AI 提问");
  const addSources = screen.getByRole("button", {
    name: "添加资料",
  }) as HTMLButtonElement;
  await waitFor(() => expect(addSources.disabled).toBe(false));
  fireEvent.click(addSources);
  const picker = () => screen.queryByRole("group", { name: "选择本轮资料" });
  expect(picker()).toBeTruthy();
  fireEvent.pointerDown(composer);
  expect(picker()).toBeNull();
  expect(screen.queryByText("未添加资料")).toBeNull();
  fireEvent.click(addSources);
  fireEvent.keyDown(within(picker()!).getByRole("combobox"), { key: "Escape" });
  expect(picker()).toBeNull();
  expect(document.activeElement).toBe(addSources);
  fireEvent.click(addSources);
  fireEvent.change(screen.getByRole("combobox", { name: "知识空间" }), {
    target: { value: "p2" },
  });
  expect(screen.getByText("未添加资料")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "完成选择" }));
  fireEvent.change(composer, { target: { value: "浏览完仍然直接提问" } });
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await screen.findByRole("heading", { name: "季度分析" });
  expect(calls("assistant_ask").at(-1)?.[1].sources).toEqual({});

  await waitFor(() => expect(addSources.disabled).toBe(false));
  fireEvent.click(addSources);
  fireEvent.change(screen.getByRole("combobox", { name: "知识空间" }), {
    target: { value: "p2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "使用整个空间" }));
  expect(screen.getByRole("button", { name: "p2 · 整个空间" })).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "c.md" }));
  expect(screen.getByRole("button", { name: "p2 · 1 篇" })).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "c.md" }));
  expect(screen.getByText("未添加资料")).toBeTruthy();
});

test("first Wiki setup guides explicitly scoped compilation, review, publication and the original", async () => {
  const reference = {
    documentId: "a.md",
    title: "a.md",
    path: "a.md",
    startLine: 1,
    endLine: 1,
    quote: "正文 a.md",
    hash: "hash-a.md",
  };
  const page = {
    id: "first-wiki",
    title: "合成知识页",
    summary: "合成结论",
    revision: 1,
    sourceCount: 1,
    stale: false,
    body: "合成 Wiki 正文。",
    refs: [reference],
  };
  const change = {
    id: "first-change",
    pageId: page.id,
    title: page.title,
    status: "pending",
    reason: "首次整理",
    created: 1,
    canRestore: false,
    sourceCount: 1,
  };
  let status = {
    policy: {
      revision: 0,
      enabled: false,
      paused: false,
      automatic: false,
      topic: "",
      documentIds: [] as string[],
    },
    pages: [] as (typeof page)[],
    changes: [] as (typeof change)[],
    currentPendingCount: 0,
    job: { status: "idle", message: "" },
    coverage: [] as { documentId: string; title: string; status: string }[],
  };
  overrides.set("wiki_status", () => status);
  overrides.set("wiki_removal_impact", () => ({
    pages: 1,
    revisions: 2,
    pending: 0,
    token: "sample-impact",
  }));
  overrides.set("wiki_set_policy", ({ input }) => {
    const { expectedRevision, ...policy } = input;
    status = {
      ...status,
      policy: { ...policy, revision: expectedRevision + 1 },
    };
  });
  overrides.set("wiki_compile", () => {
    status = {
      ...status,
      changes: [change],
      currentPendingCount: 1,
      job: { status: "ready", message: "已生效 0 项，待审阅 1 项" },
      coverage: [
        { documentId: "a.md", title: "a.md", status: "included" },
        { documentId: "b.md", title: "b.md", status: "omitted" },
      ],
    };
    return status;
  });
  overrides.set("wiki_read", ({ changeId }) =>
    changeId || status.pages.length ? page : null,
  );
  overrides.set("wiki_review", () => {
    status = {
      ...status,
      pages: [page],
      changes: [{ ...change, status: "published" }],
      currentPendingCount: 0,
    };
    return status;
  });
  overrides.set("wiki_source", () => reference);
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "我的文档" }));
  fireEvent.click(await screen.findByRole("button", { name: "知识专题" }));
  const panel = within(
    await screen.findByRole("region", { name: "知识专题" }),
  );
  fireEvent.click(await panel.findByRole("button", { name: "选择整理范围" }));
  const settings = within(await screen.findByRole("dialog", {name:/管理此空间/}));
  await settings.findByRole("checkbox", {name:"启用当前空间的 Wiki"});
  fireEvent.click(settings.getByRole("checkbox", { name: "启用当前空间的 Wiki" }));
  fireEvent.change(settings.getByRole("textbox", { name: "关注的知识专题" }), {
    target: { value: "首用样例" },
  });
  fireEvent.click(settings.getByRole("checkbox", { name: "a.md" }));
  fireEvent.click(settings.getByRole("checkbox", { name: "b.md" }));
  fireEvent.click(settings.getByRole("button", { name: "保存范围与维护" }));
  const organize = await panel.findByRole("button", {
    name: "整理所选资料",
  }) as HTMLButtonElement;
  await waitFor(() => expect(organize.disabled).toBe(false));
  expect(calls("wiki_compile")).toHaveLength(0);
  expect(calls("wiki_set_policy").at(-1)?.[1].input).toMatchObject({
    automatic: false,
    documentIds: ["a.md", "b.md"],
  });
  fireEvent.click(organize);
  fireEvent.click(await panel.findByRole("button", { name: "查看待审阅改动" }));
  expect(await panel.findByText(reference.quote)).toBeTruthy();
  const coverage = panel.getByText("资料覆盖 · 1/2 份已引用");
  fireEvent.click(coverage);
  const coverageDetails = coverage.closest("details")!;
  expect(coverageDetails.open).toBe(true);
  const coverageItems = within(coverageDetails);
  expect(coverageItems.getByText("a.md").closest("li")?.textContent).toContain(
    "已找到原文引用",
  );
  expect(coverageItems.getByText("b.md").closest("li")?.textContent).toContain(
    "本次未引用，可重试",
  );
  const review = within(panel.getByRole("group", { name: "Wiki 审阅操作" }));
  fireEvent.click(review.getByRole("button", { name: "发布改动" }));
  await waitFor(() =>
    expect(calls("wiki_read").at(-1)?.[1].changeId).toBeNull(),
  );
  expect(calls("wiki_review").at(-1)?.[1].input).toEqual({
    id: change.id,
    action: "publish",
  });
  expect(panel.getByText("当前待审阅 0 项")).toBeTruthy();
  expect(panel.getByText("上次整理").parentElement?.textContent).toContain(
    "待审阅 1 项",
  );
  fireEvent.click(await panel.findByText("原文位置 · 1"));
  fireEvent.click(panel.getByRole("button", { name: /a\.md.*第 1 行/ }));
  await waitFor(() =>
    expect(screen.getByTestId("opened-path").textContent?.trim()).toBe(
      "a.md:1",
    ),
  );
  expect(calls("wiki_source").at(-1)?.[1].input).toMatchObject({
    changeId: null,
    documentId: "a.md",
    revision: 1,
    hash: "hash-a.md",
  });
  fireEvent.click(screen.getByRole("button", { name: "返回知识专题" }));
  const reopened = within(
    await screen.findByRole("region", { name: "知识专题" }),
  );
  fireEvent.click(reopened.getByRole("button", { name: "空间设置" }));
  const manager=within(await screen.findByRole("dialog", {name:/管理此空间/}));
  fireEvent.click(await manager.findByRole("button", {name:"管理出处与清理"}));
  const citations=within(document.querySelector<HTMLElement>(".wm-retain")!);
  fireEvent.click(await citations.findByRole("checkbox", { name: "b.md" }));
  const saves = calls("wiki_set_policy").length;
  fireEvent.click(manager.getByRole("button", { name: "查看清除范围" }));
  expect(
    await manager.findByText(/1 个主题、2 个已发布版本及 0 个待审改动/),
  ).toBeTruthy();
  expect(calls("wiki_set_policy")).toHaveLength(saves);
  fireEvent.click(manager.getByRole("button", { name: "确认保存并清除" }));
  await waitFor(() =>
    expect(calls("wiki_set_policy").at(-1)?.[1].input.documentIds).toEqual([
      "a.md",
    ]),
  );
});

test("reopening a standalone draft restores its documents and no-web choice", async () => {
  enableTestChat();
  const { defaults } = await import("./knowledge/SpaceRules");
  overrides.set("space_answer_rules", () => ({ revision: 1, rules: defaults, previous: null }));
  overrides.set("ask_question", () => syntheticAnswer);
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  const composer = await readyComposer("向 AI 提问");
  const sidebar = screen.getByRole("region", { name: "最近会话" });
  expect(
    screen.queryByRole("complementary", { name: "文档空间导航" }),
  ).toBeNull();
  const newConversation = screen.getByTitle("新建会话") as HTMLButtonElement;
  await waitFor(() => expect(newConversation.disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
  fireEvent.change(screen.getByRole("combobox", { name: /知识空间/ }), {
    target: { value: "p1" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "a.md" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "b.md" }));
  const web = screen.getByRole<HTMLInputElement>("checkbox", { name: "按需搜索网页" });
  await waitFor(() => expect(web.disabled).toBe(false));
  expect(web.checked).toBe(true);
  fireEvent.click(web);
  const draft = "请比较这两篇";
  const save = deferred<void>();
  overrides.set("assistant_update", async (args) => {
    await save.promise;
    mockConversation = {
      ...mockConversation,
      ...args,
      revision: mockConversation.revision + 1,
    };
    return mockConversation;
  });
  fireEvent.change(composer, { target: { value: draft } });
  fireEvent.click(newConversation);
  expect(newConversation.disabled).toBe(true);
  expect((composer as HTMLTextAreaElement).disabled).toBe(true);
  expect((composer as HTMLTextAreaElement).value).toBe(draft);
  await act(async () => save.resolve());
  await waitFor(() =>
    expect(
      (screen.getByLabelText("向 AI 提问") as HTMLTextAreaElement).value,
    ).toBe(""),
  );
  overrides.delete("assistant_update");
  const sources = { projectId: "p1", documentIds: ["a.md", "b.md"] };
  expect(calls("assistant_update").at(-1)?.[1]).toMatchObject({
    draft,
    draftContext: { sources, webAccess: "local-only" },
  });
  fireEvent.click(
    await within(sidebar).findByRole("button", { name: "新会话" }),
  );
  await screen.findByRole("button", { name: "p1 · 2 篇" });
  expect((composer as HTMLTextAreaElement).value).toBe(draft);
  expect(
    (
      screen.getByRole("checkbox", {
        name: "按需搜索网页",
      }) as HTMLInputElement
    ).checked,
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await screen.findByRole("heading", { name: "季度分析" });
  expect(calls("assistant_ask").at(-1)?.[1]).toMatchObject({
    question: draft,
    sources,
    webAccess: "local-only",
  });
  expect(screen.queryByRole("button", { name: "p1 · 2 篇" })).toBeNull();
  const pastTurn = within(screen.getByLabelText("本轮资料与网页状态"));
  expect(pastTurn.getByText(/指定 2 篇文档/)).toBeTruthy();
  expect(pastTurn.getByText("本轮禁止搜索网页")).toBeTruthy();
  overrides.set("library_layout", () => ({folders:[],locations:{}}));
  fireEvent.change(composer,{target:{value:"还有哪些限制？"}});
  fireEvent.click(screen.getByRole("button",{name:"沿用这 2 篇"}));
  fireEvent.click(await screen.findByRole("button",{name:"确认沿用"}));
  await screen.findByRole("button",{name:"p1 · 2 篇"});
  expect((composer as HTMLTextAreaElement).value).toBe("还有哪些限制？");
  expect(calls("assistant_ask")).toHaveLength(1);
});

test("switching between a document and general chat restores the selected older conversation", async () => {
  enableTestChat();
  const old = {
    id: "old-conversation",
    title: "之前的会话",
    scope: null,
    scopeLabel: "通用问答",
    archived: false,
    draft: "上次留下的草稿",
    revision: 1,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    activeLeafId: null,
    turns: [],
  };
  const latest = {
    ...old,
    id: "latest-conversation",
    title: "最近的会话",
    draft: "",
  };
  overrides.set("assistant_list", (args) =>
    args.general
      ? [
          { ...latest, turnCount: 0 },
          { ...old, turnCount: 0 },
        ]
      : [],
  );
  overrides.set("assistant_get", (args) =>
    args.conversationId === old.id ? old : latest,
  );
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  const recent = await screen.findByRole("region", { name: "最近会话" });
  const previous = await within(recent).findByRole("button", { name: old.title });
  await waitFor(() =>
    expect((previous as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(previous);
  await waitFor(() =>
    expect(
      (screen.getByLabelText("向 AI 提问") as HTMLTextAreaElement).value,
    ).toBe(old.draft),
  );
  fireEvent.click(screen.getByRole("button", { name: "我的文档" }));
  await screen.findByRole("complementary", { name: "文档空间导航" });
  expect(screen.getByTestId("opened-path").textContent).toContain("a.md");
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  const reopened = await readyComposer("向 AI 提问");
  await waitFor(() => expect(reopened.value).toBe(old.draft));
  expect(
    screen
      .getByRole("button", { name: old.title })
      .getAttribute("aria-current"),
  ).toBe("true");
});

test.each([
  { changed: false, compact: false },
  { changed: true, compact: false },
  { changed: false, compact: true },
])(
  "a historical standalone citation preserves the original version and return focus (changed: $changed, compact: $compact)",
  async ({ changed, compact }) => {
    if (compact)
      vi.stubGlobal("matchMedia", () => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
    const previewRole = compact ? "dialog" : "complementary";
    enableTestChat();
    const hash = "a".repeat(64);
    disk.set("c.md", {
      ...file("c.md", "第一行\n引用句\n结尾"),
      hash: changed ? "b".repeat(64) : hash,
    });
    overrides.set("ask_question", () => ({
      ...syntheticAnswer,
      text: "## 有引用的回答\n\n见原文 [1]。",
      externalSources: [
        {
          id: "c.md:2-2",
          kind: "document",
          label: "c.md · 第 2 行",
          citation: 1,
          projectId: "p2",
          documentId: "c.md",
          contentHash: hash,
          excerpt: "引用句",
        },
      ],
    }));
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
    fireEvent.change(await readyComposer("向 AI 提问"), {
      target: { value: "请引用" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
    await screen.findByRole("heading", { name: "有引用的回答" });
    fireEvent.click(screen.getByTitle("查看来源 1：c.md · 第 2 行"));
    const preview = await screen.findByRole(previewRole, { name: "查看来源" });
    fireEvent.click(within(preview).getByRole("button", { name: "打开文档" }));
    const opened = await screen.findByTestId("opened-path");
    expect(opened.textContent?.trim()).toBe(changed ? "c.md:" : "c.md:2");
    expect(calls("open_library").at(-1)?.[1]).toMatchObject({
      projectId: "p2",
    });
    const warning = api.confirm.mock.calls.find(
      ([, options]) => options?.title === "引用版本不匹配",
    );
    expect(!!warning).toBe(changed);
    expect(screen.queryByRole(previewRole, { name: "查看来源" })).toBeNull();
    expect(
      screen.getByRole("complementary", { name: "文档空间导航" }),
    ).toBeTruthy();
    const requestsBeforeReturn = calls("assistant_get").length;
    const back = screen.getByRole("button", { name: "返回本轮问答" });
    back.focus();
    fireEvent.click(back);
    const returned = await screen.findByRole(previewRole, { name: "查看来源" });
    expect(
      screen.getByRole("heading", { name: "有引用的回答", hidden: compact }),
    ).toBeTruthy();
    fireEvent.keyDown(
      within(returned).getByRole("button", {
        name: compact ? "关闭来源预览" : "收起引用侧栏",
      }),
      { key: "Escape" },
    );
    expect(screen.queryByRole(previewRole, { name: "查看来源" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByTitle("查看来源 1：c.md · 第 2 行"),
    );
    expect(calls("assistant_get")).toHaveLength(requestsBeforeReturn);
  },
);

test("an answer keeps its request scope and explicit retrieval mode when controls change after completion", async () => {
  const pending = deferred<typeof syntheticAnswer>();
  await askSynthetic(pending.promise);
  expect(
    (screen.getByLabelText("资料范围") as HTMLSelectElement).disabled,
  ).toBe(true);
  expect(
    (screen.getByLabelText("检索方式") as HTMLSelectElement).disabled,
  ).toBe(true);
  expect(calls("ask_question")[0][1]).toEqual(
    expect.objectContaining({
      scope: "a.md",
      retrievalMode: "keyword",
      semantic: false,
    }),
  );
  await act(async () => {
    pending.resolve(syntheticAnswer);
  });
  await screen.findByRole("heading", { name: "季度分析" });
  expect(screen.getByRole("table")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "向当前文档提问" })).toBeTruthy();
  await openDocument("b.md");
  expect(screen.getByRole("textbox", { name: "向会话文档 a.md 提问" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("资料范围"), {
    target: { value: "workspace" },
  });
  expect(screen.getByRole("textbox", { name: "向当前空间提问" })).toBeTruthy();
  expect(
    within(document.querySelector(".assistant-turn")!).getByText(
      /当前文档 · a.md.*段本地证据/,
    ),
  ).toBeTruthy();
});

test("save answer creates a separate managed Markdown document without replacing current edits", async () => {
  overrides.set("library_create_document", ({ title, content }) => {
    disk.set(
      "documents/answer/回答.md",
      file("documents/answer/回答.md", content),
    );
    return { ...libraryDoc("documents/answer/回答.md"), title };
  });
  // askSynthetic boot clears no overrides; the new document is intentionally not opened automatically.
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  const editor = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  const before = editor.value;
  editor.setSelectionRange(1, 3);
  fireEvent.click(screen.getByRole("button", { name: "保存为文档" }));
  fireEvent.change(screen.getByLabelText("回答文档文件名"), {
    target: { value: "季度回答.md" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存新文档" }));
  await screen.findByText("已保存：回答.md");
  expect(calls("library_create_document")[0][1]).toEqual(
    expect.objectContaining({
      projectId: "p1",
      title: "季度回答.md",
      content: expect.stringContaining("## 季度分析"),
    }),
  );
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe(
    before,
  );
  fireEvent.click(screen.getByRole("button", { name: "继续编辑原文" }));
  await waitFor(() => expect(document.activeElement).toBe(editor));
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([1, 3]);

});

test("a first selected passage starts an editable document draft without making a model request", async () => {
  enableTestChat();
  await boot();
  await openDocument("a.md");
  const editor = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  editor.focus();
  editor.setSelectionRange(0, 2);
  fireEvent.select(editor);
  fireEvent.click(await screen.findByRole("button", { name: "问选区" }));
  const composer = await readyComposer("向当前文档提问");
  expect(composer.value).toBe("文档选段 · a.md\n> " + editor.value.slice(0, 2));
  expect(document.activeElement).toBe(composer);
  expect(calls("ask_question")).toHaveLength(0);
});

test("asking about a selected passage keeps the existing question, retrieval scope and writing position", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  const question = await readyComposer("向当前文档提问");
  fireEvent.change(question, { target: { value: "请缩短这段" } });
  const editor = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  editor.focus();
  editor.scrollTop = 113;
  editor.setSelectionRange(1, 4);
  fireEvent.select(editor);
  const original = editor.value;
  const count = calls("assistant_create").length;
  fireEvent.click(await screen.findByRole("button", { name: "问选区" }));
  const expanded = await readyComposer("向当前文档提问");
  expect(document.querySelector(".main-layout.ask-workbench")).toBeTruthy();
  expect(expanded.value).toBe("请缩短这段\n\n文档选段 · a.md\n> " + original.slice(1, 4));
  expect((screen.getByLabelText("资料范围") as HTMLSelectElement).value).toBe("current");
  expect((screen.getByLabelText("检索方式") as HTMLSelectElement).value).toBe("keyword");
  expect(calls("ask_question")).toHaveLength(1);
  expect(calls("assistant_create")).toHaveLength(count);
  fireEvent.click(screen.getByRole("button", { name: "返回编辑" }));
  await waitFor(() => expect(document.activeElement).toBe(editor));
  expect([editor.selectionStart, editor.selectionEnd, editor.scrollTop]).toEqual([1, 4, 113]);
  expect(editor.value).toBe(original);
});

test.each(["original", "changed", "removed", "switch"])("document workbench handles source edits and navigation when reading a citation (%s)", async scenario => {
  const evidence = file("b.md", "引用内容");
  disk.set("b.md", evidence);
  await askSynthetic({
    ...syntheticAnswer,
    text: "## 引用答复\n\n参考 [1]。",
    sources: [{ id: 1, path: "b.md", title: "b.md", heading: "", hash: evidence.hash,
      startLine: 1, endLine: 1, text: "引用内容", score: 1 }],
  });
  await screen.findByRole("heading", { name: "引用答复" });
  const editor = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  editor.setSelectionRange(1, 3);
  editor.scrollTop = 77;
  fireEvent.change(await readyComposer("向当前文档提问"), { target: { value: "保留这条追问" } });
  fireEvent.click(screen.getByRole("button", { name: "展开问答" }));
  expect(document.querySelector(".main-layout.ask-workbench")).toBeTruthy();
  fireEvent.click(screen.getByTitle(/查看来源 1/));
  const preview = await screen.findByRole("complementary", { name: "本轮来源预览" });
  fireEvent.click(within(preview).getByRole("button", { name: "打开原文并核对版本" }));
  const back = await screen.findByRole("button", { name: "返回本轮问答" });
  expect(screen.getByTestId("opened-path").textContent?.trim()).toBe("b.md:1");
  fireEvent.change(screen.getByLabelText("测试正文"), {target: {value: "我在核对引文时修改了原件"}});
  if (scenario === "switch") {
    await openDocument("a.md");
    expect(screen.queryByRole("button", { name: "返回本轮问答" })).toBeNull();
    expect(document.querySelector(".main-layout.ask-workbench")).toBeNull();
    expect(disk.get("b.md")?.content).toBe("我在核对引文时修改了原件");
    return;
  }
  if (scenario === "changed") disk.set("a.md", file("a.md", "外部更新的正文"));
  if (scenario === "removed") disk.set("a.md", {...file("a.md", ""), missing: true});
  fireEvent.click(back);
  const returned = await screen.findByRole("complementary", { name: "本轮来源预览" });
  expect((await readyComposer(scenario === "removed" ? "向会话文档 a.md 提问" : "向当前文档提问")).value).toBe("保留这条追问");
  expect(disk.get("b.md")?.content).toBe("我在核对引文时修改了原件");
  fireEvent.click(within(returned).getByRole("button", { name: "收起引用侧栏" }));
  fireEvent.click(screen.getByRole("button", { name: "返回编辑" }));
  const restored = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  await waitFor(() => expect(document.activeElement).toBe(restored));
  if (scenario === "removed") {
    expect(restored.value).toBe("我在核对引文时修改了原件");
  } else {
    expect([restored.selectionStart, restored.selectionEnd, restored.scrollTop]).toEqual(
      scenario === "changed" ? [0, 0, 0] : [1, 3, 77]);
    if (scenario === "changed") expect(restored.value).toBe("外部更新的正文");
  }
  expect(calls("ask_question")).toHaveLength(1);
});

test("after opening a cited passage, resume writing restores the original selection and focus", async () => {
  await askSynthetic({
    ...syntheticAnswer,
    text: "## 拟定时长\n\n活动为五分钟 [1]。",
    sources: [{ id: 1, path: "a.md", title: "a.md", heading: "", hash: disk.get("a.md")!.hash,
      startLine: 1, endLine: 1, text: "活动为五分钟", score: 1 }],
  });
  await screen.findByRole("heading", { name: "拟定时长" });
  const original = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  original.setSelectionRange(2, 4);
  fireEvent.click(screen.getByTitle(/查看来源 1/));
  const evidence = await screen.findByRole("dialog", { name: "本轮来源预览" });
  fireEvent.click(within(evidence).getByRole("button", { name: "打开原文并核对版本" }));
  const back = await screen.findByRole("button", { name: "返回写作位置" });
  expect(screen.getByTestId("opened-path").textContent?.trim()).toBe("a.md:1");
  fireEvent.click(back);
  await waitFor(() => expect(screen.queryByRole("button", { name: "返回写作位置" })).toBeNull());
  const restored = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  await waitFor(() => expect(document.activeElement).toBe(restored));
  expect([restored.selectionStart, restored.selectionEnd]).toEqual([2, 4]);
});

test("title search resumes a note range and scroll only for the same saved version", async () => {
  await boot();
  await openDocument("a.md");
  const original = screen.getByLabelText<HTMLTextAreaElement>("测试正文");
  original.setSelectionRange(1, 4);
  original.scrollTop = 52;
  await openDocument("b.md");
  fireEvent.click(screen.getByRole("button", { name: "搜索与继续" }));
  const field = await screen.findByRole("combobox", { name: "查找标题或原文" });
  fireEvent.change(field, { target: { value: "a.md" } });
  fireEvent.click(await screen.findByRole("option", { name: "文档 · a.md" }));
  await waitFor(() => expect(screen.getByTestId("opened-path").textContent).toContain("a.md"));
  const resumed = screen.getByLabelText<HTMLTextAreaElement>("测试正文");
  expect([resumed.selectionStart, resumed.selectionEnd, resumed.scrollTop]).toEqual([1, 4, 52]);
  await openDocument("b.md");
  disk.set("a.md", { ...file("a.md", "另一份正文"), hash: "new-hash" });
  await openDocument("a.md");
  const changed = screen.getByLabelText<HTMLTextAreaElement>("测试正文");
  expect(changed.scrollTop).toBe(0);
  expect(changed.selectionStart).toBe(changed.selectionEnd);
});

test("normal quit snapshots the live writing selection for the next launch", async () => {
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "源码" }));
  const editor = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  editor.setSelectionRange(1, 4);
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(calls("quit_app")).toHaveLength(1);
  const saved = JSON.parse(localStorage.getItem("inkstone:session:/library/p1")!);
  expect(saved).toMatchObject({ path: "a.md", mode: "source", anchor: 1, selection: 4 });
  cleanup();
  render(<App />);
  const restored = await screen.findByLabelText("测试正文") as HTMLTextAreaElement;
  expect([restored.selectionStart, restored.selectionEnd]).toEqual([1, 4]);
});

test("answer insertion previews content before one explicit editor insertion", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  const before = (screen.getByLabelText("测试正文") as HTMLTextAreaElement)
    .value;
  fireEvent.click(screen.getByRole("button", { name: "更多回答操作" }));
  fireEvent.click(screen.getByRole("button", { name: "插入正文" }));
  expect(screen.getByRole("dialog", { name: "预览插入回答" })).toBeTruthy();
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe(
    before,
  );
  fireEvent.click(screen.getByRole("button", { name: "确认插入" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "预览插入回答" })).toBeNull(),
  );
  expect(
    (screen.getByLabelText("测试正文") as HTMLTextAreaElement).value,
  ).toContain(before + "\n\n## 季度分析");
});

test("a committed answer save is not repeated when refreshing the library fails", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  overrides.set("library_create_document", ({ content }) => {
    disk.set(
      "documents/saved/回答.md",
      file("documents/saved/回答.md", content),
    );
    return libraryDoc("documents/saved/回答.md");
  });
  overrides.set("library_list", () =>
    Promise.reject(Error("temporary list failure")),
  );
  fireEvent.click(screen.getByRole("button", { name: "保存为文档" }));
  fireEvent.click(screen.getByRole("button", { name: "保存新文档" }));
  await screen.findByText(/文档已保存，列表刷新失败/);
  expect(screen.getByText("已保存：回答.md")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "保存新文档" })).toBeNull();
  expect(calls("library_create_document")).toHaveLength(1);
});

test.each([
  ["matching", true, false],
  ["stale", false, false],
  ["trashed", false, true],
  ["archived", true, false],
  ["archive changed during preview", true, false],
] as const)(
  "saved-answer links resolve the current catalog path and check the captured version (%s)",
  async (scenario, matching, trashed) => {
    const source = {
      documentId: "47f3590f-53f5-4d78-bdf3-2c52db06d6ab",
      hash: "b".repeat(64),
      startLine: 2,
      endLine: 2,
    };
    const renamed = {
      ...libraryDoc("改名后的原文.md", "p2"),
      id: source.documentId,
      status: trashed ? ("trashed" as const) : ("ready" as const),
    };
    overrides.set("library_list", () => ({
      ...view,
      documents: [...view.documents, renamed],
    }));
    overrides.set("library_answer_source", ({ documentId }) =>
      documentId === source.documentId && !trashed
        ? {
            document: renamed,
            archived: scenario.startsWith("archiv"),
            hash: matching ? source.hash : "c".repeat(64),
            lines: 2,
          }
        : null,
    );
    overrides.set("library_archived_preview", () => ({
      content: "第一页\n引用所在行\n第三行",
      hash: scenario === "archive changed during preview" ? "new-version" : source.hash,
    }));
    disk.set(
      "a.md",
      file("a.md", `保存的回答\n\n[原文](${answerSourceUrl(source)})`),
    );
    disk.set(renamed.path, {
      ...file(renamed.path, "标题\n原文"),
      hash: matching ? source.hash : "c".repeat(64),
    });
    api.confirm.mockResolvedValue(false);
    await boot();
    await openDocument("a.md");
    fireEvent.click(screen.getByRole("button", { name: "测试打开回答来源" }));
    if (trashed) {
      await screen.findByText(/引用的原文已不可用/);
      expect(calls("read_file")).not.toContainEqual([
        "read_file",
        { path: renamed.path },
      ]);
    } else if (scenario.startsWith("archiv")) {
      await screen.findByRole("dialog", { name: "归档资料预览" });
      expect(screen.getByText("改名后的原文.md", { selector: "h2" })).toBeTruthy();
      if (scenario === "archived") {
        await screen.findByText("引用所在行", {selector: "mark"});
      } else {
        await screen.findByText("当前版本与引用不符，显示现有正文。");
        expect(screen.queryByText("引用所在行", {selector: "mark"})).toBeNull();
      }
      expect(screen.getByTestId("opened-path").textContent).toBe("a.md:");
      expect(calls("open_library").some(([, args]) => args.projectId === "p2")).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "关闭" }));
      expect(screen.queryByRole("dialog", { name: "归档资料预览" })).toBeNull();
    } else if (matching) {
      await waitFor(() =>
        expect(screen.getByTestId("opened-path").textContent).toBe(
          `${renamed.path}:2`,
        ),
      );
    } else {
      await waitFor(() =>
        expect(api.confirm).toHaveBeenCalledWith(
          expect.stringContaining("引用快照无法匹配"),
          expect.objectContaining({ title: "引用版本不匹配" }),
        ),
      );
      expect(screen.getByTestId("opened-path").textContent).toBe("a.md:");
      expect(calls("open_library")).not.toContainEqual([
        "open_library",
        { projectId: "p2" },
      ]);
    }
  },
);

test("no evidence reports no model call and unknown completion keeps structured content as source", async () => {
  await askSynthetic({
    ...syntheticAnswer,
    text: "资料不足，无法回答。",
    model: "",
    finishReason: "no_evidence",
  });
  fireEvent.click(await screen.findByRole("button", { name: "更多回答操作" }));
  fireEvent.click(screen.getByText("技术详情"));
  await screen.findByText(/未调用问答模型/);
  expect(screen.getByText(/test-model/).closest(".sr-model")).toBeTruthy();
  expect(document.querySelector(".chat-reply")?.textContent).not.toContain("test-model");
});

test("unknown provider completion does not activate structure blocks or reactivate them when saved", async () => {
  const content = '```json\n{"items":[1],"years":[2026]}\n```';
  await askSynthetic({
    ...syntheticAnswer,
    text: content,
    finishReason: "unknown",
  });
  await screen.findByText("内容尚未完成，暂以原文显示。");
  expect(screen.queryByLabelText("JSON 结构编辑器")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "保存为文档" }));
  const preview = screen.getByRole("dialog", { name: "保存回答为文档" });
  expect(preview.textContent).toContain("json-unverified");
});

test("source replacement and an in-flight file hash never save the old document as a conflict draft", async () => {
  await boot();
  await openDocument("a.md");
  const hash = deferred<string>(),
    apply = deferred<void>();
  overrides.set("file_hash", () => hash.promise);
  overrides.set("test_source_apply", () => apply.promise);
  await waitFor(() => expect(calls("file_hash").length).toBeGreaterThan(0));
  fireEvent.click(screen.getByRole("button", { name: "测试来源更新" }));
  await waitFor(() => expect(calls("test_source_apply")).toHaveLength(1));
  await act(async () => hash.resolve("externally-updated-hash"));
  const updated = {
    ...file("a.md", "来源更新后的正文"),
    hash: "externally-updated-hash",
  };
  disk.set("a.md", updated);
  await act(async () => apply.resolve());
  await waitFor(() =>
    expect(
      (screen.getByLabelText("测试正文") as HTMLTextAreaElement).value,
    ).toBe(updated.content),
  );
  expect(api.confirm).not.toHaveBeenCalled();
  expect(calls("save_file")).toHaveLength(0);
  expect(screen.queryByText("磁盘文件已变化。")).toBeNull();
});

test("assistant keeps multiple turns and transfers the explicitly selected older answer", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  overrides.set("ask_question", () => ({
    ...syntheticAnswer,
    text: "## 后续结论\n\n另一轮的回答。",
  }));
  fireEvent.change(screen.getByLabelText("向当前文档提问"), {
    target: { value: "请继续分析第二季度" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await screen.findByRole("heading", { name: "后续结论" });
  const turns = document.querySelectorAll(".assistant-turn");
  expect(turns).toHaveLength(2);
  expect(calls("assistant_ask")[1][1]).toMatchObject({
    parentTurnId: mockConversation.turns[0].id,
  });
  fireEvent.click(
    within(turns[0] as HTMLElement).getByRole("button", { name: "保存为文档" }),
  );
  const preview = screen.getByRole("dialog", { name: "保存回答为文档" });
  expect(preview.textContent).toContain("季度分析");
  expect(preview.textContent).not.toContain("后续结论");
});

test("a WebKit confirmation Enter after compositionend and paint keeps the draft; the next press sends once", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  const input = screen.getByLabelText("向当前文档提问");
  input.focus();
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "追问资料" } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true, keyCode: 229 });
  fireEvent.compositionEnd(input, { data: "资料" });
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(fireEvent.keyDown(input, { key: "Enter", isComposing: false, keyCode: 13 })).toBe(false);
  expect(calls("assistant_ask")).toHaveLength(1);
  expect((input as HTMLTextAreaElement).value).toBe("追问资料");
  fireEvent.keyUp(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  fireEvent.keyDown(input, { key: "Enter", repeat: true });
  expect(calls("assistant_ask")).toHaveLength(1);
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(2));
});

test("pre-begin send failure preserves the question and its durable draft for retry", async () => {
  overrides.set("assistant_ask", () => Promise.reject(Error("发送前存储失败")));
  overrides.set("bootstrap", () => ({
    settings: {
      ...settings,
      chat: { ...settings.chat, enabled: true, model: "fixture" },
    },
    lastWorkspace: null,
  }));
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "切换知识侧栏" }));
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  const input = screen.getByLabelText("向当前空间提问") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "还未发送的重要问题" } });
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await screen.findAllByText("发送前存储失败");
  expect(input.value).toBe("还未发送的重要问题");
  expect(mockConversation.draft).toBe("还未发送的重要问题");
  expect(mockConversation.turns).toHaveLength(0);
  expect(
    (screen.getByRole("button", { name: "发送问题" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

test("the live answer reports one phase and disables repeated stop requests", async () => {
  const answer = deferred<typeof syntheticAnswer>();
  await askSynthetic(answer.promise);
  const sent = calls("assistant_ask")[0][1];
  const live = within(document.querySelector<HTMLElement>(".assistant-live")!);
  act(() => {
    api.events.get("chat-status")?.({
      payload: { requestId: "older", stage: "planning", detail: "过期状态" },
    });
    api.events.get("chat-status")?.({
      payload: {
        requestId: sent.requestId,
        stage: "web_search",
        detail: "正在搜索网页并核对公开来源",
      },
    });
  });
  expect(live.getAllByRole("status")).toHaveLength(1);
  expect(live.getByRole("status").textContent).toBe(
    "正在搜索网页并核对公开来源",
  );
  const cancel = deferred<void>();
  overrides.set("cancel_chat", () => cancel.promise);
  const stop = screen.getByRole("button", { name: "停止生成" });
  fireEvent.click(stop);
  fireEvent.click(stop);
  expect(calls("cancel_chat")).toHaveLength(1);
  expect(stop.getAttribute("aria-disabled")).toBe("true");
  expect(live.getByRole("status").textContent).toBe("正在停止生成…");
  await act(async () => {
    cancel.resolve(undefined);
    answer.resolve(syntheticAnswer);
  });
  expect(screen.queryByRole("button", { name: "正在停止生成" })).toBeNull();
});

test("retrying a failed regeneration never sends the next question draft", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  const turnId = mockConversation.turns[0].id;
  const input = screen.getByLabelText("向当前文档提问") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "下一问的未发送草稿" } });
  overrides.set("assistant_ask", () =>
    Promise.reject(Error("原问题未重新发送")),
  );
  fireEvent.click(screen.getByRole("button", { name: "更多回答操作" }));
  fireEvent.click(screen.getByRole("button", { name: "重新生成" }));
  const retry = await screen.findByRole("button", { name: "重试原问题" });
  expect(input.value).toBe("下一问的未发送草稿");
  overrides.delete("assistant_ask");
  fireEvent.click(retry);
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(3));
  expect(calls("assistant_ask").at(-1)?.[1]).toMatchObject({
    regenerateTurnId: turnId,
    question: "请分析季度资料",
  });
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "停止生成" })).toBeNull(),
  );
  expect(input.value).toBe("下一问的未发送草稿");
});

test("rapid space navigation flushes question drafts even when the document is clean", async () => {
  let project = "p1";
  overrides.set("open_library", (args) => {
    project = args.projectId ?? "p1";
    return workspace(project);
  });
  overrides.set("assistant_list", () =>
    project === "p1" && mockConversation
      ? [{ ...mockConversation, turnCount: 0 }]
      : [],
  );

  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "切换知识侧栏" }));
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  fireEvent.change(screen.getByLabelText("向当前空间提问"), {
    target: { value: "切换前的问题" },
  });
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await screen.findByRole("button", { name: "打开 c.md" });
  expect(mockConversation.draft).toBe("切换前的问题");
  const save = api.invoke.mock.calls.findIndex(
    ([n, a]) => n === "assistant_update" && a.draft === "切换前的问题",
  );
  const open = api.invoke.mock.calls.findIndex(
    ([n, a]) => n === "open_library" && a.projectId === "p2",
  );
  expect(save).toBeGreaterThan(-1);
  expect(save).toBeLessThan(open);
  fireEvent.click(screen.getByRole("button", { name: "项目 p1" }));
  await screen.findByRole("button", { name: "打开 a.md" });
  await waitFor(() =>
    expect(
      (screen.getByLabelText("向当前空间提问") as HTMLTextAreaElement).value,
    ).toBe("切换前的问题"),
  );
});

test("space navigation saves a follow-up typed while writing the file and locks the old composer", async () => {
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", {name:"问这篇文档"}));
  const composer = await readyComposer("向当前文档提问");
  const saving = deferred<{hash:string}>();
  const opening = deferred<void>();
  overrides.set("save_file", () => saving.promise);
  overrides.set("open_library", async () => {
    await opening.promise;
    throw Error("空间暂不可用");
  });
  fireEvent.change(screen.getByLabelText("测试正文"), {target:{value:"编辑后的正文"}});
  fireEvent.click(screen.getByRole("button", {name:"项目 p2"}));
  await waitFor(() => expect(calls("save_file")).toHaveLength(1));
  fireEvent.change(composer, {target:{value:"保存正文时输入的追问"}});
  await act(async () => saving.resolve({hash:"saved"}));
  await waitFor(() => expect(calls("open_library").at(-1)?.[1]).toMatchObject({projectId:"p2"}));
  expect(mockConversation.draft).toBe("保存正文时输入的追问");
  expect(mockConversation.scope).toBe("a.md");
  expect(composer.disabled).toBe(true);
  await act(async () => opening.resolve());
  expect(composer.disabled).toBe(false);
  expect(composer.value).toBe("保存正文时输入的追问");
});

test("quit locks the composer during a slow draft write and unlocks it after failure", async () => {
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", {name:"问这篇文档"}));
  const composer = await readyComposer("向当前文档提问");
  const writing = deferred<void>();
  overrides.set("assistant_update", async () => {
    await writing.promise;
    throw Error("磁盘暂不可写");
  });
  fireEvent.change(composer, {target:{value:"保留我的问题"}});
  let quit: Promise<void> | void;
  act(() => { quit = api.events.get("request-quit")?.({}); });
  await waitFor(() => expect(calls("assistant_update")).toHaveLength(1));
  expect(composer.disabled).toBe(true);
  await act(async () => { writing.resolve(); await quit; });
  expect(calls("quit_app")).toHaveLength(0);
  expect(calls("cancel_app_quit")).toHaveLength(1);
  expect(composer.disabled).toBe(false);
  expect(composer.value).toBe("保留我的问题");
});

test("the question composer keeps an uncommitted IME candidate during navigation and quit", async () => {
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", {name:"问这篇文档"}));
  const composer = await readyComposer("向当前文档提问");
  fireEvent.compositionStart(composer);
  fireEvent.click(screen.getByRole("button", {name:"项目 p2"}));
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(calls("open_library").some(([, a]) => a.projectId === "p2")).toBe(false);
  expect(calls("quit_app")).toHaveLength(0);
  expect(calls("cancel_app_quit")).toHaveLength(1);
  expect(composer.isConnected).toBe(true);
  expect(composer.disabled).toBe(false);
});

test("failed question draft persistence blocks space navigation and retains the input", async () => {
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "切换知识侧栏" }));
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  overrides.set("assistant_update", () =>
    Promise.reject(Error("磁盘暂不可写")),
  );
  fireEvent.change(screen.getByLabelText("向当前空间提问"), {
    target: { value: "不能丢的问题" },
  });
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await screen.findByText(/已保留当前空间/);
  expect(calls("open_library").some(([, a]) => a.projectId === "p2")).toBe(
    false,
  );
  expect(
    (screen.getByLabelText("向当前空间提问") as HTMLTextAreaElement).value,
  ).toBe("不能丢的问题");
});

test("durable acceptance clears only the submitted input, preserving later typing", async () => {
  const answer = deferred<any>();
  await askSynthetic(answer.promise);
  const sent = calls("assistant_ask")[0][1];
  const input = screen.getByLabelText("向当前文档提问") as HTMLTextAreaElement;
  expect(input.value).toBe("请分析季度资料");
  fireEvent.change(input, { target: { value: "后来输入的新问题" } });
  act(() =>
    api.events.get("assistant-accepted")?.({
      payload: { requestId: sent.requestId },
    }),
  );
  expect(input.value).toBe("后来输入的新问题");
  await act(async () => {
    answer.resolve(syntheticAnswer);
  });
  await screen.findByRole("heading", { name: "季度分析" });
  expect(input.value).toBe("后来输入的新问题");
});

test("exit stops generation then durably flushes the next question before quitting", async () => {
  const answer = deferred<any>();
  await askSynthetic(answer.promise);
  const sent = calls("assistant_ask")[0][1];
  act(() =>
    api.events.get("assistant-accepted")?.({
      payload: { requestId: sent.requestId },
    }),
  );
  fireEvent.change(screen.getByLabelText("向当前文档提问"), {
    target: { value: "退出前必须保留的下一问" },
  });
  overrides.set("cancel_chat", () => {
    answer.resolve(syntheticAnswer);
  });
  await act(async () => {
    await api.events.get("request-quit")?.({});
  });
  expect(calls("cancel_chat")).toHaveLength(1);
  expect(calls("quit_app")).toHaveLength(1);
  expect(mockConversation.draft).toBe("退出前必须保留的下一问");
});

test("exit preserves the latest single-document draft scope without starting generation", async () => {
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "切换知识侧栏" }));
  fireEvent.click(screen.getByRole("button", { name: "问答" }));
  fireEvent.change(screen.getByLabelText("资料范围"), {
    target: { value: "current" },
  });
  fireEvent.change(screen.getByLabelText("向当前文档提问"), {
    target: { value: "单文档的未发送问题" },
  });
  await act(async () => {
    await api.events.get("request-quit")?.({});
  });
  expect(calls("quit_app")).toHaveLength(1);
  expect(mockConversation.draft).toBe("单文档的未发送问题");
  expect(mockConversation.scope).toBe("a.md");
});

test("file actions close on first outside click and filename edits survive a backdrop click", async () => {
  await boot();
  await openDocument("a.md");
  const trigger = screen.getByRole("button", { name: "文件操作" });
  const editor = screen.getByLabelText("测试正文");
  fireEvent.click(trigger);
  fireEvent.pointerDown(editor);
  act(() => editor.focus());
  expect(screen.queryByRole("menu", { name: "文件操作" })).toBeNull();
  expect(document.activeElement).toBe(editor);
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const rename = screen.getByRole("menuitem", { name: "重命名文件" });
  expect(document.activeElement).toBe(rename);
  fireEvent.click(rename);
  const dialog = await screen.findByRole("dialog", { name: "文件名称" });
  const filename = within(dialog).getByRole("textbox");
  fireEvent.change(filename, { target: { value: "新的名字.md" } });
  fireEvent.mouseDown(dialog.parentElement!);
  // React suppresses selection events until the drag ends, even across tests.
  fireEvent.mouseUp(dialog.parentElement!);
  expect(screen.getByRole("dialog", { name: "文件名称" })).toBe(dialog);
  expect((filename as HTMLInputElement).value).toBe("新的名字.md");
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(screen.queryByRole("dialog", { name: "文件名称" })).toBeNull();
});

test("general chat keeps the selected note when removing a photo and reconfirms pixels on send", async () => {
  const baseUrl = "https://vision.fixture.invalid/v1";
  enableTestChat(baseUrl);
  const photo = libraryDoc("Board.heic.md");
  overrides.set("library_list", () => ({...view, documents: [...view.documents, photo]}));
  overrides.set("assistant_image_preview", () => ({
    url:"data:image/jpeg;base64,/9j/", hash:"viewed-digest",hasOcr:true, hasDescription:true,
  }));
  overrides.set("ask_question", () => syntheticAnswer);
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"AI 助手"}));
  const input = await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button", {name:"添加资料"}));
  fireEvent.change(screen.getByRole("combobox",{name:"知识空间"}), {target:{value:"p1"}});
  fireEvent.click(screen.getByRole("checkbox",{name:"a.md"}));
  fireEvent.click(screen.getByRole("button",{name:"完成选择"}));
  const attach = async () => {
    fireEvent.click(screen.getByRole("button",{name:"添加资料"}));
    fireEvent.click(screen.getByRole("button",{name:"从空间选图提问"}));
    await screen.findByAltText("Board.heic");
    fireEvent.click(screen.getByRole("radio",{name:"图片预览"}));
    fireEvent.click(screen.getByRole("button",{name:"加入本轮"}));
  };
  await attach();
  fireEvent.click(screen.getByRole("button",{name:"移除本轮图片"}));
  expect(screen.getByRole("button",{name:"p1 · 1 篇"})).toBeTruthy();
  await attach();
  fireEvent.change(input,{target:{value:"请比较白板和会议笔记。"}});
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  const review = await screen.findByRole("dialog",{name:"发送图片给模型"});
  fireEvent.click(within(review).getByRole("button",{name:"取消"}));
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await screen.findByAltText("Board.heic");
  fireEvent.change(screen.getByLabelText("多模态"),{target:{value:"vision-test"}});
  // A user can keep the review open until their first draft is saved.
  await waitFor(() => expect(mockConversation?.draft).toBe("请比较白板和会议笔记。"));
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button",{name:"发送图片"}));
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(1));
  expect(calls("assistant_ask")[0][1]).toMatchObject({
    conversationId: mockConversation.id,
    sources:{projectId:"p1",documentIds:["a.md",photo.id],image:{documentId:photo.id,mode:"vision"}},
    visionConsent:{documentId:photo.id,model:"vision-test",baseUrl,previewHash:"viewed-digest"},
  });
});

async function startGeneratedImage(preview: () => Promise<string> | string) {
  enableTestChat();
  overrides.set("image_generation_settings", () => ({
    config: { model: "fixture-image", baseUrl: "https://fixture.invalid/v1", useChatKey: false },
    chatEnabled: false, chatBaseUrl: "", hasKey: false,
  }));
  overrides.set("library_layout", () => ({ folders: [], locations: {} }));
  overrides.set("image_generation_preview", preview);
  overrides.set("image_generation_cancel", () => null);
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  await readyComposer("向 AI 提问");
  fireEvent.click(await screen.findByRole("button", { name: "工具" }));
  fireEvent.click(screen.getByRole("button", { name: "图片与视频" }));
  await screen.findByText("fixture-image");
  fireEvent.change(screen.getByLabelText("图片描述"), { target: { value: "Synthetic poster" } });
  fireEvent.click(screen.getByRole("button", { name: "发送并生成 1 张" }));
}

test("native quit keeps or discards an unsaved generated image by explicit choice", async () => {
  await startGeneratedImage(() => "data:image/png;base64,AA");
  await screen.findByRole("img", { name: "Synthetic poster" });
  api.confirm.mockResolvedValueOnce(false);
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(api.confirm).toHaveBeenCalledWith(expect.stringContaining("尚未保存"), expect.objectContaining({ cancelLabel: "返回预览" }));
  expect(calls("quit_app")).toHaveLength(0);
  expect(screen.getByRole("img", { name: "Synthetic poster" })).toBeTruthy();
  expect(calls("cancel_app_quit")).toHaveLength(1);
  api.confirm.mockResolvedValueOnce(true);
  act(() => { api.events.get("request-quit")?.({}); });
  await waitFor(() => expect(calls("quit_app")).toHaveLength(1));
  expect(calls("image_generation_save")).toHaveLength(0);
});

test("native quit keeps an ongoing generation on return and cancels it on confirmed exit", async () => {
  await startGeneratedImage(() => new Promise(() => {}));
  await screen.findByText("正在生成…");
  api.confirm.mockResolvedValueOnce(false);
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(calls("quit_app")).toHaveLength(0);
  expect(calls("image_generation_cancel")).toHaveLength(0);
  expect(api.confirm).toHaveBeenCalledWith(expect.stringContaining("生图结果"), expect.objectContaining({ cancelLabel: "继续生成" }));
  api.confirm.mockResolvedValueOnce(true);
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(calls("image_generation_cancel")).toHaveLength(1);
  expect(calls("quit_app")).toHaveLength(1);
});

test("native quit waits for image persistence and needs no discard decision after it saves", async () => {
  const save = deferred<unknown>();
  overrides.set("image_generation_save", () => save.promise);
  await startGeneratedImage(() => "data:image/png;base64,AA");
  await screen.findByRole("img", { name: "Synthetic poster" });
  fireEvent.click(screen.getByRole("button", { name: "保存到空间" }));
  await screen.findByText("正在保存…");
  let quit: Promise<void> | void;
  act(() => { quit = api.events.get("request-quit")?.({}); });
  expect(calls("quit_app")).toHaveLength(0);
  await act(async () => {
    save.resolve({ document: libraryDoc("Poster.png.md"), actualFolder: null, existing: false });
    await quit;
  });
  expect(api.confirm).not.toHaveBeenCalled();
  expect(calls("image_generation_save")).toHaveLength(1);
  expect(calls("quit_app")).toHaveLength(1);
});


test("a Finder drop respects the active image dialog and opens import after it closes", async () => {
  const dropFile = () => api.drop?.({ payload: { type: "drop", paths: ["/fixture/notes.md"] } });
  overrides.set("library_preview_import", () => ({ documents: 1, images: 0, attachments: 0, skipped: 0, existing: 0, warnings: [] }));
  await startGeneratedImage(() => "data:image/png;base64,AA");
  await screen.findByRole("img", { name: "Synthetic poster" });
  act(dropFile);
  expect(screen.queryByRole("dialog", { name: "导入本地文档" })).toBeNull();
  expect(calls("library_preview_import")).toHaveLength(0);
  expect(screen.getByRole("img", { name: "Synthetic poster" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  act(dropFile);
  expect(screen.getByRole("dialog", { name: "放弃未保存的预览？" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "放弃预览" }));
  act(dropFile);
  await screen.findByRole("dialog", { name: "导入本地文档" });
  await waitFor(() => expect(calls("library_preview_import")).toHaveLength(1));
});

test("office brief and answer routes preserve the question, sources and conversation without another send",async()=>{
  enableTestChat();
  overrides.set("ask_question", () => syntheticAnswer);
  overrides.set("brief_jobs", () => []);
  overrides.set("office_jobs", () => []);
  overrides.set("library_layout", () => ({folders:[],locations:{}}));
  overrides.set("wiki_topics", () => []);
  overrides.set("brief_document", ({documentId}) => ({
    documentId,title:documentId,hash:"hash",lineCount:1,paragraphs:[],
    excerpts:[{id:"e1",text:"周报中的实施进展。",startLine:1,endLine:1,heading:""}],
  }));
  await boot();
  fireEvent.click(screen.getByRole("button",{name:"AI 助手"}));
  const composer=await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button",{name:"添加资料"}));
  fireEvent.change(screen.getByRole("combobox",{name:/知识空间/}),{target:{value:"p1"}});
  fireEvent.click(screen.getByRole("checkbox",{name:"b.md"}));
  fireEvent.click(screen.getByRole("button",{name:"完成选择"}));
  fireEvent.change(composer,{target:{value:"先核实进展，保留待确认项。"}});
  fireEvent.click(await screen.findByRole("button", { name: "工具" }));
  fireEvent.click(screen.getByRole("button",{name:"写作"}));
  fireEvent.click(await screen.findByRole("button",{name:"更新已有简报"}));
  let panel=within(await screen.findByRole("dialog",{name:"更新已有简报"}));
  expect((panel.getByRole("textbox",{name:"本次要求"}) as HTMLTextAreaElement).value).toBe(composer.value);
  await waitFor(()=>expect(calls("brief_document").some(([,v])=>v.documentId==="b.md")).toBe(true));
  fireEvent.click(panel.getByRole("button",{name:"关闭"}));
  expect(composer.value).toBe("先核实进展，保留待确认项。");
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  fireEvent.click(await screen.findByRole("button", { name: "更多回答操作" }));
  fireEvent.click(await screen.findByRole("button",{name:"整理到工作台"}));
  const count=calls("brief_document").length;
  fireEvent.click(await screen.findByRole("button",{name:"更新已有笔记"}));
  panel=within(await screen.findByRole("dialog",{name:"更新已有简报"}));
  await waitFor(()=>expect(calls("brief_document").length).toBeGreaterThan(count));
  expect(calls("brief_document").at(-1)?.[1].documentId).toBe("b.md");
  fireEvent.click(panel.getByRole("button",{name:"关闭"}));
  expect(await screen.findByRole("dialog",{name:"整理到工作台"})).toBeTruthy();
  expect(calls("assistant_ask")).toHaveLength(1);
  expect(calls("brief_generate")).toHaveLength(0);
  expect(calls("office_plan")).toHaveLength(0);
});

test("update from new sources opens the managed note without sending a request or changing its text", async () => {
  overrides.set("brief_jobs", () => []);
  overrides.set("library_layout", () => ({folders:[],locations:{}}));
  overrides.set("wiki_topics", () => []);
  overrides.set("brief_document", ({documentId}) => ({
    documentId,title:"a.md",hash:"h",lineCount:1,excerpts:[],
    paragraphs:[{id:"p1",heading:"",startLine:1,endLine:1,text:"原稿待更新。"}],
  }));
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button",{name:"文件操作"}));
  fireEvent.click(screen.getByRole("menuitem",{name:"用新资料更新"}));
  const panel=within(await screen.findByRole("dialog",{name:"更新已有简报"}));
  expect(await panel.findByText("原稿待更新。")).toBeTruthy();
  expect(calls("brief_document").at(-1)?.[1]).toMatchObject({projectId:"p1",documentId:"a.md"});
  fireEvent.click(panel.getByRole("button",{name:"关闭"}));
  expect(calls("brief_plan")).toHaveLength(0);
  expect(calls("brief_generate")).toHaveLength(0);
  expect(calls("brief_apply")).toHaveLength(0);
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe(disk.get("a.md")!.content);
});

test("two live conversations keep their stream, draft and cancellation when switching", async () => {
  enableTestChat();
  const rows = new Map<string, Conversation>();
  const release = new Map<string, ReturnType<typeof deferred<void>>>();
  const req = new Map<string, string>();
  overrides.set("assistant_list", () => [...rows.values()].map(row => ({...row,turnCount:row.turns.length})));
  overrides.set("assistant_create", args => {
    const id = "chat-" + (rows.size + 1);
    const row: Conversation = {id,title:id,scope:args.scope,scopeLabel:"普通问答",archived:false,
      draft:"",revision:0,createdAt:"now",updatedAt:"now",activeLeafId:null,turns:[]};
    rows.set(id,row); return row;
  });
  overrides.set("assistant_get", args => rows.get(args.conversationId));
  overrides.set("assistant_update", args => {
    const row = {...rows.get(args.conversationId)!, ...args, revision:args.expectedRevision + 1};
    rows.set(row.id,row); return row;
  });
  overrides.set("assistant_save_running_draft", args => {
    const row = rows.get(args.conversationId)!;
    rows.set(row.id, {...row, draft:args.draft, revision:row.revision+1}); return true;
  });
  overrides.set("assistant_ask", async args => {
    const id = args.conversationId;
    const gate = deferred<void>();
    release.set(id,gate); req.set(id,args.requestId);
    let row = rows.get(id)!;
    rows.set(id, {...row, draft:"", revision:row.revision+1});
    api.events.get("assistant-accepted")?.({payload:{requestId:args.requestId}});
    await gate.promise;
    row = rows.get(id)!;
    const candidate = {id:"ans-"+id,requestId:args.requestId,status:"complete" as const,createdAt:"now",error:null,response:{...syntheticAnswer,text:"最终回答 "+id}};
    const turn = {id:"turn-"+id,parentTurnId:null,question:args.question,createdAt:"now",selectedCandidateId:candidate.id,candidates:[candidate]};
    const finished = {...row,title:id,activeLeafId:turn.id,turns:[turn],revision:row.revision+1} as Conversation;
    rows.set(id,finished); return finished;
  });
  await boot();
  fireEvent.click(screen.getByRole("button",{name:"AI 助手"}));
  const composer = await readyComposer("向 AI 提问");
  const send = () => fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  fireEvent.change(composer,{target:{value:"写一个长故事"}}); send();
  await waitFor(() => expect(release.has("chat-1")).toBe(true));
  act(() => api.events.get("chat-delta")?.({payload:{requestId:req.get("chat-1"),delta:"第一个故事正在输出"}}));
  fireEvent.change(composer,{target:{value:"第一篇的下一问"}});
  fireEvent.click(screen.getByTitle("新建会话"));
  await waitFor(() => expect(composer.value).toBe(""));
  fireEvent.change(composer,{target:{value:"写封短邮件"}}); send();
  await waitFor(() => expect(release.has("chat-2")).toBe(true));
  expect(rows.get("chat-1")!.draft).toBe("第一篇的下一问");
  await act(async () => release.get("chat-2")!.resolve());
  expect(await screen.findByText("最终回答 chat-2")).toBeTruthy();
  const history = within(screen.getByRole("region",{name:"最近会话"}));
  fireEvent.click(history.getByRole("button",{name:/^chat-1/}));
  expect(await screen.findByText("第一个故事正在输出")).toBeTruthy();
  expect(composer.value).toBe("第一篇的下一问");
  fireEvent.click(screen.getByRole("button",{name:"停止生成"}));
  expect(calls("cancel_chat").map(([,args])=>args.requestId)).toEqual([req.get("chat-1")]);
  await act(async () => release.get("chat-1")!.resolve());
  expect(await screen.findByText("最终回答 chat-1")).toBeTruthy();
  expect(calls("assistant_ask")).toHaveLength(2);
});

test("workspace search shortcut preserves an unfinished question and returning focus", async () => {
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"AI 助手"}));
  const composer = await readyComposer("向 AI 提问");
  fireEvent.change(composer, {target:{value:"这句话还在写"}});
  composer.focus();
  fireEvent.keyDown(composer,{key:"f",metaKey:true,shiftKey:true});
  const dialog = await screen.findByRole("dialog",{name:"搜索与继续"});
  const field = within(dialog).getByRole("combobox",{name:"查找标题或原文"});
  fireEvent.change(field,{target:{value:"a.md"}});
  expect(await within(dialog).findByRole("option",{name:"文档 · a.md"})).toBeTruthy();
  fireEvent.keyDown(field,{key:"Escape"});
  await waitFor(()=>expect(screen.queryByRole("dialog",{name:"搜索与继续"})).toBeNull());
  expect(document.activeElement).toBe(composer);
  expect(composer.value).toBe("这句话还在写");
  expect(calls("assistant_ask")).toHaveLength(0);
  expect(calls("search")).toHaveLength(0);
});
test("a crossover search opens a document from the chosen space without changing the space before selection", async()=>{
  await boot();
  fireEvent.click(screen.getByRole("button",{name:"搜索与继续"}));
  const dialog=await screen.findByRole("dialog",{name:"搜索与继续"});
  fireEvent.change(within(dialog).getByRole("combobox",{name:"搜索空间"}),{target:{value:"p2"}});
  fireEvent.change(within(dialog).getByRole("combobox",{name:"查找标题或原文"}),{target:{value:"c.md"}});
  const row=await within(dialog).findByRole("option",{name:"文档 · c.md"});
  expect(calls("open_library").map(c=>c[1])).not.toContainEqual({projectId:"p2"});
  fireEvent.click(row);
  await waitFor(()=>expect(screen.getByTestId("opened-path").textContent).toContain("c.md"));
  expect(calls("open_library").at(-1)?.[1]).toEqual({projectId:"p2"});
});

test("new chat from a generating expanded document starts with no selected material", async () => {
  const held = deferred<typeof syntheticAnswer>();
  await askSynthetic(held.promise);
  const sent=calls("assistant_ask")[0][1];
  act(()=>api.events.get("assistant-accepted")?.({payload:{requestId:sent.requestId}}));
  fireEvent.click(screen.getByRole("button",{name:"展开问答"}));
  expect(screen.getByRole("button",{name:"停止生成"})).toBeTruthy();
  fireEvent.click(screen.getByTitle("新建会话"));
  const composer=await readyComposer("向 AI 提问");
  expect(composer.value).toBe("");
  expect(calls("assistant_ask")).toHaveLength(1);
  expect(calls("cancel_chat")).toHaveLength(0);
  expect(screen.queryByRole("button",{name:"停止生成"})).toBeNull();
  expect(screen.queryByText("请分析季度资料")).toBeNull();
  await act(async()=>held.resolve(syntheticAnswer));
  expect(screen.queryByRole("heading",{name:"季度分析"})).toBeNull();
  expect(composer.value).toBe("");
});

test("explicit history continuation makes the selected answer the next prompt’s parent", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", {name:"季度分析"});
  const first = mockConversation.turns[0];
  const send = async (value: string) => {
    fireEvent.change(await readyComposer("向当前文档提问"), {target:{value}});
    fireEvent.click(screen.getByRole("button", {name:"发送问题"}));
  };
  await send("再讲一次");
  await waitFor(() => expect(mockConversation.turns).toHaveLength(2));
  overrides.set("quick_search_history", () => [{
    id: mockConversation.id, title:"季度会话", general:false,
    turn:first.id, candidate:first.selectedCandidateId, excerpt:"季度摘录",
  }]);
  overrides.set("quick_search_answer", () => ({
    question:first.question, text:"季度回答", historical:false, draftConflict:false,
  }));
  fireEvent.click(screen.getByRole("button",{name:"搜索与继续"}));
  const search = within(await screen.findByRole("dialog",{name:"搜索与继续"}));
  fireEvent.click(search.getByRole("button",{name:"会话历史"}));
  fireEvent.change(search.getByRole("combobox",{name:"查找会话或提问"}),{target:{value:"季度"}});
  fireEvent.click(await search.findByRole("option",{name:"会话 · 季度会话"}));
  const preview = within(await screen.findByRole("dialog", {name:"历史回答预览"}));
  expect(mockConversation.activeLeafId).not.toBe(first.id);
  fireEvent.click(preview.getByRole("button",{name:"从这里继续"}));
  await waitFor(() => expect(mockConversation.activeLeafId).toBe(first.id));
  await send("从最初的分析继续");
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(3));
  expect(calls("assistant_ask").at(-1)?.[1].parentTurnId).toBe(first.id);
});

test("history continuation refuses an unsent follow-up on another branch even when the search preview predates draft persistence", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", {name:"季度分析"});
  const turn = mockConversation.turns[0];
  fireEvent.change(await readyComposer("向当前文档提问"), {target:{value:"第二个问题"}});
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await waitFor(() => expect(mockConversation.turns).toHaveLength(2));
  overrides.set("quick_search_history", () => [{
    id: mockConversation.id, title: "季度会话", general: false,
    turn: turn.id, candidate: turn.selectedCandidateId, excerpt: "季度摘录",
  }]);
  overrides.set("quick_search_answer", () => ({
    question: turn.question, text: "季度回答", historical: false, draftConflict: false,
  }));
  const composer = await readyComposer("向当前文档提问");
  fireEvent.change(composer, {target: {value:"保留当前分支上的修改"}});
  fireEvent.click(screen.getByRole("button",{name:"搜索与继续"}));
  const search = within(await screen.findByRole("dialog",{name:"搜索与继续"}));
  fireEvent.click(search.getByRole("button",{name:"会话历史"}));
  fireEvent.change(search.getByRole("combobox",{name:"查找会话或提问"}),{target:{value:"季度"}});
  fireEvent.click(await search.findByRole("option",{name:"会话 · 季度会话"}));
  const preview = within(await screen.findByRole("dialog", {name:"历史回答预览"}));
  const before = calls("assistant_get").length;
  fireEvent.click(preview.getByRole("button",{name:"从这里继续"}));
  await preview.findByText(/另一分支的未发送草稿/);
  expect(calls("assistant_get")).toHaveLength(before);
  expect(calls("assistant_update").some(([, args]) => args.activeLeafId)).toBe(false);
  expect(calls("assistant_ask")).toHaveLength(2);
  expect(composer.value).toBe("保留当前分支上的修改");
});

test("editing a root question creates a sibling and preserves an independent draft", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  const original = mockConversation.turns[0];
  const composer = await readyComposer("向当前文档提问");
  fireEvent.change(composer, { target: { value: "未发出的下一问" } });
  fireEvent.click(screen.getByRole("button", { name: "修改问题并分支" }));
  const editor = await screen.findByRole("textbox", { name: "修改原问题" });
  expect((editor as HTMLTextAreaElement).value).toBe(original.question);
  fireEvent.change(editor, { target: { value: "按月份重新分析" } });
  expect(composer.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "切换知识侧栏" }));
  expect(screen.getByRole("textbox", { name: "修改原问题" })).toBe(editor);
  fireEvent.click(screen.getByRole("button", { name: "重新发送" }));
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(2));
  expect(calls("assistant_ask").at(-1)?.[1]).toMatchObject({
    question: "按月份重新分析",
    parentTurnId: null,
    regenerateTurnId: null,
    memoryOptions: { editedFrom: original.id },
  });
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "修改原问题" })).toBeNull());
  expect(mockConversation.turns[0]).toEqual(original);
  expect((await readyComposer("向当前文档提问")).value).toBe("未发出的下一问");
});

test("a rejected edit keeps the original, draft and inline text until cancelled", async () => {
  await askSynthetic(syntheticAnswer);
  await screen.findByRole("heading", { name: "季度分析" });
  const composer = await readyComposer("向当前文档提问");
  fireEvent.change(composer, { target: { value: "未发送的草稿" } });
  overrides.set("assistant_ask", () => Promise.reject(Error("原问题已变化，请重新打开会话。")));
  fireEvent.click(screen.getByRole("button", { name: "修改问题并分支" }));
  const editor = await screen.findByRole("textbox", { name: "修改原问题" }) as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: "修改的内容" } });
  fireEvent.keyDown(editor, { key: "Enter", metaKey: true });
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(2));
  await waitFor(() => expect(editor.disabled).toBe(false));
  expect(editor.value).toBe("修改的内容");
  fireEvent.keyDown(editor, { key: "Escape" });
  expect((await readyComposer("向当前文档提问")).value).toBe("未发送的草稿");
  expect(mockConversation.turns).toHaveLength(1);
});

test("opening a history search result restores that conversation from the general store", async () => {
  enableTestChat();
  const earlier = {
    id:"history-match", title:"借阅台排班", scope:null, scopeLabel:"普通问答", archived:false,
    draft:"未发送的排班调整", revision:1, createdAt:"2026-10-12T00:00:00Z",
    updatedAt:"2026-10-12T00:00:00Z", activeLeafId:null, turns:[],
  };
  const newest = {...earlier,id:"latest-chat",title:"另一个新会话",draft:"另一个草稿"};
  overrides.set("quick_search_history",()=>[{...earlier,general:true}]);
  overrides.set("assistant_list",(args)=>args.general?[newest,earlier].map(r=>({...r,turnCount:0})):[]);
  overrides.set("assistant_get",(args)=>args.conversationId===earlier.id?earlier:newest);
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button",{name:"搜索与继续"}));
  const dialog=await screen.findByRole("dialog",{name:"搜索与继续"});
  fireEvent.click(within(dialog).getByRole("button",{name:"会话历史"}));
  const field=within(dialog).getByRole("combobox",{name:"查找会话或提问"});
  fireEvent.change(field,{target:{value:"借阅"}});
  fireEvent.click(await within(dialog).findByRole("option",{name:"会话 · 借阅台排班"}));
  const composer=await readyComposer("向 AI 提问");
  await waitFor(()=>expect(composer.value).toBe(earlier.draft));
  expect(calls("assistant_get").at(-1)?.[1]).toMatchObject({conversationId:earlier.id,general:true});
  expect(calls("assistant_ask")).toHaveLength(0);
});

test("catalog first setup returns to the draft and requests permission before sending document contents", async () => {
  const {webcrypto}=await import("node:crypto");
  vi.stubGlobal("crypto",webcrypto);
  try {
    const {modelReference}=await import("./modelCatalog");
    const service={id:"synthetic-service", name:"本地模型测试",address:"https://test.example/v1",enabled:true,hasKey:false,models:[{id:"sample-chat",uses:["chat" as const],reference:""}]};
    service.models[0].reference=await modelReference(service,"sample-chat");
    const disabled={...settings,modelCatalog:{revision:0,defaults:{},services:[service]}};
    overrides.set("bootstrap",()=>({settings:disabled,lastWorkspace:null}));
    overrides.set("model_catalog_save",()=>({...disabled,chat:{...settings.chat,baseUrl:service.address,model:"sample-chat",enabled:true},modelCatalog:{...disabled.modelCatalog,revision:1,defaults:{chat:service.models[0].reference}}}));
    await boot();await openDocument("a.md");
    fireEvent.click(screen.getByRole("button",{name:"问这篇文档"}));
    const composer=await readyComposer("向当前文档提问");
    fireEvent.change(composer,{target:{value:"这篇资料讲了什么？"}});
    const send=()=>fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
    send();
    const dialog=await screen.findByRole("dialog",{name:"模型服务"});
    expect(calls("model_catalog_probe")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button",{name:"保存并返回对话"}));
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"模型服务"})).toBeNull());
    expect(composer.value).toBe("这篇资料讲了什么？");
    expect(calls("assistant_ask")).toHaveLength(0);
    expect(calls("model_catalog_probe")).toHaveLength(0);
    api.confirm.mockResolvedValueOnce(false);send();
    await waitFor(()=>expect(api.confirm.mock.calls.some(c=>String(c[0]).includes(service.address))).toBe(true));
    expect(String(api.confirm.mock.calls.at(-1)?.[0])).toContain("a.md");
    expect(calls("assistant_ask")).toHaveLength(0);
    api.confirm.mockResolvedValueOnce(true);send();
    await waitFor(()=>expect(calls("assistant_ask")).toHaveLength(1));
    expect(calls("assistant_ask")[0][1]).toMatchObject({memoryOptions:{model:service.models[0].reference}});
  } finally {vi.unstubAllGlobals();}
});

test("regeneration keeps the source model, reviews a different receiver and confirms migrated alternatives", async () => {
  const services = ["space","global"].map(name => ({
    id:name, name, enabled:true, hasKey:false, address:`https://${name}.example/v1`,
    models:[{id:"same-model",uses:["chat" as const],reference:`ink:model:${name}.test`}]
  }));
  const [space, global] = services;
  const configured = {...settings, chat:{...settings.chat,enabled:true,model:"same-model",baseUrl:global.address},
    modelCatalog:{revision:1,services,defaults:{chat:global.models[0].reference}}};
  const {defaults} = await import("./knowledge/SpaceRules");
  overrides.set("bootstrap",()=>({settings:configured,lastWorkspace:null}));
  overrides.set("space_answer_rules",()=>({revision:1,rules:{...defaults,model:space.models[0].reference}}));
  overrides.set("ask_question",()=>syntheticAnswer);
  await boot();await openDocument("a.md");
  fireEvent.click(screen.getByRole("button",{name:"问这篇文档"}));
  const input = await readyComposer("向当前文档提问");
  fireEvent.change(input,{target:{value:"资料的范围？"}});
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await screen.findByRole("heading",{name:"季度分析"});
  expect(calls("assistant_ask")[0][1]).toMatchObject({memoryOptions:{model:space.models[0].reference}});
  expect(api.confirm.mock.calls.some(c=>String(c[0]).includes(space.address))).toBe(true);
  fireEvent.click(screen.getByRole("button",{name:"更多回答操作"}));
  const switcher = screen.getByRole("combobox",{name:"改用其他模型重答"});
  expect(within(switcher).queryByRole("option",{name:"space · same-model"})).toBeNull();
  api.confirm.mockResolvedValueOnce(false);
  fireEvent.change(switcher,{target:{value:global.models[0].reference}});
  await waitFor(()=>expect(String(api.confirm.mock.calls.at(-1)?.[0])).toContain(global.address));
  expect(calls("assistant_ask")).toHaveLength(1);
  api.confirm.mockResolvedValueOnce(true);
  fireEvent.change(switcher,{target:{value:global.models[0].reference}});
  await waitFor(()=>expect(calls("assistant_ask")).toHaveLength(2));
  expect(calls("assistant_ask")[1][1]).toMatchObject({regenerateTurnId:mockConversation.turns[0].id,memoryOptions:{retryModel:global.models[0].reference}});
  await waitFor(()=>expect(screen.queryByRole("button",{name:"停止生成"})).toBeNull());
  // Older candidates contain the display model only. A match by name is ambiguous across these accounts.
  delete mockConversation.turns.at(-1).candidates[0].modelReference;
  const first = screen.getAllByRole("button",{name:"更多回答操作"})[0];
  if (first.getAttribute("aria-expanded")!=="true") fireEvent.click(first);
  api.confirm.mockResolvedValueOnce(false);
  fireEvent.click(screen.getAllByRole("button",{name:"重新生成"})[0]);
  await waitFor(()=>expect(String(api.confirm.mock.calls.at(-1)?.[0])).toContain("旧回答未记录原服务地址"));
  expect(calls("assistant_ask")).toHaveLength(2);
});

test("an unbound reading request keeps its draft and lets the user attach the open document before sending", async () => {
  enableTestChat();
  overrides.set("question_needs_document", ({question}) => question === "总结下这篇文档");
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", {name: "AI 助手"}));
  const composer = await readyComposer("向 AI 提问");
  fireEvent.change(composer, {target: {value: "总结下这篇文档"}});
  fireEvent.click(screen.getByRole("button", {name: "发送问题"}));
  const attach = await screen.findByRole("button", {name: "添加当前文档 · a.md"});
  expect(composer.value).toBe("总结下这篇文档");
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(attach);
  fireEvent.click(screen.getByRole("button", {name: "完成选择"}));
  expect(screen.getByRole("button", {name: "p1 · 1 篇"})).toBeTruthy();
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", {name: "发送问题"}));
  await waitFor(() => expect(calls("assistant_ask")[0]?.[1]).toMatchObject({
    question: "总结下这篇文档", sources: {projectId: "p1", documentIds: ["a.md"]},
  }));
});

test("an image follow-up in the chat composer opens its own saved reference before any model call", async () => {
  enableTestChat();
  const saved = { ...libraryDoc("配图.png.md"), id:"pict", projectId:"p1", title:"配图.png.md", status:"ready" };
  overrides.set("image_generation_conversation", () => [saved]);
  overrides.set("image_generation_settings", () => ({config:{model:"test-paint",baseUrl:"https://paint.invalid",useChatKey:false}}));
  overrides.set("assistant_image_preview", () => ({url:"data:image/png;base64,AA", hash:"preview-digest"}));
  overrides.set("library_layout", () => ({folders:[],locations:{}}));
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"AI 助手"}));
  const composer = await readyComposer("向 AI 提问");
  fireEvent.change(composer, {target:{value:"沿用上张图，只换背景"}});
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  const image = await screen.findByRole("dialog",{name:"生成图片"});
  expect((within(image).getByLabelText("修改要求") as HTMLTextAreaElement).value).toBe("只换背景");
  await waitFor(() => expect(calls("assistant_image_preview").at(-1)?.[1]).toMatchObject({projectId:"p1",documentId:"pict"}));
  expect(calls("assistant_ask")).toHaveLength(0);
  expect(calls("image_generation_preview")).toHaveLength(0);
});

test("document scope resets after one turn and reuses the restriction only on request", async () => {
  overrides.set("bootstrap", () => ({
    settings: {...settings, chat: {...settings.chat, enabled: true, model: "fixture"}},
    lastWorkspace: null,
  }));
  overrides.set("ask_question", () => syntheticAnswer);
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", {name:"问这篇文档"}));
  const composer = await readyComposer("向当前文档提问");
  const scope = () => screen.getByRole("combobox", {name:"本轮资料范围"}) as HTMLSelectElement;
  fireEvent.change(scope(), {target:{value:"grounded"}});
  fireEvent.change(composer, {target:{value:"据本文总结重点"}});
  fireEvent.click(screen.getByRole("button", {name:"发送问题"}));
  await screen.findByText("下一问恢复自动");
  expect(scope().value).toBe("auto");
  fireEvent.click(screen.getByRole("button", {name:"沿用只看本文"}));
  expect(scope().value).toBe("grounded");
  expect(screen.queryByText("下一问恢复自动")).toBeNull();
  fireEvent.change(composer, {target:{value:"再说一遍"}});
  fireEvent.click(screen.getByRole("button", {name:"发送问题"}));
  await waitFor(() => expect(calls("assistant_ask")[1]?.[1]).toMatchObject({
    memoryOptions:{readingMode:"grounded"},
  }));
});

test.each(["查属性 活动编号", "/property Event ID"])(
  "a space property query skips model setup without credentials: %s", async (question) => {
    overrides.set("ask_question", () => syntheticAnswer);
    await boot();
    await openDetailedSearch();
    fireEvent.click(screen.getByRole("button", { name: "问答" }));
    const composer = await readyComposer("向当前空间提问");
    fireEvent.change(composer, { target: { value: question } });
    fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
    await waitFor(() => expect(calls("assistant_ask")[0]?.[1]).toMatchObject({
      question, webAccess: "local-only",
    }));
    expect(calls("local_version_question")).toHaveLength(0);
    expect(screen.queryByRole("dialog", { name: "模型设置" })).toBeNull();
  },
);

test("a standalone chat can check a selected space's properties offline", async () => {
  overrides.set("ask_question", () => syntheticAnswer);
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
  const input = await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
  fireEvent.change(screen.getByRole("combobox", { name: "知识空间" }), { target: { value: "p1" } });
  fireEvent.click(screen.getByRole("button", { name: "使用整个空间" }));
  fireEvent.click(screen.getByRole("button", { name: "完成选择" }));
  fireEvent.change(input, { target: { value: "/property Event ID" } });
  expect(screen.getByText("本机查属性 · 不调用模型")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await waitFor(() => expect(calls("assistant_ask")[0]?.[1]).toMatchObject({
    question: "/property Event ID", webAccess: "local-only", sources: { projectId: "p1" },
  }));
});

test("a named exclusion leaves a reviewable one-file draft and local search sends only that scope", async () => {
  overrides.set("ask_question", () => syntheticAnswer);
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"AI 助手"}));
  const input = await readyComposer("向 AI 提问");
  fireEvent.click(screen.getByRole("button", {name:"添加资料"}));
  fireEvent.change(screen.getByRole("combobox",{name:"知识空间"}), {target:{value:"p1"}});
  for (const name of ["a.md", "b.md"]) fireEvent.click(screen.getByRole("checkbox",{name}));
  fireEvent.click(screen.getByRole("button",{name:"完成选择"}));
  fireEvent.change(input, {target:{value:"不要读取《a》，A-017"}});
  fireEvent.click(screen.getByRole("button",{name:/移除并修改问题/}));
  expect(input.value).toBe("A-017");
  expect(screen.queryByRole("button",{name:"移除本轮文档 a.md"})).toBeNull();
  expect(screen.getByRole("button",{name:"移除本轮文档 b.md"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"查原文"}));
  expect(input.value).toBe("精确查找 A-017");
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await waitFor(() => expect(calls("assistant_ask")).toHaveLength(1));
  expect(calls("assistant_ask")[0][1]).toMatchObject({
    question:"精确查找 A-017", webAccess:"local-only", sources: {projectId:"p1",documentIds:["b.md"]},
  });
});

test("a second edit during the final navigation save is written against the new hash", async () => {
  await boot();
  await openDocument("a.md");
  const read = deferred<FileData>();
  const saving = deferred<{ hash: string }>();
  overrides.set("read_file", () => read.promise);
  overrides.set("save_file", () => saving.promise);
  fireEvent.click(screen.getByRole("button", { name: "打开 b.md" }));
  await waitFor(() => expect(calls("read_file")).toHaveLength(2));
  const editor = screen.getByLabelText("测试正文");
  fireEvent.change(editor, { target: { value: "读取时输入" } });
  await act(async () => read.resolve(disk.get("b.md")!));
  expect(calls("save_file")).toHaveLength(1);
  fireEvent.change(editor, { target: { value: "保存时又输入" } });
  overrides.delete("save_file");
  overrides.delete("read_file");
  await act(async () => saving.resolve({ hash: "first-save" }));
  expect(calls("save_file")[1]?.[1]).toMatchObject({
    path: "a.md", content: "保存时又输入", expectedHash: "first-save",
    workspaceRoot: workspace("p1").root,
  });
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe("正文 b.md");
  await openDocument("a.md");
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe("保存时又输入");
});

test("the old editor is inert for the entire native workspace switch and unlocks on failure", async () => {
  await boot();
  await openDocument("a.md");
  const editor = screen.getByLabelText("测试正文");
  fireEvent.change(editor, { target: { value: "空间切换前的修改" } });
  const opening = deferred<void>();
  overrides.set("open_library", async () => {
    await opening.promise;
    throw Error("空间不可用");
  });
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await waitFor(() => expect(calls("open_library").at(-1)?.[1]).toMatchObject({ projectId: "p2" }));
  expect(editor.closest("[inert]")).not.toBeNull();
  expect(calls("save_file").at(-1)?.[1]).toMatchObject({
    path: "a.md", content: "空间切换前的修改", workspaceRoot: workspace("p1").root,
  });
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(calls("cancel_app_quit")).toHaveLength(1);
  expect(calls("quit_app")).toHaveLength(0);
  await act(async () => opening.resolve());
  expect(editor.closest("[inert]")).toBeNull();
  fireEvent.change(editor, { target: { value: "切换失败后仍能编辑" } });
  await openDocument("b.md");
  expect(disk.get("a.md")?.content).toBe("切换失败后仍能编辑");
});

test("an active composition prevents navigation and native quit until text is committed", async () => {
  await boot();
  await openDocument("a.md");
  const editor = screen.getByLabelText("测试正文");
  fireEvent.compositionStart(editor);
  fireEvent.click(screen.getByRole("button", { name: "打开 b.md" }));
  fireEvent.click(screen.getByRole("button", { name: "项目 p2" }));
  await act(async () => { await api.events.get("request-quit")?.({}); });
  expect(calls("cancel_app_quit")).toHaveLength(1);
  expect(calls("quit_app")).toHaveLength(0);
  expect(calls("read_file")).toHaveLength(1);
  expect(calls("open_library").some(([, args]) => args.projectId === "p2")).toBe(false);
  fireEvent.compositionEnd(editor);
  fireEvent.change(editor, { target: { value: "选字完成" } });
  fireEvent.keyUp(editor, { key: "Enter" });
  await openDocument("b.md");
  expect(disk.get("a.md")?.content).toBe("选字完成");
});

test("undo during an outstanding draft write clears only the matching draft before leaving", async () => {
  await boot();
  await openDocument("a.md");
  const writing = deferred<void>();
  overrides.set("save_draft", () => writing.promise);
  const editor = screen.getByLabelText("测试正文");
  fireEvent.change(editor, { target: { value: "撤销的内容" } });
  await waitFor(() => expect(calls("save_draft")).toHaveLength(1));
  fireEvent.change(editor, { target: { value: "正文 a.md" } });
  fireEvent.click(screen.getByRole("button", { name: "打开 b.md" }));
  expect(calls("discard_draft")).toHaveLength(0);
  await act(async () => writing.resolve());
  expect(calls("discard_draft")).toHaveLength(1);
  expect(calls("discard_draft")[0][1]).toEqual({
    path: "a.md", workspaceRoot: workspace("p1").root,
    expected: { content: "撤销的内容", baseHash: "hash-a.md" },
  });
  expect(calls("save_file")).toHaveLength(0);
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe("正文 b.md");
});

test("a declined recovery is never discarded by an unrelated clean flush", async () => {
  await boot();
  disk.set("a.md", { ...file("a.md"), draft: { content: "历史草稿", baseHash: "hash-a.md" } });
  api.confirm.mockResolvedValueOnce(false);
  fireEvent.click(screen.getByRole("button", {name:"打开 a.md"}));
  expect((await screen.findByLabelText("磁盘版本预览") as HTMLTextAreaElement).readOnly).toBe(true);
  await openDocument("b.md");
  expect(calls("discard_draft")).toHaveLength(0);
  expect(calls("save_draft")).toHaveLength(0);
});

test("a failed quit draft unlocks the same editor and keeps the latest input", async () => {
  await boot();
  await openDocument("a.md");
  const editor = screen.getByLabelText("测试正文");
  const wait = deferred<void>();
  overrides.set("save_draft", async () => {
    await wait.promise;
    throw Error("草稿写入失败");
  });
  fireEvent.change(editor, { target: { value: "退出前的未保存文字" } });
  let quit: Promise<void> | void;
  act(() => { quit = api.events.get("request-quit")?.({}); });
  await waitFor(() => expect(calls("save_draft")).toHaveLength(1));
  expect(editor.closest("[inert]")).not.toBeNull();
  await act(async () => {
    wait.resolve();
    await quit;
  });
  expect(calls("quit_app")).toHaveLength(0);
  expect(calls("cancel_app_quit")).toHaveLength(1);
  expect(editor.closest("[inert]")).toBeNull();
  expect((editor as HTMLTextAreaElement).value).toBe("退出前的未保存文字");
});

test.each(["direct", "namesake", "revoked", "changed", "wrong-project"])(
  "standalone graph citations stay in the original turn's space (%s)",
  async scenario => {
    enableTestChat();
    const hash = "a".repeat(64);
    disk.set("c.md", {
      ...file("c.md", "# 人物：许青\n任职于：白鹭社"),
      hash: scenario === "changed" ? "b".repeat(64) : hash,
    });
    const source = {
      id: -2000000, documentId: "c.md", path: "c.md", title: "c.md", matchKind: "graph",
      heading: "", startLine: 2, endLine: 2, hash, text: "任职于：白鹭社", score: 1, evidence: true,
    };
    const answer = {
      ...syntheticAnswer, scope: null, text: "## 核对图谱\n\n见原文 [1]。",
      retrievalMode: "graph", sources: [source],
    };
    overrides.set("ask_question", () => scenario === "namesake" ? {
      ...answer, finishReason: "no_evidence", sources: [],
      trace: { route: "local", steps: [], unread: [], graphRevision: "revision" },
    } : answer);
    overrides.set("graph_resolve_chat", ({ choice }) => choice ? { answer } : {
      choices: [{ key: "pick", name: "许青", kind: "人物", title: "c.md",
        quote: source.text, line: 2, date: "", relevant: true }],
    });
    overrides.set("graph_check_citation", () => scenario !== "revoked");
    await boot();
    fireEvent.click(screen.getByRole("button", { name: "AI 助手" }));
    const composer = await readyComposer("向 AI 提问");
    fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
    fireEvent.change(screen.getByRole("combobox", { name: "知识空间" }), {
      target: { value: scenario === "wrong-project" ? "p1" : "p2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "使用整个空间" }));
    fireEvent.click(screen.getByRole("button", { name: "完成选择" }));
    fireEvent.change(composer, { target: { value: "许青任职于哪里？" } });
    fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
    await screen.findByRole("heading", { name: "核对图谱" });
    if (scenario === "namesake") {
      fireEvent.click(await screen.findByRole("radio", { name: /许青/ }));
      fireEvent.click(screen.getByRole("button", { name: "仅用于本次查询" }));
      fireEvent.click(await screen.findByRole("button", { name: /任职于：白鹭社/ }));
    } else {
      fireEvent.click(screen.getByTitle(/查看来源 1/));
    }
    const preview = await screen.findByRole("complementary", { name: "本轮来源预览" });
    const open = within(preview).getByRole("button", { name: "打开原文并核对版本" });
    if (scenario === "wrong-project") {
      expect((open as HTMLButtonElement).disabled).toBe(true);
      expect(calls("graph_check_citation")).toHaveLength(0);
      return;
    }
    fireEvent.click(open);
    await waitFor(() => expect(calls("graph_check_citation")[0]?.[1]).toEqual({
      citation: { projectId: "p2", documentId: "c.md", path: "c.md", hash, line: 2, quote: source.text },
    }));
    if (scenario === "revoked" || scenario === "changed") {
      await screen.findByText("图谱或原文已变化，请重新提问。");
      expect(screen.queryByTestId("opened-path")).toBeNull();
      if (scenario === "revoked") {
        expect(calls("open_library").some(([, args]) => args.projectId === "p2")).toBe(false);
        expect(calls("read_file").some(([, args]) => args.path === "c.md")).toBe(false);
      }
      return;
    }
    expect((await screen.findByTestId("opened-path")).textContent?.trim()).toBe("c.md:2");
    expect(calls("open_library").at(-1)?.[1]).toEqual({ projectId: "p2" });
    expect(calls("graph_check_citation")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "返回本轮问答" }));
    await screen.findByRole("complementary", { name: "本轮来源预览" });
    expect(calls("ask_question")).toHaveLength(1);
  },
);

test("a decision stays out of drafts and goes only to the reviewed model for one space question",async()=>{
  const address="https://models.fixture.invalid/v1";
  overrides.set("bootstrap",()=>({settings:{...settings,chat:{...settings.chat,enabled:true,model:"test-model",baseUrl:address}},lastWorkspace:null}));
  overrides.set("ask_question",()=>({...syntheticAnswer,scope:null}));
  overrides.set("decision_choices",()=>[{id:"d",revision:2,digest:"approved",at:300000,sources:2,
    preview:{question:"纸样",decision:"两轮试印",reason:"成本低",counter:"耐光性差",pending:"交付日期"}}]);
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button",{name:"切换知识侧栏"}));
  fireEvent.click(screen.getByRole("button",{name:"问答"}));
  fireEvent.change(screen.getByLabelText("资料范围"),{target:{value:"workspace"}});
  const composer=await readyComposer("向当前空间提问");
  fireEvent.click(screen.getByLabelText("更多选项"));
  fireEvent.click(await screen.findByText("选用上次决定"));
  fireEvent.click(await screen.findByText("两轮试印"));
  expect(screen.getByText("耐光性差")).toBeTruthy();
  fireEvent.click(screen.getByText("仅本轮使用"));
  fireEvent.change(composer,{target:{value:"请核对试印成本"}});
  api.confirm.mockResolvedValueOnce(false);
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await waitFor(()=>expect(api.confirm.mock.calls.at(-1)?.[0]).toContain("本轮决定摘录"));
  expect(calls("assistant_ask")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await waitFor(()=>expect(calls("assistant_ask")).toHaveLength(1));
  expect(calls("assistant_ask")[0][1].memoryOptions.decision).toEqual({project:"p1",id:"d",revision:2,digest:"approved",model:"test-model",address});
  expect(JSON.stringify(api.invoke.mock.calls)).not.toContain("耐光性差");
  expect(screen.queryByText("本轮决定")).toBeNull();
  await waitFor(()=>expect(composer.value).toBe(""));
  fireEvent.change(composer,{target:{value:"请再核对一次"}});
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await waitFor(()=>expect(calls("assistant_ask")).toHaveLength(2));
  expect(calls("assistant_ask")[1][1].memoryOptions.decision).toBeUndefined();
});

test.each(["list_files","read_file"])("quick note retry after %s fails never creates a second note",async failure=>{
  await boot();
  const note=libraryDoc("回执.md");
  overrides.set("library_create_document",({content})=>{
    disk.set(note.path,file(note.path,content));
    return note;
  });
  overrides.set("library_list",()=>({...view,documents:[...view.documents,note]}));
  overrides.set(failure,()=>Promise.reject("temporary failure"));
  fireEvent.click(screen.getByRole("button",{name:"快记"}));
  fireEvent.change(await screen.findByLabelText("快记正文"),{target:{value:"回执"}});
  fireEvent.click(screen.getByRole("button",{name:"保存并打开"}));
  const retry=await screen.findByRole("button",{name:failure==="list_files"?"重新刷新":"重新打开"});
  expect(calls("library_create_document")).toHaveLength(1);
  overrides.delete(failure);
  fireEvent.click(retry);
  await waitFor(()=>expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toContain("回执"));
  expect(calls("library_create_document")).toHaveLength(1);
});

test("the desk suspends a live editor and restores focus without a second read",async()=>{
  await boot(); await openDocument("a.md");
  const input=screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  input.focus();input.setSelectionRange(1,3);
  const last=localStorage.getItem("inkstone:last-work-location");
  fireEvent.click(screen.getByRole("button",{name:"回到书桌"}));
  fireEvent.click(await screen.findByRole("button",{name:"继续上次"}));
  await waitFor(()=>expect(document.activeElement).toBe(input));
  expect([input.selectionStart,input.selectionEnd]).toEqual([1,3]);
  expect(calls("read_file")).toHaveLength(1);
  expect(localStorage.getItem("inkstone:last-work-location")).toBe(last);
});


test("reading notes round trip via the document toolbar while position history is disabled",async()=>{
  const {webcrypto}=await import("node:crypto");
  vi.stubGlobal("crypto",webcrypto);
  localStorage.setItem("inkstone:positions-disabled","1");
  const original={...libraryDoc("行程.md"),id:"12345678-1111-2222-3333-444444444444"};
  const note={...libraryDoc("读书笔记.md"),id:"12345678-1111-2222-3333-555555555555"};
  const hash="a".repeat(64);
  disk.set(original.path,{...file(original.path,"# 海边\n\n傍晚去灯塔。"), hash});
  const documents=[...view.documents,original];
  overrides.set("library_list",()=>({...view,documents:[...documents]}));
  overrides.set("library_answer_source",({documentId})=>documentId===original.id ?
    {document:original,hash,archived:false,lines:3}:null);
  overrides.set("library_create_document",({content})=>{
    disk.set(note.path,{...file(note.path,content),hash:"b".repeat(64)});
    documents.push(note);
    return note;
  });
  await boot();
  await openDocument(original.path);
  const editor = screen.getByLabelText("测试正文") as HTMLTextAreaElement;
  fireEvent.click(screen.getByRole("button",{name:"文件操作"}));
  fireEvent.click(await screen.findByRole("menuitem",{name:"记下想法"}));
  await screen.findByText(/先在正文中选中一段文字/);
  editor.focus();
  editor.setSelectionRange(editor.value.indexOf("傍晚"),editor.value.length);
  fireEvent.select(editor);
  const toolbar=await screen.findByRole("button",{name:"记下想法"});
  expect(screen.getByRole("button",{name:"问选区"})).toBeTruthy();
  fireEvent.mouseDown(toolbar);
  fireEvent.mouseUp(toolbar);
  fireEvent.click(toolbar);
  const dialog=await screen.findByRole("dialog",{name:"记下想法"});
  const thought=within(dialog).getByRole("textbox",{name:/想法/});
  expect(document.activeElement).toBe(thought);
  fireEvent.change(thought,{target:{value:"提前到达"}});
  fireEvent.compositionStart(thought);
  fireEvent.keyDown(thought,{metaKey:true,key:"Enter",isComposing:true});
  fireEvent.compositionEnd(thought);
  fireEvent.keyUp(thought,{metaKey:true,key:"Enter"});
  expect(calls("library_create_document")).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole("button",{name:"保存读书笔记"}));
  fireEvent.click(await screen.findByRole("button",{name:"打开笔记"}));
  await waitFor(()=>expect(screen.getByTestId("opened-path").textContent).toBe(note.path+":"));
  expect(disk.get(note.path)?.content).toContain("摘自《行程.md》 ／ 海边");
  expect(disk.get(note.path)?.content).toContain("提前到达");
  fireEvent.click(await screen.findByRole("button",{name:"回到原文"}));
  await waitFor(()=>expect(screen.getByTestId("opened-path").textContent).toBe(original.path+":3"));
  expect(localStorage.getItem("inkstone:positions-disabled")).toBe("1");
  expect(localStorage.getItem("inkstone:session:/library/p1")).toBeNull();
  expect(calls("ask_question")).toHaveLength(0);
  expect(calls("library_create_document")).toHaveLength(1);
});

test.each([false, true])(
  "review460: automatic chat respects the displayed space web permission (allowWeb=%s)",
  async (allowWeb) => {
    const { defaults } = await import("./knowledge/SpaceRules");
    enableTestChat("https://testing.invalid/v1");
    overrides.set("space_answer_rules", () => ({
      revision: 1, rules: { ...defaults, readingMode: "auto", allowWeb },
    }));
    // This exact request is a self-contained Summary in document_reading.rs.
    // Isolate the frontend's conversion of that native preview to assistant_ask.
    const question = "概括最新新闻。";
    overrides.set("preview_question_scope", () => "chat");
    overrides.set("ask_question", () => syntheticAnswer);
    await boot();
    await openDocument("a.md");
    fireEvent.click(screen.getByRole("button", { name: "问这篇文档" }));
    const input = await readyComposer("向当前文档提问");
    fireEvent.change(input, { target: { value: question } });
    const toggle = screen.getByRole<HTMLInputElement>("checkbox", { name: "按需搜索网页" });
    await waitFor(() => expect(toggle.disabled).toBe(!allowWeb));
    expect(toggle.checked).toBe(allowWeb);
    fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
    await waitFor(() => expect(calls("assistant_ask")).toHaveLength(1));
    expect(calls("preview_question_scope").at(-1)?.[1]).toMatchObject({ scope: "a.md", question });
    const request = calls("assistant_ask")[0][1];
    expect(request).toMatchObject({ question, memoryOptions: { readingMode: "general" } });
    expect(request.general).not.toBe(true);
    expect({
      allowWeb, readingMode: request.memoryOptions.readingMode, webAccess: request.webAccess,
    }).toEqual({
      allowWeb, readingMode: "general",
      webAccess: allowWeb ? undefined : "local-only",
    });
    await screen.findByRole("heading", { name: "季度分析" });
    fireEvent.click(screen.getByRole("button", { name: "更多回答操作" }));
    fireEvent.click(screen.getByRole("button", { name: "重新生成" }));
    await waitFor(() => expect(calls("assistant_ask")).toHaveLength(2));
    const retry = calls("assistant_ask")[1][1];
    expect(retry.regenerateTurnId).toBeTruthy();
    expect(retry.webAccess).toBe(allowWeb ? undefined : "local-only");
  },
);

test("review460: unresolved space permission stays closed even in explicit source-free chat", async () => {
  enableTestChat("https://testing.invalid/v1");
  overrides.set("space_answer_rules", () => undefined);
  overrides.set("ask_question", () => syntheticAnswer);
  await boot();
  await openDocument("a.md");
  fireEvent.click(screen.getByRole("button", { name: "问这篇文档" }));
  const input = await readyComposer("向当前文档提问");
  fireEvent.change(screen.getByRole("combobox", { name: "本轮资料范围" }), { target: { value: "general" } });
  fireEvent.change(input, { target: { value: "概括最新新闻。" } });
  const web = screen.getByRole<HTMLInputElement>("checkbox", { name: "按需搜索网页" });
  expect(web.disabled).toBe(true);
  expect(web.checked).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "发送问题" }));
  await waitFor(() => expect(calls("assistant_ask")[0]?.[1]).toMatchObject({
    webAccess: "local-only", memoryOptions: { readingMode: "general" },
  }));
});

// All data here is synthetic. No Tauri command reaches a real library.
test("recovery audit: viewing disk then typing must preserve the declined recovery draft", async () => {
  const path = "a.md";
  const original = { content: "历史草稿 A", baseHash: "hash-a.md" };
  const next = "在磁盘版上独立编辑 B";
  disk.set(path, { ...file(path, "磁盘正文"), draft: { ...original } });
  const writes: { previous: string | undefined; incoming: string; baseHash: string }[] = [];
  // Mirror src-tauri/src/documents.rs::draft: the same root and path
  // share one slot and a write replaces that slot atomically.
  overrides.set("save_draft", ({ path, content, baseHash }) => {
    const old = disk.get(path)!;
    writes.push({ previous: old.draft?.content, incoming: content, baseHash });
    disk.set(path, { ...old, draft: { content, baseHash } });
  });
  api.confirm.mockResolvedValue(false);
  await boot();
  fireEvent.click(screen.getByRole("button", { name:"打开 a.md" }));
  const editor = await screen.findByLabelText("磁盘版本预览") as HTMLTextAreaElement;
  expect(editor.readOnly).toBe(true);
  expect(editor.value).toBe("磁盘正文");
  expect(screen.queryByLabelText("测试正文")).toBeNull();
  expect(api.confirm).toHaveBeenCalledWith(expect.any(String),
    expect.objectContaining({ cancelLabel: "查看磁盘版本" }));
  expect(disk.get(path)?.draft).toEqual(original);
  fireEvent.paste(editor, {clipboardData:{getData:()=>next}});
  fireEvent.change(editor, { target: { value: next } });
  fireEvent.click(screen.getByRole("button",{name:"旧草稿"}));
  expect((screen.getByLabelText("旧草稿预览") as HTMLTextAreaElement).value).toBe(original.content);
  fireEvent.click(screen.getByRole("button",{name:"磁盘版本"}));
  expect((screen.getByLabelText("磁盘版本预览") as HTMLTextAreaElement).value).toBe("磁盘正文");
  // Trigger the 400 ms recovery autosave before the 1400 ms document save.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 650)); });
  expect(writes).toEqual([]);
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(calls("save_file")).toHaveLength(0);
  expect(disk.get(path)?.draft).toEqual(original);
});

test("recovery audit: failed quick-note storage must guard native quit just like Escape", async () => {
  await boot();
  const originalSet = Storage.prototype.setItem;
  const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, key: string, value: string) {
    if (key.startsWith("inkstone:quick-note:")) throw new DOMException("Synthetic quota", "QuotaExceededError");
    return originalSet.call(this, key, value);
  });
  try {
    api.confirm.mockResolvedValue(false);
    fireEvent.click(screen.getByRole("button", { name: "快记" }));
    const input = await screen.findByLabelText("快记正文") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "仅存在内存中的快记 C" } });
    await screen.findByText("本机无法暂存草稿，请先保存。");
    await act(async () => { fireEvent.keyDown(input, { key: "Escape" }); });
    expect(api.confirm).toHaveBeenCalledTimes(1);
    expect(input.isConnected).toBe(true);
    await waitFor(()=>expect(document.activeElement).toBe(input));
    input.setSelectionRange(2,6);
    input.scrollTop=43;
    api.confirm.mockClear();
    const quit = api.events.get("request-quit");
    expect(quit).toBeTypeOf("function");
    await act(async () => { await quit!({}); });
    expect(api.confirm).toHaveBeenCalledTimes(1);
    await waitFor(()=>expect(document.activeElement).toBe(input));
    expect([input.selectionStart,input.selectionEnd,input.scrollTop]).toEqual([2,6,43]);
    expect(calls("quit_app")).toHaveLength(0);
    expect(calls("cancel_app_quit")).toHaveLength(1);
    expect(input.value).toBe("仅存在内存中的快记 C");
  } finally { spy.mockRestore(); }
});

test("recovery audit: cancelling My documents from a suspended conflict must keep the desk", async () => {
  disk.set("a.md", { ...file("a.md", "外部变更版"), draft: { content: "旧版草稿 D", baseHash: "older" } });
  api.confirm.mockResolvedValueOnce(true).mockResolvedValue(false);
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "打开 a.md" }));
  await waitFor(() => expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe("旧版草稿 D"));
  fireEvent.click(screen.getByRole("button", { name: "回到书桌" }));
  const desk = await screen.findByRole("main", { name: "书桌" });
  await act(async () => {
    fireEvent.click(within(desk).getByRole("button", { name: "我的文档" }));
  });
  expect(api.confirm).toHaveBeenLastCalledWith(expect.any(String),
    expect.objectContaining({ title: "保留草稿并继续？" }));
  expect((screen.getByLabelText("测试正文") as HTMLTextAreaElement).value).toBe("旧版草稿 D");
  expect(desk.isConnected).toBe(true);
});

test("recovery audit: copy failure keeps both versions and retrying cleanup never creates another copy", async () => {
  const path = "a.md", note = libraryDoc("旧稿副本.md");
  const original = { content:"历史草稿 A", baseHash:"hash-a.md" };
  disk.set(path, { ...file(path, "磁盘正文"), draft:original });
  api.confirm.mockResolvedValue(false);
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"打开 a.md"}));
  const copy = await screen.findByRole<HTMLButtonElement>("button",{name:"另存旧稿后编辑"});
  overrides.set("library_create_document",()=>Promise.reject("写入失败"));
  await act(async()=>{fireEvent.click(copy)});
  expect(calls("discard_draft")).toHaveLength(0);
  expect(screen.queryByLabelText("测试正文")).toBeNull();
  expect(disk.get(path)?.draft).toEqual(original);
  overrides.set("library_create_document",({content})=>{
    disk.set(note.path,file(note.path,content));
    return note;
  });
  overrides.set("discard_draft",()=>Promise.reject("DRAFT_CHANGED:synthetic failure"));
  fireEvent.click(copy);
  const retry = await screen.findByRole<HTMLButtonElement>("button",{name:"继续处理"});
  await waitFor(()=>expect(retry.disabled).toBe(false));
  expect(disk.get(note.path)?.content).toBe(original.content);
  expect(screen.queryByLabelText("测试正文")).toBeNull();
  expect(calls("discard_draft")[0][1]).toMatchObject({path,expected:original});
  overrides.set("discard_draft",()=>{disk.set(path,file(path,"磁盘正文"))});
  fireEvent.click(retry);
  const input = await screen.findByLabelText<HTMLTextAreaElement>("测试正文");
  expect(input.value).toBe("磁盘正文");
  expect(calls("library_create_document")).toHaveLength(2);
  expect(calls("library_create_document").at(-1)?.[1]).toMatchObject({copyFrom:path,content:original.content});
  fireEvent.change(input,{target:{value:"新的正文 B"}});
  fireEvent.click(screen.getByRole("button",{name:"保存文件"}));
  await waitFor(()=>expect(disk.get(path)?.content).toBe("新的正文 B"));
  expect(calls("save_draft").at(-1)?.[1]).toMatchObject({expected:null});
  expect(disk.get(note.path)?.content).toBe(original.content);
});

test("recovery audit: a stale draft slot cannot be bypassed by saving the file", async () => {
  await boot();
  await openDocument("a.md");
  const input = screen.getByLabelText<HTMLTextAreaElement>("测试正文");
  overrides.set("save_draft",()=>Promise.reject("DRAFT_CHANGED:foreign slot"));
  fireEvent.change(input,{target:{value:"新的正文 B"}});
  await act(async()=>{fireEvent.click(screen.getByRole("button",{name:"保存文件"}))});
  expect(calls("save_draft")[0][1]).toMatchObject({expected:null,content:"新的正文 B"});
  expect(calls("save_file")).toHaveLength(0);
  expect(input.value).toBe("新的正文 B");
});

test("recovery audit: Escape and repeated native quits do not interrupt a quick note write",async()=>{
  const save=deferred<LibraryDocument>();
  await boot();
  overrides.set("library_create_document",()=>save.promise);
  fireEvent.click(screen.getByRole("button",{name:"快记"}));
  const input=await screen.findByLabelText<HTMLTextAreaElement>("快记正文");
  fireEvent.change(input,{target:{value:"写入中的快记"}});
  fireEvent.click(screen.getByRole("button",{name:"保存笔记"}));
  await waitFor(()=>expect(calls("library_create_document")).toHaveLength(1));
  fireEvent.keyDown(input,{key:"Escape"});
  const quit=api.events.get("request-quit")!;
  await act(async()=>{await Promise.all([quit({}),quit({})])});
  expect(calls("cancel_app_quit")).toHaveLength(1);
  expect(calls("quit_app")).toHaveLength(0);
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe("写入中的快记");
  await act(async()=>save.resolve(libraryDoc("写入中的快记.md")));
  await waitFor(()=>expect(input.isConnected).toBe(false));
  expect(calls("library_create_document")).toHaveLength(1);
});

async function openRecoveryDesk(conflict=false) {
  if (conflict) {
    disk.set("a.md",{...file("a.md","外部版本"),draft:{content:"冲突旧稿",baseHash:"older"}});
    api.confirm.mockResolvedValueOnce(true).mockResolvedValue(false);
  }
  await boot();
  fireEvent.click(screen.getByRole("button",{name:"打开 a.md"}));
  await screen.findByLabelText("测试正文");
  fireEvent.click(screen.getByRole("button",{name:"回到书桌"}));
  return screen.findByRole("main",{name:"书桌"});
}
async function openDeskSearch() {
  fireEvent.click(screen.getByRole("button",{name:"搜索与继续"}));
  const search=within(await screen.findByRole("dialog",{name:"搜索与继续"}));
  fireEvent.change(search.getByRole("combobox",{name:"查找标题或原文"}),{target:{value:"b.md"}});
  fireEvent.click(await search.findByRole("option",{name:"文档 · b.md"}));
}
async function createDeskNote(desk:HTMLElement) {
  const note=libraryDoc("新快记.md");
  overrides.set("library_create_document",({content})=>{
    disk.set(note.path,file(note.path,content));
    return note;
  });
  overrides.set("library_list",()=>({...view,documents:[...view.documents,note]}));
  fireEvent.click(within(desk).getByRole("button",{name:"写一笔"}));
  fireEvent.change(await screen.findByLabelText("快记正文"),{target:{value:"新快记"}});
  fireEvent.click(screen.getByRole("button",{name:"保存并打开"}));
}
test.each(["我的文档","聊一聊","搜索","快记"])("recovery audit: successful %s closes the desk",async destination=>{
  const desk=await openRecoveryDesk();
  if (destination==="搜索") await openDeskSearch();
  else if(destination==="快记") await createDeskNote(desk);
  else fireEvent.click(within(desk).getByRole("button",{name:destination}));
  await waitFor(()=>expect(desk.isConnected).toBe(false));
  if(destination==="聊一聊") await readyComposer("向 AI 提问");
  else if(destination==="搜索"||destination==="快记")
    expect(screen.getByTestId("opened-path").textContent).toContain(destination==="搜索"?"b.md":"新快记.md");
  else expect(screen.queryByLabelText("测试正文")).toBeNull();
});

test.each(["我的文档","聊一聊","搜索","快记"])("recovery audit: failed %s keeps desk and suspended draft",async destination=>{
  const desk=await openRecoveryDesk(true);
  const before=calls("save_draft").length;
  expect(calls("save_draft").at(-1)?.[1]).toMatchObject({
    baseHash:"older",expected:{baseHash:"older",content:"冲突旧稿"},
  });
  overrides.set("save_draft",()=>Promise.reject("DRAFT_CHANGED:stale write"));
  if (destination==="搜索") await openDeskSearch();
  else if(destination==="快记") await createDeskNote(desk);
  else {
    const origin=within(desk).getByRole<HTMLButtonElement>("button",{name:destination});
    origin.focus();
    desk.scrollTop=138;
    fireEvent.click(origin);
    await waitFor(()=>expect(origin.disabled).toBe(false));
    await waitFor(()=>expect(document.activeElement).toBe(origin));
    expect(desk.scrollTop).toBe(138);
  }
  await waitFor(()=>expect(calls("save_draft").length).toBeGreaterThan(before));
  expect(desk.isConnected).toBe(true);
  expect(screen.getByLabelText<HTMLTextAreaElement>("测试正文").value).toBe("冲突旧稿");
  expect(calls("save_file")).toHaveLength(0);
  if(destination==="快记") await screen.findByRole("button",{name:"重新打开"});
  if(destination==="搜索") expect(screen.getByRole("dialog",{name:"搜索与继续"})).toBeTruthy();
});

test.each(["聊一聊","搜索","快记"])("recovery audit: cancelled %s avoids a hidden desk switch",async destination=>{
  const desk=await openRecoveryDesk(true);
  if (destination==="搜索") await openDeskSearch();
  else if(destination==="快记") await createDeskNote(desk);
  else fireEvent.click(within(desk).getByRole("button",{name:destination}));
  await waitFor(()=>expect(api.confirm).toHaveBeenLastCalledWith(expect.any(String),
    expect.objectContaining({title:"保留草稿并继续？"})));
  expect(desk.isConnected).toBe(true);
  expect(screen.getByLabelText<HTMLTextAreaElement>("测试正文").value).toBe("冲突旧稿");
  if(destination==="快记") {
    await screen.findByRole("button",{name:"重新打开"});
    expect(calls("library_create_document")).toHaveLength(1);
    expect(disk.get("新快记.md")?.content).toContain("新快记");
  }
});

test("recovery audit: a late quick note refresh cannot replace a resumed document",async()=>{
  const desk=await openRecoveryDesk();
  const refresh=deferred<never[]>();
  const before=calls("list_files").length;
  overrides.set("list_files",()=>refresh.promise);
  await createDeskNote(desk);
  await waitFor(()=>expect(calls("list_files").length).toBeGreaterThan(before));
  fireEvent.click(within(desk).getByRole("button",{name:"继续上次"}));
  await waitFor(()=>expect(desk.isConnected).toBe(false));
  await act(async()=>refresh.resolve([]));
  await screen.findByRole("button",{name:"重新打开"});
  expect(screen.getByTestId("opened-path").textContent).toContain("a.md");
  expect(calls("read_file").some(([,params])=>params.path==="新快记.md")).toBe(false);
});

test.each([true,false])("recovery audit: decision check cannot replace text typed before debounce (edited=%s)",async edited=>{
  const check=deferred<boolean>();
  api.checkDecision=vi.fn(()=>check.promise);
  await boot();
  await openDocument("a.md");
  const input=screen.getByLabelText<HTMLTextAreaElement>("测试正文");
  fireEvent.click(screen.getByRole("button",{name:"测试管理空间"}));
  fireEvent.click(await screen.findByRole("button",{name:"测试核对决策来源"}));
  await waitFor(()=>expect(api.checkDecision).toHaveBeenCalledOnce());
  if (edited) fireEvent.change(input,{target:{value:"异步核对期间新输入的文字"}});
  await act(async()=>check.resolve(true));
  if (edited) {
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe("异步核对期间新输入的文字");
    expect(screen.getByTestId("opened-path").textContent).toBe("a.md:");
    expect(calls("save_draft")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button",{name:"保存文件"}));
    await waitFor(()=>expect(disk.get("a.md")?.content).toBe(input.value));
  } else {
    await waitFor(()=>expect(screen.getByTestId("opened-path").textContent).toBe("b.md:1"));
  }
});

test.each(["missing","changed"])("recovery audit: late %s hash poll never blocks leaving a reopened protected preview",async outcome=>{
  await boot();
  await openDocument("a.md");
  const poll=deferred<void>();
  overrides.set("file_hash",async()=>{
    await poll.promise;
    if (outcome==="missing") throw Error("synthetic missing file");
    return "earlier-change";
  });
  await waitFor(()=>expect(calls("file_hash").length).toBeGreaterThan(0));
  const original={content:"另一个窗口的恢复草稿",baseHash:"hash-a.md"};
  disk.set("a.md",{...disk.get("a.md")!,draft:original});
  api.confirm.mockResolvedValue(false);
  fireEvent.click(screen.getByRole("button",{name:"打开 a.md"}));
  await screen.findByLabelText("磁盘版本预览");
  overrides.delete("file_hash");
  await act(async()=>poll.resolve());
  expect(screen.queryByText(/原文件已移走。|磁盘文件已变化。/)).toBeNull();
  await openDocument("b.md");
  expect(disk.get("a.md")?.draft).toEqual(original);
  expect(calls("save_draft")).toHaveLength(0);
  expect(calls("discard_draft")).toHaveLength(0);
  expect(api.confirm).toHaveBeenCalledTimes(1);
});

test.each([true,false])("public link preview is local, and the per-turn switch controls reading (on=%s)", async (enabled) => {
  enableTestChat("https://testing.invalid/v1");
  const prompt = "https://github.com/raistlinsha-plus/inkstone，分析下这个项目";
  overrides.set("preview_public_links", () => ({ hosts: ["github.com"], offline: false }));
  overrides.set("ask_question", () => syntheticAnswer);
  overrides.set("web_search_settings", () => ({enabled:false,hasKey:false,provider:"brave"}));
  await boot();
  fireEvent.click(screen.getByRole("button", {name:"AI 助手"}));
  const input = await readyComposer("向 AI 提问");
  fireEvent.change(input, {target:{value: prompt}});
  expect(await screen.findByText("github.com")).toBeTruthy();
  expect(calls("assistant_ask")).toHaveLength(0);
  const checkbox = screen.getByRole<HTMLInputElement>("checkbox",{name:"读取链接"});
  expect(checkbox.checked).toBe(true);
  if (!enabled) {
    fireEvent.click(checkbox);
    expect(await screen.findByText("本轮不读取链接")).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("button",{name:"发送问题"}));
  await waitFor(()=>expect(calls("assistant_ask")).toHaveLength(1));
  const sent = calls("assistant_ask")[0][1];
  expect(sent.question).toBe(prompt);
  expect(sent.webAccess).toBe(enabled ? undefined : "local-only");
  expect(calls("test_web_search_connection")).toHaveLength(0);
});
