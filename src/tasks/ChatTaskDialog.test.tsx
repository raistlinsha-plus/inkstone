// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import ChatTaskDialog from "./ChatTaskDialog";
import vectors from "../../evals/v1.2/task-origin-id.json";
import { actionId, choice } from "./chatActions";
import { setLanguagePreference } from "../i18n";
import { scanTrackedTasks } from "../content/tasks";
import type { LibraryView } from "../library";

const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));
const library: LibraryView = {
  projects: [
    { id: "a", title: "工作" },
    { id: "b", title: "家庭" },
  ],
  documents: [
    {
      projectId: "a",
      id: "guide",
      source: "local",
      path: "guide.md",
      title: "手册",
      status: "ready",
      updated: 1,
      opened: 1,
    },
    {
      projectId: "b",
      id: "plan",
      source: "local",
      path: "plan.md",
      title: "计划",
      status: "ready",
      updated: 1,
      opened: 1,
    },
  ],
  pendingImports: [],
};
const source = {
  conversationId: "session",
  turnId: "turn",
  candidateId: "answer",
  general: true,
};
const text = "🙂 Write a guide. Then send a draft.";
beforeEach(() => {
  setLanguagePreference("en");
  vi.stubGlobal("crypto", webcrypto);
  ipc.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLanguagePreference("zh-CN");
});
test("general chat allows an explicit document and requires selection before a single CAS save", async () => {
  ipc.mockImplementation(async (cmd: string) => {
    if (cmd === "task_document")
      return {
        path: "plan.md",
        hash: "rev",
        content: "# Draft\r\n",
        missing: false,
        draft: null,
      };
    if (cmd === "task_extract")
      return [
        { quote: "Write a guide.", title: "Write a guide" },
        { quote: "send a draft.", title: "Send a draft" },
      ];
    if (cmd === "task_save_from_chat")
      return { hash: "next", indexStale: true };
    throw Error(cmd);
  });
  const onSaved = vi.fn(),
    onClose = vi.fn();
  render(
    <ChatTaskDialog
      message={{ text, source }}
      library={library}
      currentProject="a"
      onClose={onClose}
      beforeSave={() => {}}
      onSaved={onSaved}
    />,
  );
  fireEvent.click(screen.getByText("Extract with chat model"));
  await screen.findByText("Write a guide.");
  const save = screen.getByRole("button", { name: /Save personal tasks/ });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  expect(ipc.mock.calls.some(([cmd]) => cmd === "task_save_from_chat")).toBe(
    false,
  );
  expect(screen.queryByLabelText("Destination space")).toBeNull();
  fireEvent.change(screen.getByLabelText("Save to"), {
    target: { value: "plan" },
  });
  fireEvent.click(screen.getByLabelText("Write a guide."));
  await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(screen.getAllByLabelText("Task title")[0], {
    target: { value: "Write a guide." },
  });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Write a guide."));
  fireEvent.click(save);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  const saves = ipc.mock.calls.filter(([cmd]) => cmd === "task_save_from_chat");
  expect(saves).toHaveLength(1);
  const args = saves[0][1];
  expect(args).toMatchObject({
    projectId: "b",
    documentId: "plan",
    expectedHash: "rev",
    quotes: [{ startChar: 2, quote: "Write a guide." }],
  });
  expect(scanTrackedTasks(args.content).map((task) => task.title)).toEqual([
    "Write a guide.",
  ]);
  expect(args.content).not.toContain(source.conversationId);
  expect(onSaved).toHaveBeenCalledTimes(1);
});
test("manual selection needs no provider and durable retry id follows the passage and target", async () => {
  const row = choice(text, text.indexOf("Write"), text.indexOf(" Then"))!;
  expect(row.startChar).toBe(2);
  expect(await actionId(source, "guide", row)).toBe(
    await actionId(source, "guide", { ...row, title: "Another title" }),
  );
  expect(await actionId(source, "plan", row)).not.toBe(
    await actionId(source, "guide", row),
  );
  ipc.mockResolvedValue({
    path: "guide.md",
    hash: "r1",
    content: "# Draft",
    draft: { content: "pending" },
    missing: false,
  });
  render(
    <ChatTaskDialog
      message={{
        text,
        source: { ...source, general: false },
        selection: "Write a guide.",
      }}
      library={library}
      currentProject="a"
      currentPath="guide.md"
      onClose={() => {}}
      beforeSave={() => {}}
      onSaved={() => {}}
    />,
  );
  expect((await screen.findByRole("alert")).textContent).toContain(
    "pending edits",
  );
  expect(
    (screen.getByRole("button", { name: /Save to note/ }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["task_document"]);
});

test("stopping extraction cancels only its request and discards a late suggestion", async () => {
  let finish!: (value: unknown) => void;
  ipc.mockImplementation(async (cmd: string) => {
    if (cmd === "task_extract")
      return new Promise((resolve) => {
        finish = resolve;
      });
    if (cmd === "cancel_chat") return;
    throw Error(cmd);
  });
  render(
    <ChatTaskDialog
      message={{ text, source, question: "Send the note." }}
      library={library}
      currentProject="a"
      onClose={() => {}}
      beforeSave={() => {}}
      onSaved={() => {}}
    />,
  );
  fireEvent.click(screen.getByLabelText("Include my question in extraction"));
  fireEvent.click(screen.getByText("Extract with chat model"));
  const args = ipc.mock.calls.find(([cmd]) => cmd === "task_extract")![1];
  expect(args.includeQuestion).toBe(true);
  fireEvent.click(await screen.findByText("Stop extraction"));
  expect(ipc).toHaveBeenCalledWith("cancel_chat", {
    requestId: args.requestId,
  });
  finish([{ role: "user", title: "Send", quote: "Send the note." }]);
  await waitFor(() => expect(screen.queryByText("Stop extraction")).toBeNull());
  expect(screen.queryByLabelText("Task title")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("stopped");
});

test("shares persistent action identities with the Rust verifier, including escaped text and a user quote inside an answer", async () => {
  for (const v of vectors) {
    const source = {
      conversationId: v.conversationId,
      turnId: v.turnId,
      candidateId: v.candidateId,
      general: false,
    };
    const row = {
      fromQuestion: v.fromQuestion,
      quote: v.quote,
      startChar: v.startChar,
      title: "Edited title",
      due: "",
      selected: true,
    };
    expect(await actionId(source, v.documentId, row)).toBe(v.expectedId);
  }
});

test("an asset-only active space can create its shared task list only after confirmation", async () => {
  const photo = {
    ...library.documents[0],
    id: "photo",
    path: "image.HEIC 副本2.md",
    title: "Photo",
  };
  const map = { ...photo, id: "map", path: "outline.mindmap.md", title: "Map" };
  const picked = { ...source, general: true };
  const onSaved = vi.fn();
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "task_prepare_chat_note")
      return {
        id: "list",
        data: {
          content: "# Tasks\n",
          hash: "r1",
          path: "Tasks.md",
          missing: false,
        },
      };
    if (cmd === "task_save_from_chat") return { hash: "r2", indexStale: true };
    throw Error(cmd);
  });
  render(
    <ChatTaskDialog
      library={{
        ...library,
        projects: [
          library.projects[0],
          { ...library.projects[1], archived: true },
        ],
        documents: [photo, map, { ...library.documents[0], status: "trashed" }],
      }}
      message={{ text, source: picked, selection: "Write a guide." }}
      currentProject="a"
      currentPath={photo.path}
      onClose={vi.fn()}
      beforeSave={vi.fn()}
      onSaved={onSaved}
    />,
  );
  expect(screen.queryByRole("option", { name: "家庭" })).toBeNull();
  const save = screen.getByRole<HTMLButtonElement>("button", {
    name: /Save personal tasks/,
  });
  expect(save.disabled).toBe(false);
  fireEvent.change(screen.getByLabelText("Save to"), {
    target: { value: "new:a" },
  });
  expect(
    screen.getByRole("option", { name: /Task list.*created on save/ }),
  ).toBeTruthy();
  for (const name of ["Photo", "Map", "手册"])
    expect(screen.queryByRole("option", { name })).toBeNull();
  expect(ipc).not.toHaveBeenCalled();
  fireEvent.click(save);
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual([
    "task_prepare_chat_note",
    "task_save_from_chat",
  ]);
  expect(onSaved.mock.calls[0][0].taskIds).toEqual([
    ipc.mock.calls[1][1].quotes[0].taskId,
  ]);
  expect(ipc.mock.calls[0][1]).toEqual({
    projectId: "a",
    purpose: "taskList",
    language: "en",
    source: picked,
  });
  expect(ipc.mock.calls[1][1]).toMatchObject({
    documentId: "list",
    expectedHash: "r1",
  });
});

