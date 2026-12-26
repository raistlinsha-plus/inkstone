// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  render,
  fireEvent,
  screen,
  waitFor,
  cleanup,
} from "@testing-library/react";
import ImageGeneration from "./ImageGeneration";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  confirm: vi.fn(),
}));
const config = {
  model: "gpt-image-test",
  useChatKey: false,
  baseUrl: "https://images.invalid/v1",
};
const setup = () => {
  const close = vi.fn();
  const props = {
    projects: [
      { id: "inbox", title: "我的文档" },
      { id: "archive", title: "Old", archived: true },
    ],
    projectId: "inbox",
    onRefresh: vi.fn(async () => {}),
    onOpen: vi.fn(),
    onClose: close,
  };
  const view = render(<ImageGeneration {...props} />);
  return { ...props, ...view };
};
beforeEach(() => {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "image_generation_settings")
      return { config, chatEnabled: false, chatBaseUrl: "", hasKey: true };
    if (command === "library_layout")
      return { folders: ["Design"], locations: {} };
    if (command === "image_generation_preview")
      return "data:image/png;base64,AA";
    if (command === "image_generation_save")
      return {
        document: { id: "asset", title: "海报.png.md" },
        actualFolder: "Design",
        existing: false,
      };
    if (command === "image_generation_cancel") return;
    throw Error(String(command));
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it("shows a preview before saving and opens the saved resource", async () => {
  const view = setup();
  fireEvent.change(screen.getByLabelText("图片描述"), {
    target: { value: "阅读节海报" },
  });
  await screen.findByText("gpt-image-test");
  fireEvent.click(screen.getByRole("button", { name: "发送并生成 1 张" }));
  await screen.findByRole("img", { name: "阅读节海报" });
  expect(
    vi.mocked(invoke).mock.calls.some(([op]) => op === "image_generation_save"),
  ).toBe(false);
  expect(screen.queryByText("Old")).toBeNull();
  fireEvent.change(screen.getByLabelText("图片名称"), {
    target: { value: "海报" },
  });
  fireEvent.change(screen.getByLabelText("文件夹"), {
    target: { value: "Design" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存到空间" }));
  const open = await screen.findByRole("button", { name: "打开图片" });
  expect(invoke).toHaveBeenCalledWith("image_generation_save", {
    projectId: "inbox",
    folder: "Design",
    title: "海报",
    origin: expect.objectContaining({ mode: "generate", model: config.model }),
    preview: "data:image/png;base64,AA",
  });
  fireEvent.click(open);
  expect(view.onOpen).toHaveBeenCalledWith({
    id: "asset",
    title: "海报.png.md",
  });
});
it("keeps an in-flight request on Escape, stops only its matching ID and restores the prompt", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  let finish!: (value: string) => void;
  vi.mocked(invoke).mockImplementation((command, ...args) =>
    command === "image_generation_preview"
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : original(command, ...args),
  );
  const view = setup();
  fireEvent.change(screen.getByLabelText("图片描述"), {
    target: { value: "A lantern" },
  });
  await screen.findByText("gpt-image-test");
  fireEvent.click(screen.getByRole("button", { name: "发送并生成 1 张" }));
  await screen.findByText("正在生成…");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "继续等待" }),
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByText("图片仍在生成")).toBeNull();
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([op]) => op === "image_generation_cancel"),
  ).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  fireEvent.click(screen.getByRole("button", { name: "停止本次生成" }));
  const calls = vi.mocked(invoke).mock.calls;
  expect(
    calls.filter(([op]) => op === "image_generation_preview"),
  ).toHaveLength(1);
  expect(calls.filter(([op]) => op === "image_generation_cancel")).toHaveLength(
    1,
  );
  expect(calls.find(([op]) => op === "image_generation_cancel")?.[1]).toEqual({
    requestId: (
      calls.find(([op]) => op === "image_generation_preview")![1] as {
        requestId: string;
      }
    ).requestId,
  });
  expect(view.onClose).not.toHaveBeenCalled();
  finish("data:image/png;base64,c3RhbGU=");
  await screen.findByText(/本次请求已停止/);
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  view.unmount();
  setup();
  expect((screen.getByLabelText("图片描述") as HTMLTextAreaElement).value).toBe(
    "A lantern",
  );
});

