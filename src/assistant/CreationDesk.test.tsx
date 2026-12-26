// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  render,
  fireEvent,
  screen,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import ImageGeneration from "./ImageGeneration";
import {
  defaults,
  loadRecipes,
  storeRecipes,
  type VideoRun,
} from "./creationFlow";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (s: string) => "asset://localhost/" + s,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: vi.fn().mockResolvedValue(true),
}));

const model = {
  model: "clip",
  reference: "saved",
  baseUrl: "https://provider.invalid/v1",
};
const run: VideoRun = {
  id: "job-1",
  modelReference: model.reference,
  model: model.model,
  createdAt: Date.now(),
  hasImage: false,
  prompt: "Water moves",
  duration: 4,
  size: "1280x720",
  progress: 10,
  status: "queued",
};
const props = {
  projects: [{ id: "local", title: "My space" }],
  projectId: "local",
  conversationId: "chat-1",
  onOpen: vi.fn(),
  onClose: vi.fn(),
  onRefresh: vi.fn(async () => {}),
  onOpenSettings: vi.fn(),
};
const calls = (cmd: string) =>
  vi.mocked(invoke).mock.calls.filter(([x]) => x === cmd);
const btn = (name: string | RegExp) => screen.findByRole("button", { name });
const click = async (name: string | RegExp) => fireEvent.click(await btn(name));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const url = "data:image/png;base64,AQ==";

beforeEach(() => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "image_generation_settings")
      return {
        config: { baseUrl: model.baseUrl, model: "image", useChatKey: true },
        chatEnabled: true,
        hasKey: true,
        chatBaseUrl: model.baseUrl,
      };
    if (cmd === "library_layout") return { folders: [], locations: {} };
    if (cmd === "image_generation_preview") return url;
    if (cmd === "creation_put") return true;
    if (cmd === "creation_list") return [];
    if (cmd === "studio_reel") return {revision:0,title:"",shots:[]};
    if (cmd === "video_models") return [model];
    if (cmd === "video_list") return [run];
    if (cmd === "video_create") return run;
    if (cmd === "video_check") return { ...run, status: "completed" };
    if (cmd === "video_download") return { ...run, status: "downloaded" };
    if (cmd === "video_preview") return "clip.mp4";
    if (cmd === "video_export") return true;
    throw Error(cmd);
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

it("saves a reviewable candidate in the source space and restores it after closing, without resending", async () => {
  const view = render(<ImageGeneration {...props} />);
  await screen.findByText("image");
  change("图片描述", "a lantern");
  await click("发送并生成 1 张");
  await screen.findByText(/已留在本机/);
  const saved = calls("creation_put")[0][1] as {
    id: string;
    projectId: string;
    version: Record<string, unknown>;
  };
  expect(saved.projectId).toBe("local");
  expect(saved.version).toMatchObject({ url, prompt: "a lantern" });
  expect(saved.version).not.toHaveProperty("before");
  expect(saved.version).not.toHaveProperty("config");
  await click("关闭");
  expect(props.onClose).toHaveBeenCalledOnce();
  view.unmount();
  const old = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, ...args) => {
    if (cmd === "creation_list")
      return [
        {
          id: saved.id,
          prompt: "a lantern",
          model: "image",
          createdAt: Date.now(),
        },
      ];
    if (cmd === "creation_get") return saved.version;
    return old(cmd, ...args);
  });
  render(<ImageGeneration {...props} />);
  await click("最近创作");
  await click(/^a lantern/);
  expect((await screen.findByAltText("a lantern")).getAttribute("src")).toBe(
    url,
  );
  expect(calls("image_generation_preview")).toHaveLength(1);
  expect(calls("image_generation_save")).toHaveLength(0);
});

it("only serializes template fields, scoped per space", () => {
  const recipe = {
    ...defaults()[0],
    apiKey: "never",
    imageUrl: url,
    account: "x",
  };
  storeRecipes("first", [recipe]);
  expect(loadRecipes("first")).toEqual([defaults()[0]]);
  expect(loadRecipes("other")).toEqual([]);
  expect(localStorage.getItem(localStorage.key(0)!)).not.toContain("never");
});

