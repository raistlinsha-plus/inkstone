// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ChatImagePicker, ConfirmChatImage } from "./ChatImagePicker";
import QuestionSources from "./QuestionSources";
import type { LibraryDocument } from "../library";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
});
const photo: LibraryDocument = {
  id: "photo",
  path: "files/board.heic.md",
  title: "board.heic.md",
  projectId: "work",
  source: "managed",
  updated: 0,
  opened: 0,
  status: "ready",
};
const note: LibraryDocument = {
  ...photo,
  id: "note",
  title: "notes.md",
  path: "files/notes.md",
};
const preview = {
  hash: "digest",
  url: "data:image/jpeg;base64,/9j/",
  hasOcr: true,
  hasDescription: false,
};

test("removing a draft source explains previously sent history and clears the notice in another conversation", async () => {
  invoke.mockResolvedValue([]);
  const props = {
    view: { projects: [{id: "work", title: "Work"}], documents: [note], pendingImports: [] },
    selected: {projectId: "work", documentIds: ["note"]},
    onChange: vi.fn(), onBusy: vi.fn(), ensureConversation: vi.fn(), disabled: false,
  };
  const {rerender} = render(<QuestionSources {...props} conversationId="first" />);
  fireEvent.click(screen.getByRole("button", {name: /Work/}));
  expect(props.onChange).toHaveBeenCalledWith({projectId: null, documentIds: []});
  expect(screen.getByRole("status").textContent).toContain("以往的消息、回答和引用摘录仍保留在会话历史中");
  rerender(<QuestionSources {...props} conversationId="next" selected={{}} />);
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

test("an existing selected note and an image share one turn and only selected local pixels are previewed", async () => {
  invoke.mockResolvedValue(preview);
  const change = vi.fn();
  render(
    <QuestionSources
      view={{
        projects: [
          { id: "work", title: "Work" },
          { id: "personal", title: "Personal" },
        ],
        documents: [
          note,
          photo,
          {
            ...photo,
            id: "other",
            projectId: "personal",
            title: "other.png.md",
          },
        ],
        pendingImports: [],
      }}
      currentProjectId="work"
      selected={{ projectId: "work", documentIds: ["note"] }}
      disabled={false}
      onChange={change}
      onBusy={vi.fn()}
      ensureConversation={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
  fireEvent.click(screen.getByRole("button", { name: "从空间选图提问" }));
  await screen.findByAltText("board.heic");
  expect(screen.queryByRole("button", { name: /other.png/ })).toBeNull();
  expect(
    (screen.getByRole("radio", { name: "已保存的描述" }) as HTMLInputElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "加入本轮" }));
  expect(change).toHaveBeenCalledWith({
    projectId: "work",
    documentIds: ["note", "photo"],
    image: { documentId: "photo", mode: "ocr" },
  });
  expect(invoke.mock.calls).toEqual([
    ["wiki_topics", { projectId: "work" }],
    ["assistant_image_preview", { projectId: "work", documentId: "photo" }],
  ]);
});

test("a visual request can be cancelled and confirms the model and exact displayed preview", async () => {
  invoke.mockResolvedValue(preview);
  const close = vi.fn(),
    confirm = vi.fn();
  render(
    <ConfirmChatImage
      photo={photo}
      defaultModel="model-a"
      endpoint="https://fixture.invalid/v1"
      onClose={close}
      onConfirm={confirm}
    />,
  );
  expect(screen.getByText("https://fixture.invalid/v1")).toBeTruthy();
  await screen.findByAltText("board.heic");
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(close).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("多模态"), {
    target: { value: "model-b" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送图片" }));
  expect(confirm).toHaveBeenCalledWith("model-b", "digest");
});

test("unavailable previews and empty image folders cannot send", async () => {
  invoke.mockRejectedValue(new Error("unavailable"));
  const pick = vi.fn();
  const { rerender } = render(
    <ChatImagePicker
      docs={[photo]}
      space="Work"
      onPick={pick}
      onClose={vi.fn()}
    />,
  );
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(
    (screen.getByRole("button", { name: "加入本轮" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  rerender(
    <ChatImagePicker docs={[]} space="Work" onPick={pick} onClose={vi.fn()} />,
  );
  expect(screen.getByText(/这个空间还没有图片/)).toBeTruthy();
});

test("Escape from the image picker returns to its composer button and sends nothing", async () => {
  invoke.mockResolvedValue(preview);
  const change = vi.fn();
  render(
    <QuestionSources
      view={{
        projects: [{ id: "work", title: "Work" }],
        documents: [photo],
        pendingImports: [],
      }}
      currentProjectId="work"
      selected={{}}
      disabled={false}
      onChange={change}
      onBusy={vi.fn()}
      ensureConversation={vi.fn()}
    />,
  );
  const trigger = screen.getByRole("button", { name: "添加资料" });
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", {name: "从空间选图提问"}));
  await screen.findByAltText("board.heic");
  fireEvent.keyDown(screen.getByRole("searchbox", { name: "查找图片" }), {
    key: "Escape",
  });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "wiki_topics",
    "assistant_image_preview",
  ]);
});

test("a missing JPEG leaves local OCR and saved descriptions selectable", async () => {
  invoke.mockResolvedValue({
    url: "",
    hash: "",
    hasOcr: true,
    hasDescription: true,
    previewError: "missing",
  });
  const pick = vi.fn();
  render(
    <ChatImagePicker
      docs={[photo]}
      space="Work"
      onPick={pick}
      onClose={vi.fn()}
    />,
  );
  await screen.findByText("JPEG 预览不可用");
  expect(
    (screen.getByRole("radio", { name: "图片预览" }) as HTMLInputElement)
      .disabled,
  ).toBe(true);
  for (const [name, mode] of [
    ["图中文字（OCR）", "ocr"],
    ["已保存的描述", "description"],
  ]) {
    fireEvent.click(screen.getByRole("radio", { name }));
    fireEvent.click(screen.getByRole("button", { name: "加入本轮" }));
    expect(pick).toHaveBeenCalledWith({ documentId: photo.id, mode });
  }
});

test("a displayed JPEG cannot be sent without a visible destination", async () => {
  invoke.mockResolvedValue(preview);
  const confirm = vi.fn();
  render(
    <ConfirmChatImage
      photo={photo}
      endpoint=""
      defaultModel="fixture"
      onClose={vi.fn()}
      onConfirm={confirm}
    />,
  );
  await screen.findByAltText("board.heic");
  const send = screen.getByRole("button", {
    name: "发送图片",
  }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.click(send);
  expect(confirm).not.toHaveBeenCalled();
});

test("replacing a pinned topic with a document requires explicit consent", async () => {
  invoke.mockResolvedValue([]);
  const change = vi.fn();
  render(<QuestionSources view={{projects:[{id:"work", title:"Work"}], documents:[note], pendingImports:[]}}
    currentProjectId="work" selected={{projectId:"work", topic:{pageId:"weekly", revision:2}}}
    publishedTopic={{title:"本周评审", valid:true}} ensureConversation={vi.fn()} onBusy={vi.fn()} disabled={false} onChange={change} />);
  fireEvent.click(screen.getByRole("button", {name:"添加资料"}));
  fireEvent.click(screen.getByRole("checkbox", {name:"notes.md"}));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"保留当前专题"}));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", {name:"notes.md"}));
  fireEvent.click(screen.getByRole("button", {name:"确认更换"}));
  expect(change).toHaveBeenCalledTimes(1);
  expect(change.mock.calls[0][0]).toMatchObject({projectId:"work", documentIds:["note"]});
  expect(change.mock.calls[0][0].topic).toBeUndefined();
});

test("a catalog selection confirms provider, role and picture together",async()=>{
 invoke.mockResolvedValue(preview);
 const confirm=vi.fn();
 const services=["A","B","C"].map(id=>({
   id,name:id,address:"https://"+id.toLowerCase()+".example/v1",enabled:true,hasKey:true,
   models:[{id:"shared",reference:"ink:model:"+id,uses:id==="A"?["chat" as const]:["vision" as const]}]
 }));
 const catalog={revision:1,services,defaults:{vision:"ink:model:B",chat:"ink:model:A"}};
 render(<ConfirmChatImage photo={photo} defaultModel="shared" endpoint={services[0].address} catalog={catalog} onClose={()=>{}} onConfirm={confirm}/>);
 await screen.findByAltText("board.heic");
 expect((screen.getByLabelText("多模态") as HTMLSelectElement).value).toBe("ink:model:B");
 expect(screen.queryByText(services[0].address)).toBeNull();
 fireEvent.change(screen.getByLabelText("多模态"),{target:{value:"ink:model:C"}});
 fireEvent.click(screen.getByRole("button",{name:"发送图片"}));
 expect(confirm).toHaveBeenCalledWith("shared","digest",{address:services[2].address,reference:"ink:model:C",model:"shared",name:"C"});
});

test("adding the editor document preserves other files, deduplicates, and respects the five document limit", async () => {
  invoke.mockResolvedValue([]);
  const change = vi.fn();
  const docs = ["a","b","c","d","e","f"].map(id => ({...note, id, title:id + ".md"}));
  const draw = (ids:string[], index:number) => <QuestionSources
    view={{projects:[{id:"work", title:"Work"}],documents:docs, pendingImports:[]}}
    currentProjectId="work" currentDocument={docs[index]} selected={{projectId:"work",documentIds:ids}}
    ensureConversation={vi.fn()} onBusy={vi.fn()} disabled={false} onChange={change}/>;
  const {rerender} = render(draw(["a","b"],2));
  fireEvent.click(screen.getByRole("button",{name:"添加资料"}));
  fireEvent.click(screen.getByText(/添加当前文档/));
  expect(change.mock.calls[0][0].documentIds).toEqual(["a","b","c"]);
  rerender(draw(["a","b","c"],2));
  fireEvent.click(screen.getByText(/添加当前文档/));
  expect(change.mock.calls[1][0].documentIds).toEqual(["a","b","c"]);
  rerender(draw(["a","b","c","d","e"],5));
  fireEvent.click(screen.getByText(/添加当前文档/));
  expect(change).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/请先移除一篇/)).toBeTruthy();
});