it("shows the completed result if the reply wins the stop confirmation race", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  let finish!: (v: string) => void;
  vi.mocked(invoke).mockImplementation((cmd, ...args) =>
    cmd === "image_generation_preview"
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : original(cmd, ...args),
  );
  setup();
  fireEvent.change(screen.getByLabelText("图片描述"), {
    target: { value: "Cache race" },
  });
  await screen.findByText("gpt-image-test");
  fireEvent.click(screen.getByRole("button", { name: "发送并生成 1 张" }));
  await screen.findByText("正在生成…");
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  const stop = screen.getByRole("button", { name: "停止本次生成" });
  finish("data:image/png;base64,AA");
  await screen.findByRole("img", { name: "Cache race" });
  expect(stop.isConnected).toBe(false);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([op]) => op === "image_generation_cancel"),
  ).toHaveLength(0);
});

async function makePreview() {
  fireEvent.change(screen.getByLabelText("图片描述"), {
    target: { value: "Lamp" },
  });
  await screen.findByText("gpt-image-test");
  fireEvent.click(screen.getByRole("button", { name: "发送并生成 1 张" }));
  await screen.findByRole("img", { name: "Lamp" });
}
it("retries a failed destination lookup without generating or saving again", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  let failLayout = true;
  vi.mocked(invoke).mockImplementation((command, ...args) => {
    if (command === "library_layout" && failLayout)
      return Promise.reject(Error("offline folder"));
    return original(command, ...args);
  });
  setup();
  await makePreview();
  expect(screen.getByRole("alert").textContent).toContain("offline folder");
  expect(
    (screen.getByRole("button", { name: "保存到空间" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  failLayout = false;
  fireEvent.click(screen.getByRole("button", { name: "重试目录" }));
  await screen.findByRole("option", { name: "Design" });
  expect(screen.getByRole("img", { name: "Lamp" })).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "保存到空间" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  expect(vi.mocked(invoke).mock.calls.map(([op]) => op)).toEqual([
    "image_generation_settings",
    "library_layout",
    "image_generation_preview",
    "creation_put",
    "library_layout",
  ]);
});
it.each(["Escape", "backdrop", "close", "cancel"])(
  "guards an unsaved preview on %s",
  async (action) => {
    const view = setup();
    await makePreview();
    function dismiss() {
      if (action === "Escape") fireEvent.keyDown(document, { key: "Escape" });
      else if (action === "backdrop")
        fireEvent.mouseDown(
          screen.getByRole("dialog").closest(".modal-backdrop")!,
        );
      else
        fireEvent.click(
          screen.getByRole("button", {
            name: action === "close" ? "关闭" : "取消",
          }),
        );
    }
    dismiss();
    const keep = screen.getByRole("button", { name: "继续编辑" });
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    expect(screen.getByRole("img", { name: "Lamp" })).toBeTruthy();
    dismiss();
    expect(view.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "放弃预览" }));
    expect(view.onClose).toHaveBeenCalledOnce();
  },
);
it("keeps the previous preview on canceling or failing a paid replacement", async () => {
  setup();
  await makePreview();
  fireEvent.click(screen.getByRole("button", { name: "修改描述" }));
  fireEvent.change(screen.getByLabelText("图片描述"), {
    target: { value: "Blue lamp" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送并生成 1 张" }));
  fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([op]) => op === "image_generation_preview"),
  ).toHaveLength(1);
  vi.mocked(invoke).mockRejectedValueOnce(Error("busy"));
  fireEvent.click(screen.getByRole("button", { name: "发送并生成 1 张" }));
  fireEvent.click(screen.getByRole("button", { name: "重新生成" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "返回预览" }));
  expect(screen.getByRole("img", { name: "Lamp" })).toBeTruthy();
  expect((screen.getByLabelText("图片名称") as HTMLInputElement).value).toBe(
    "Lamp",
  );
});

it("displays the actual space root when an existing image is found there", async () => {
  setup();
  await makePreview();
  fireEvent.change(screen.getByLabelText("文件夹"), {
    target: { value: "Design" },
  });
  vi.mocked(invoke).mockResolvedValueOnce({
    document: { id: "asset", title: "Lamp.png.md" },
    actualFolder: null,
    existing: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "保存到空间" }));
  const status = await screen.findByRole("status");
  expect(status.textContent).toContain("我的文档");
  expect(status.textContent).not.toContain("Design");
});

it("reviews the actual managed image, instruction, endpoint and model before one edit", async () => {
  const doc = {
    id: "board",
    title: "Board.png.md",
    path: "Board.png.md",
    projectId: "inbox",
    status: "ready",
  };
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (op, ...args) => {
    if (op === "assistant_image_preview")
      return { hash: "verified-hash", url: "data:image/jpeg;base64,cmVm" };
    return original(op, ...args);
  });
  render(
    <ImageGeneration
      projects={[{ id: "inbox", title: "我的文档" }]}
      projectId="inbox"
      documents={[doc as never]}
      initialReference={doc as never}
      onClose={() => {}}
      onOpen={() => {}}
      onRefresh={async () => {}}
    />,
  );
  await screen.findByAltText("Board.png");
  fireEvent.change(screen.getByLabelText("修改要求"), {
    target: { value: "只改成靛蓝色" },
  });
  fireEvent.click(screen.getByRole("button", { name: "核对参考图与服务" }));
  const review = screen.getByRole("dialog", { name: "发送这张参考图？" });
  expect(review.textContent).toContain(config.baseUrl + "/images/edits");
  expect(review.textContent).toContain(config.model);
  expect(review.textContent).toContain("只改成靛蓝色");
  expect(review.querySelector("img")?.src).toBe("data:image/jpeg;base64,cmVm");
  const send = screen.getByRole("button", { name: "确认发送并改图" });
  fireEvent.click(send);
  fireEvent.click(send);
  await screen.findByText("修改结果");
  expect(invoke).toHaveBeenCalledWith(
    "image_generation_preview",
    expect.objectContaining({
      reference: {
        kind: "managed",
        projectId: "inbox",
        documentId: "board",
        hash: "verified-hash",
      },
      prompt: "只改成靛蓝色",
    }),
  );
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([op]) => op === "image_generation_preview"),
  ).toHaveLength(1);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([op]) => op === "image_generation_save"),
  ).toHaveLength(0);
});