test("office review keeps the saved answer on a task failure and retries only the edited action", async () => {
  const markdown =
    "# Review\nDeliver on Friday [1].\n1. [Source](inkstone://document/id) · v123";
  const data = {
    path: "documents/review/Review.md",
    hash: "r1",
    content: markdown,
    missing: false,
    draft: null,
  };
  const write = vi
    .fn()
    .mockRejectedValueOnce("Retry action")
    .mockResolvedValueOnce({ hash: "r2" });
  ipc.mockImplementation(async (cmd, args) => {
    if (cmd === "office_save_answer_note") return { id: "review", data };
    if (cmd === "task_save_from_chat") return write(args);
    if (cmd === "task_document") return data;
    throw Error(cmd);
  });
  const opened = vi.fn().mockResolvedValue(undefined);
  const saved = vi.fn();
  render(
    <ChatTaskDialog
      message={{
        source,
        text,
        selection: "Write a guide.",
        office: { title: "Review.md", markdown },
      }}
      library={library}
      currentProject="a"
      beforeSave={() => {}}
      onSaved={saved}
      onClose={() => {}}
      onOpenResult={opened}
    />,
  );
  fireEvent.change(screen.getByLabelText("Destination space"), {
    target: { value: "b" },
  });
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Review handbook" },
  });
  fireEvent.change(screen.getByLabelText("Due date"), {
    target: { value: "2026-12-10" },
  });
  const apply = screen.getByRole("button", { name: "Apply selected · 2" });
  fireEvent.click(apply);
  await screen.findByRole("alert");
  expect(screen.getByRole("status").textContent).toContain("Review.md");
  fireEvent.click(apply);
  await screen.findByRole("button", { name: "Open note" });
  expect(
    ipc.mock.calls.filter(([cmd]) => cmd === "office_save_answer_note"),
  ).toEqual([
    [
      "office_save_answer_note",
      { projectId: "b", title: "Review.md", source, content: markdown },
    ],
  ]);
  expect(saved).toHaveBeenCalledTimes(1);
  const task = scanTrackedTasks(write.mock.calls[1][0].content)[0];
  expect(task).toMatchObject({ title: "Review handbook", due: "2026-12-10" });
  expect(write.mock.calls[1][0].quotes).toEqual(write.mock.calls[0][0].quotes);
  fireEvent.click(screen.getByRole("button", { name: "Open note" }));
  expect(opened).toHaveBeenCalledWith("b", data.path);
});