it("lets the user step through a reusable image and motion template with no implicit video calls", async () => {
  render(<ImageGeneration {...props} />);
  await click("创作流程");
  await click("文字生图");
  change("模板名称", "Window");
  change("流程图片描述", "Wide shot");
  change("流程视频描述", "An owl blinks");
  await click("保存模板");
  await screen.findByText(/已保存到本机/);
  expect(loadRecipes("local")[0].video).toBe("An owl blinks");
  await click("设置第一步");
  expect((screen.getByLabelText("图片描述") as HTMLTextAreaElement).value).toBe(
    "Wide shot",
  );
  expect(calls("image_generation_preview")).toHaveLength(0);
  await click("发送并生成 1 张");
  await click("让这版动起来");
  expect((screen.getByLabelText("视频描述") as HTMLTextAreaElement).value).toBe(
    "An owl blinks",
  );
  expect(screen.getByRole("img").getAttribute("src")).toBe(url);
  expect(calls("video_create")).toHaveLength(0);
});

it("offers configuration and keeps the draft while refreshing video models", async () => {
  const old = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, ...args) =>
    cmd === "video_models" && calls("video_models").length === 1
      ? []
      : old(cmd, ...args),
  );
  const view = render(<ImageGeneration {...props} settingsRevision={1} />);
  await click("视频");
  await screen.findByText(/添加支持/);
  change("视频描述", "Light shifts");
  await click("模型设置");
  expect(props.onOpenSettings).toHaveBeenCalledOnce();
  view.rerender(<ImageGeneration {...props} settingsRevision={2} />);
  await screen.findByLabelText("视频模型");
  expect((screen.getByLabelText("视频描述") as HTMLTextAreaElement).value).toBe(
    "Light shifts",
  );
  expect(calls("video_create")).toHaveLength(0);
});

it("requires a review before sending and reuses the same job for check, download and export", async () => {
  render(<ImageGeneration {...props} />);
  await click("视频");
  await screen.findByLabelText("视频模型");
  change("视频描述", "Water moves");
  await click("核对视频请求");
  const send = await btn("确认发送并生成视频");
  expect(calls("video_create")).toHaveLength(0);
  fireEvent.click(send);
  fireEvent.click(send);
  await screen.findByText("排队中");
  expect(calls("video_create")).toHaveLength(1);
  expect(calls("video_create")[0][1]).toMatchObject({
    projectId: "local",
    prompt: "Water moves",
    duration: 4,
    size: "1280x720",
    modelReference: "saved",
  });
  await click("查看进度");
  await click("下载到本机");
  await screen.findByLabelText("短片预览");
  await click("导出 MP4");
  await screen.findByText("已导出 MP4");
  for (const cmd of ["video_check", "video_download", "video_export"])
    expect(calls(cmd)).toEqual([[cmd, { id: "job-1", projectId: "local" }]]);
  expect(calls("video_create")).toHaveLength(1);
});

it("reopens a queued job without even querying the API until requested", async () => {
  render(<ImageGeneration {...props} />);
  await click("最近创作");
  await click(/^Water moves/);
  await screen.findByText("排队中");
  expect(calls("video_check")).toHaveLength(0);
  await click("查看进度");
  await waitFor(() => expect(calls("video_check")).toHaveLength(1));
  expect(calls("video_create")).toHaveLength(0);
});
it("keeps an uncertain submission in history without retrying the charge", async () => {
  const prior = vi.mocked(invoke).getMockImplementation()!;
  let submitted: string | undefined;
  vi.mocked(invoke).mockImplementation(async (cmd, ...args) => {
    if (cmd === "video_create") {
      submitted = (args[0] as { requestId: string }).requestId;
      throw Error("Worker stopped");
    }
    if (cmd === "video_list")
      return [{ ...run, id: submitted, status: "unknown" }];
    if (cmd === "video_confirm_absent")
      return { ...run, prompt: "Water moves", id: submitted, status: "cleared" };
    return prior(cmd, ...args);
  });
  render(<ImageGeneration {...props} />);
  await click("视频");
  await screen.findByLabelText("视频模型");
  change("视频描述", "Water moves");
  await click("核对视频请求");
  await click("确认发送并生成视频");
  await screen.findByText("受理情况未知");
  expect(screen.getByRole("alert").textContent).toContain("未自动重发");
  expect(screen.queryByText("复用参数")).toBeNull();
  expect((screen.getByText("标记为未受理") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/我已向服务商核实/));
  await click("标记为未受理");
  await screen.findByText("已手动确认未受理");
  expect(calls("video_confirm_absent")).toHaveLength(1);
  await click("复用参数");
  expect((screen.getByLabelText("视频描述") as HTMLTextAreaElement).value).toBe(
    "Water moves",
  );
  expect(calls("video_create")).toHaveLength(1);
  expect(calls("video_check")).toHaveLength(0);
});