it("can edit the previous result and reopen both versions, without regenerating them", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  const first = "data:image/png;base64,AQ==",
    second = "data:image/png;base64,Ag==";
  let attempts = 0;
  vi.mocked(invoke).mockImplementation(async (op, ...args) => {
    if (op === "image_generation_preview")
      return ++attempts === 1 ? first : second;
    return original(op, ...args);
  });
  Object.defineProperty(crypto, "subtle", {
    configurable: true,
    value: (await import("node:crypto")).webcrypto.subtle,
  });
  setup();
  await makePreview();
  fireEvent.click(screen.getByRole("button", { name: "基于这版继续改" }));
  await screen.findByText("gpt-image-test");
  fireEvent.change(screen.getByLabelText("修改要求"), {
    target: { value: "violet" },
  });
  fireEvent.click(screen.getByRole("button", { name: "核对参考图与服务" }));
  fireEvent.click(screen.getByRole("button", { name: "确认发送并改图" }));
  await screen.findByText("修改结果");
  expect(invoke).toHaveBeenCalledWith(
    "image_generation_preview",
    expect.objectContaining({
      reference: { kind: "pixels", url: first },
      prompt: "violet",
    }),
  );
  const selector = screen.getByLabelText("结果版本") as HTMLSelectElement;
  fireEvent.change(selector, { target: { value: selector.options[0].value } });
  expect(screen.getByAltText("Lamp").getAttribute("src")).toBe(first);
  fireEvent.change(selector, { target: { value: selector.options[1].value } });
  expect(screen.getByAltText("violet").getAttribute("src")).toBe(second);
  const compare = screen.getByLabelText("对照图片");
  fireEvent.change(compare, {target: {value:selector.options[0].value}});
  expect(screen.getByText("对照候选")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"查看原始大小"}));
  expect(screen.getByRole("button",{name:"适应窗口"}).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByAltText("violet").closest("[data-actual-size=true]")).toBeTruthy();
  expect(attempts).toBe(2);
});