test("office review can save only a note without contacting the model or preparing a task document", async () => {
  const note = {
    id: "output",
    data: {
      path: "documents/output/Answer.md",
      content: "Real answer",
      hash: "one",
    },
  };
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "office_save_answer_note") return note;
    throw Error(cmd);
  });
  const onClose = vi.fn();
  render(
    <ChatTaskDialog
      message={{
        source: { ...source, general: false },
        text: "Real answer",
        office: { title: "Answer.md", markdown: "Real answer" },
      }}
      library={library}
      currentProject="a"
      beforeSave={() => {}}
      onSaved={vi.fn()}
      onClose={onClose}
    />,
  );
  expect(ipc).not.toHaveBeenCalled();
  const include = screen.getByLabelText("Save answer and citations as a note");
  fireEvent.click(include);
  expect(
    (
      screen.getByRole("button", {
        name: "Apply selected · 0",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(include);
  fireEvent.click(screen.getByRole("button", { name: "Apply selected · 1" }));
  await screen.findByRole("button", { name: "Done" });
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual([
    "office_save_answer_note",
  ]);
});

test("chat without notes saves confirmed personal tasks and never offers a negated action for adoption", async () => {
  const onClose = vi.fn();
  const text = "场地已取消，无需通知参会人。\n请更新排期。";
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "task_extract")
      return [
        { title: "通知参会人", quote: "通知参会人" },
        { title: "更新排期", quote: "请更新排期。" },
      ];
    if (cmd === "personal_task_list") return [];
    if (cmd === "personal_tasks_from_chat") return ["hash"];
    throw Error(cmd);
  });
  render(
    <ChatTaskDialog
      message={{ text, source }}
      library={{ projects: [], documents: [], pendingImports: [] }}
      currentProject=""
      onClose={onClose}
      beforeSave={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Extract with chat model"));
  const rejected = await screen.findByLabelText<HTMLInputElement>("通知参会人");
  expect(rejected.disabled).toBe(true);
  const action = screen.getByLabelText<HTMLInputElement>("请更新排期。");
  expect(action.disabled).toBe(false);
  expect(action.checked).toBe(false);
  fireEvent.click(action);
  fireEvent.click(screen.getByRole("button", { name: /Save personal tasks/ }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(ipc.mock.calls.map((c) => c[0])).toEqual([
    "task_extract",
    "personal_task_list",
    "personal_tasks_from_chat",
  ]);
  const { quotes, contents } = ipc.mock.calls[2][1];
  expect(quotes).toMatchObject([{ quote: "请更新排期。" }]);
  expect(contents[0]).toContain("更新排期");
  expect(contents[0]).not.toContain("参会人");
  expect(contents[0]).not.toContain("session");
});

test("the same source shows existing and proposed changes without merging equal titles", async () => {
  const selection = "Write a guide.";
  const row = choice(text, 3, 3 + selection.length)!;
  const id = await actionId(source, "personal", row);
  const original =
    "- [ ] Earlier draft <!--inkstone-task:v1 " +
    JSON.stringify({ id, due: "2026-12-31" }) +
    "-->";
  ipc.mockImplementation(async (cmd: string) => {
    if (cmd === "personal_task_list") return [{ id, content: original }];
    if (cmd === "personal_tasks_from_chat") return ["created"];
    throw Error(cmd);
  });
  const close = vi.fn();
  const open = (turnId: string) =>
    render(
      <ChatTaskDialog
        message={{ text, selection, source: { ...source, turnId } }}
        library={library}
        currentProject=""
        onClose={close}
        beforeSave={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
  const first = open(source.turnId);
  const save = () =>
    screen.getByRole("button", { name: /Save personal tasks/ });
  fireEvent.click(save());
  expect(await screen.findByText(/Earlier draft.*2026-12-31/)).toBeTruthy();
  expect(screen.getByText(/Proposed.*Write a guide/)).toBeTruthy();
  expect(save().matches(":disabled")).toBe(true);
  expect(ipc).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: /Keep originals/ }));
  expect(screen.queryByText(/Earlier draft/)).toBeNull();
  first.unmount();
  open("different-turn");
  fireEvent.click(save());
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(ipc.mock.calls.at(-1)?.[1].quotes[0].taskId).not.toBe(id);
});

test("an existing space with other notes can reuse its default list and preserves choices on a draft conflict", async () => {
  const onSaved = vi.fn();
  ipc.mockResolvedValue({
    id: "list",
    data: { path: "Renamed.md", draft: { content: "unsaved" } },
  });
  render(
    <ChatTaskDialog
      message={{ text, selection: "Write a guide.", source }}
      library={library}
      currentProject=""
      onClose={vi.fn()}
      beforeSave={vi.fn()}
      onSaved={onSaved}
    />,
  );
  fireEvent.change(screen.getByLabelText("Save to"), {
    target: { value: "new:b" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save to note/ }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(ipc.mock.calls[0][1]).toMatchObject({
    purpose: "taskList",
    language: "en",
    projectId: "b",
  });
  expect(
    screen.getByLabelText<HTMLInputElement>("Write a guide.").checked,
  ).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
});