it("recovers a missing local clip using only the original download and reopens its preview", async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, ...args) => {
    if (cmd === "video_list") return [{ ...run, status: "downloaded" }];
    if (cmd === "video_preview" && calls("video_preview").length === 1)
      throw Error("Clip missing");
    return original(cmd, ...args);
  });
  render(<ImageGeneration {...props} />);
  await click("最近创作");
  await click(/^Water moves/);
  await click("重新下载");
  await screen.findByLabelText("短片预览");
  expect(calls("video_download")).toEqual([
    ["video_download", { id: "job-1", projectId: "local" }],
  ]);
  expect(calls("video_create")).toHaveLength(0);
  expect(calls("video_check")).toHaveLength(0);
});

it("remembers a refused submission after reopening and offers settings without automatically retrying", async () => {
  const prior = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, ...args) =>
    cmd === "video_list"
      ? [{ ...run, status: "rejected", rejectionCode: 401 }]
      : prior(cmd, ...args),
  );
  render(<ImageGeneration {...props} />);
  await click("最近创作");
  await click(/^Water moves/);
  await screen.findByText("提交被拒绝");
  expect(screen.getByRole("alert").textContent).toContain("HTTP 401");
  expect(screen.getByRole("alert").textContent).toContain("请检查 API 密钥");
  await click("检查模型设置");
  await waitFor(() => expect(props.onOpenSettings).toHaveBeenCalledOnce());
  expect(calls("video_create")).toHaveLength(0);
  expect(calls("video_check")).toHaveLength(0);
});

it("keeps composition presets visible in the prompt and never sends on selection", async () => {
  render(<ImageGeneration {...props} />);
  await screen.findByText(/生成 1 张，可能计费/);
  change("图片描述", "山间小屋");
  await click(/横版封面/);
  await click(/方形头像/);
  const prompt = screen.getByLabelText("图片描述") as HTMLTextAreaElement;
  expect(prompt.value).toBe("山间小屋\n构图建议 · 方形头像 1:1");
  await click(/方形头像/);
  expect(prompt.value).toBe("山间小屋");
  expect(calls("image_generation_preview")).toHaveLength(0);
});

it("plans a shot locally and never submits on handoff to video",async()=>{
  render(<ImageGeneration {...props}/>);
  await click("分镜");
  await click("添加第一个镜头");
  change("镜头描述","Waves at dusk");
  await click("复制镜头");
  await click("撤销");
  await click("前往视频核对");
  await screen.findByDisplayValue("Waves at dusk");
  expect(calls("studio_reel").at(-1)?.[1]).toMatchObject({projectId:"local",change:{shots:[{prompt:"Waves at dusk",frame:null}]}});
  expect(calls("video_create")).toHaveLength(0);
});

it("routes a matching queued shot back to its job without generating another",async()=>{
  render(<ImageGeneration {...props}/>);
  await click("分镜");
  await click("添加第一个镜头");
  change("镜头描述","Water moves");
  await click(/查看同参数记录/);
  expect(calls("video_create")).toHaveLength(0);
  expect(calls("video_check")).toHaveLength(0);
});

it("reviews template fields before replacing a custom workflow and supports undo without requests", async()=>{
  render(<ImageGeneration {...props}/>);
  await click("创作流程");
  change("流程图片描述","my unique image");
  const choose = () => fireEvent.change(screen.getByText("选择创作模板…").closest("select")!, {target:{value:"preset/0"}});
  choose();
  expect(screen.getByText("需重选参考图")).toBeTruthy();
  expect(screen.getByText(defaults()[0].image)).toBeTruthy();
  await click("保留当前描述");
  expect(screen.getByDisplayValue("my unique image")).toBeTruthy();
  choose();
  await click("确认套用");
  expect(screen.getByDisplayValue(defaults()[0].image)).toBeTruthy();
  await click("撤销套用");
  expect(screen.getByDisplayValue("my unique image")).toBeTruthy();
  expect(calls("image_generation_preview")).toHaveLength(0);
  expect(calls("video_create")).toHaveLength(0);
});