it("uses the chosen local preview without sending its path and preserves the draft on rejection", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  const dialog = await import("@tauri-apps/plugin-dialog");
  const picker = vi
    .mocked(dialog.open)
    .mockResolvedValue("/private/fixture/my-board.png");
  const pixels = "data:image/jpeg;base64,AQID";
  Object.defineProperty(crypto, "subtle", {
    configurable: true,
    value: (await import("node:crypto")).webcrypto.subtle,
  });
  vi.mocked(invoke).mockImplementation(async (op, ...args) => {
    if (op === "media_preview") return pixels;
    if (op === "image_generation_preview")
      throw Error("This model does not support edits");
    return original(op, ...args);
  });
  try {
    setup();
    await screen.findByText("gpt-image-test");
    fireEvent.click(screen.getByRole("button", { name: "参考图改图" }));
    fireEvent.click(screen.getByRole("button", { name: "选择本地图片" }));
    await screen.findByAltText("my-board.png");
    fireEvent.change(screen.getByLabelText("修改要求"), {
      target: { value: "换颜色" },
    });
    fireEvent.click(screen.getByRole("button", { name: "核对参考图与服务" }));
    fireEvent.click(screen.getByRole("button", { name: "确认发送并改图" }));
    await screen.findByRole("alert");
    expect(screen.getByAltText("my-board.png").getAttribute("src")).toBe(
      pixels,
    );
    expect(
      (screen.getByLabelText("修改要求") as HTMLTextAreaElement).value,
    ).toBe("换颜色");
    const calls = vi
      .mocked(invoke)
      .mock.calls.filter(([op]) => op === "image_generation_preview");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({
      reference: { kind: "pixels", url: pixels },
    });
    expect(JSON.stringify(calls[0][1])).not.toContain("/private/");
  } finally {
    picker.mockRestore();
  }
});

it("keeps the latest chosen reference when switching between edit and text modes", async () => {
  const docs = ["A", "B"].map((id) => ({
    id,
    projectId: "switch",
    title: id + ".png.md",
    path: id + ".png.md",
    status: "ready" as const,
    updated: 0,
    opened: 0,
    source: "",
  }));
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, ...args) =>
    cmd === "assistant_image_preview"
      ? { url: "data:image/png;base64,AA", hash: "hash" }
      : original(cmd, ...args),
  );
  render(
    <ImageGeneration
      projects={[{ id: "switch", title: "space" }]}
      projectId="switch"
      documents={docs}
      initialReference={docs[0]}
      onRefresh={async () => {}}
      onOpen={() => {}}
      onClose={() => {}}
    />,
  );
  await screen.findByAltText("A.png");
  fireEvent.change(screen.getByLabelText("空间图片"), {
    target: { value: "B" },
  });
  await screen.findByAltText("B.png");
  fireEvent.click(screen.getByRole("button", { name: "文字生图" }));
  fireEvent.click(screen.getByRole("button", { name: "参考图改图" }));
  expect(screen.getByAltText("B.png")).toBeTruthy();
  expect((screen.getByLabelText("空间图片") as HTMLSelectElement).value).toBe(
    "B",
  );
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([op]) => op === "assistant_image_preview"),
  ).toHaveLength(2);
});

it("edits the approved note occurrence and keeps the saved candidate available if the note changed", async () => {
  const target = { note: "weekly", revision: "saved", start: 52 };
  const replace = vi.fn().mockRejectedValueOnce(Error("笔记已经改变，请重新选择配图"));
  render(<ImageGeneration projects={[{ id: "inbox", title: "我的文档" }]} projectId="inbox"
    inlineReference={{ url: "data:image/png;base64,AA==", name: "报告插图", noteSource: { target, hash: "original" } }}
    onReplaceOccurrence={replace} onRefresh={async () => {}} onOpen={vi.fn()} onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("修改要求"), { target: { value: "改成紫色" } });
  await screen.findByText("gpt-image-test");
  fireEvent.click(screen.getByRole("button", {name:"核对参考图与服务"}));
  fireEvent.click(await screen.findByRole("button", {name:/确认发送|发送参考图|确认生成/}));
  await screen.findByRole("img", {name:"改成紫色"});
  expect(invoke).toHaveBeenCalledWith("image_generation_preview", expect.objectContaining({reference:{kind:"note",target,hash:"original"}}));
  fireEvent.click(screen.getByRole("button", {name:"只替换这里"}));
  await screen.findByText(/笔记已经改变/);
  expect(replace).toHaveBeenCalledWith(expect.objectContaining({id:"asset"}));
  expect(screen.getByRole("button",{name:"打开图片"})).toBeTruthy();
});

it("keeps a background chat preview independent and restores it without a second request", async () => {
  let finish!: (value:string)=>void;
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((cmd, ...args) => cmd === "image_generation_preview"
    ? new Promise(resolve => { finish=resolve; }) : original(cmd,...args));
  render(<ImageGeneration conversationId="chat-a" projects={[{id:"inbox",title:"默认"}]}
    projectId="inbox" onOpen={vi.fn()} onClose={vi.fn()} onRefresh={async()=>{}} />);
  await screen.findByText(config.model);
  fireEvent.change(screen.getByLabelText("图片描述"),{target:{value:"Paper bird"}});
  fireEvent.click(screen.getByRole("button",{name:"发送并生成 1 张"}));
  fireEvent.click(await screen.findByRole("button",{name:"后台生成"}));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("配图生成中")).toBeTruthy();
  finish("data:image/png;base64,AA");
  fireEvent.click(await screen.findByRole("button",{name:/配图已就绪/}));
  await screen.findByRole("img",{name:"Paper bird"});
  fireEvent.click(screen.getByRole("button",{name:"暂时收起"}));
  fireEvent.click(screen.getByRole("button",{name:/配图已就绪/}));
  await screen.findByRole("img",{name:"Paper bird"});
  expect(vi.mocked(invoke).mock.calls.filter(([op])=>op==="image_generation_preview")).toHaveLength(1);
  expect(vi.mocked(invoke).mock.calls.filter(([op])=>op==="image_generation_cancel")).toHaveLength(0);
});

it("shows full reference and explicit mask consent before any charge",async()=>{
  const source = {url:"data:image/png;base64,AQ==",name:"示意图"};
  render(<ImageGeneration inlineReference={source} projects={[{id:"inbox",title:"默认"}]}
    projectId="inbox" onOpen={vi.fn()} onClose={vi.fn()} onRefresh={async()=>{}} />);
  await screen.findByText(config.model);
  fireEvent.change(screen.getByLabelText("修改要求"),{target:{value:"换颜色"}});
  fireEvent.click(screen.getByLabelText("只替换框选区域"));
  fireEvent.click(screen.getByRole("button",{name:"核对参考图与服务"}));
  expect(screen.getByRole("dialog",{name:"发送这张参考图？"}).textContent).toContain("选区仅在本机合成");
  fireEvent.click(screen.getByRole("button",{name:"继续编辑"}));
  fireEvent.click(screen.getByLabelText(/同时发送区域遮罩/));
  fireEvent.click(screen.getByRole("button",{name:"核对参考图与服务"}));
  expect(screen.getByRole("dialog",{name:"发送这张参考图？"}).textContent).toContain("整张参考图、区域遮罩与修改要求");
  expect(vi.mocked(invoke).mock.calls.some(([op])=>op==="image_generation_preview")).toBe(false);
});

it("clears an unsaved key on switching from generation to another editing service", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd,...args)=>cmd==="image_generation_settings"
    ? {config,editConfig:{...config,model:"other-edit",baseUrl:"https://other.invalid/v1"},chatEnabled:false,hasKey:false}
    : original(cmd,...args));
  setup();
  fireEvent.click(await screen.findByText(config.model));
  fireEvent.change(screen.getByLabelText("API Key"),{target:{value:"private-fixture"}});
  fireEvent.click(screen.getByRole("button",{name:"参考图改图"}));
  fireEvent.click(await screen.findByText("other-edit"));
  expect((screen.getByLabelText("API Key") as HTMLInputElement).value).toBe("");
});
