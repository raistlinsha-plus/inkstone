// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { defaultRerankProvider, type Settings } from "./types";
import { modelReference, type ModelService } from "./modelCatalog";
import SettingsModal from "./SettingsModal";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const provider = {
  enabled: false,
  baseUrl: "https://example.test/v1",
  model: "",
  dimensions: null,
  maxInputChars: 1800,
  batchSize: 8,
  contextChars: 16000,
};
const base: Settings = {
  embedding: { ...provider },
  chat: { ...provider },
  rerank: defaultRerankProvider,
  hasRerankKey: false,
  hasEmbeddingKey: false,
  hasChatKey: false,
  modelCatalog: { revision: 0, services: [], defaults: {} },
};
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  invoke.mockReset();
});
test("first chat uses a manual compatible model when discovery fails and returns to the draft", async () => {
  const onSave = vi.fn();
  invoke.mockImplementation((cmd: string) =>
    cmd === "model_catalog_probe"
      ? Promise.reject("此网关没有模型列表")
      : Promise.resolve(base),
  );
  const ui = render(
    <SettingsModal
      chatSetupOnly
      value={base}
      onSave={onSave}
      onClose={vi.fn()}
    />,
  );
  fireEvent.change(ui.getByLabelText("服务模板"), {
    target: { value: "DeepSeek" },
  });
  fireEvent.change(ui.getByLabelText("API Key"), {
    target: { value: "synthetic-key" },
  });
  fireEvent.click(ui.getByRole("button", { name: "获取模型" }));
  expect((await ui.findByRole("alert")).textContent).toContain(
    "此网关没有模型列表",
  );
  fireEvent.change(ui.getByLabelText("模型 ID"), {
    target: { value: "sample-chat" },
  });
  fireEvent.click(ui.getByRole("button", { name: "添加" }));
  fireEvent.click(ui.getByRole("button", { name: "保存并返回对话" }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(base));
  const args = invoke.mock.calls.find((c) => c[0] === "model_catalog_save")![1];
  const svc = args.catalog.services[0] as ModelService;
  expect(svc.name).toBe("DeepSeek");
  expect(args.keys[svc.id]).toBe("synthetic-key");
  expect(JSON.stringify(args.catalog)).not.toContain("synthetic-key");
  expect(args.catalog.defaults.chat).toBe(
    await modelReference(svc, "sample-chat"),
  );
  expect(invoke.mock.calls.map((c) => c[0])).toEqual([
    "model_catalog_probe",
    "model_catalog_save",
  ]);
});

test("defaults distinguish the same model ID across services, and changing chat preserves indexing choices", async () => {
  const settings = structuredClone(base);
  const services = await Promise.all(
    ["first", "second"].map(async (name) => {
      const s: ModelService = {
        id: name,
        name,
        address: "https://same.test/v1",
        enabled: true,
        hasKey: true,
        models: [],
      };
      const reference = await modelReference(s, "shared");
      s.models.push({ id: "shared", reference, uses: ["chat", "embedding"] });
      return s;
    }),
  );
  const [first, second] = services.map((s) => s.models[0].reference);
  settings.modelCatalog = {
    revision: 1,
    services,
    defaults: { chat: first, embedding: first },
  };
  invoke.mockResolvedValue(settings);
  const onSave = vi.fn();
  const ui = render(
    <SettingsModal value={settings} onClose={vi.fn()} onSave={onSave} />,
  );
  fireEvent.click(ui.getByRole("button", { name: "默认模型" }));
  fireEvent.change(ui.getByLabelText("问答"), { target: { value: second } });
  fireEvent.click(ui.getByRole("button", { name: "保存设置" }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(invoke.mock.calls[0][1].catalog.defaults).toEqual({
    chat: second,
    embedding: first,
  });
  expect(invoke).toHaveBeenCalledTimes(1);
});

test("an in-flight provider check locks its destination until its own response arrives", async () => {
  const c = structuredClone(base);
  const make = (name: string): ModelService => ({
    id: name,
    name,
    address: "https://example.test/v1",
    enabled: true,
    hasKey: true,
    models: [{ id: "sample-chat", reference: name, uses: ["chat"] }],
  });
  c.modelCatalog = {
    revision: 1,
    services: [make("Provider A"), make("Provider B")],
    defaults: { chat: "Provider A" },
  };
  let finish!: (value: string[]) => void;
  invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const onClose = vi.fn();
  const ui = render(
    <SettingsModal value={c} onClose={onClose} onSave={vi.fn()} />,
  );
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(ui.getByRole("button", { name: "测试" }));
  const b = ui.getByRole("button", { name: "Provider B" });
  const advanced = ui.getByRole("button", { name: "工作台与高级设置" });
  expect(advanced.matches(":disabled")).toBe(true);
  fireEvent.keyDown(ui.getByRole("dialog"), { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  expect(b.matches(":disabled")).toBe(true);
  finish([]);
  await waitFor(() =>
    expect(ui.getByRole("status").textContent).toMatch(
      /sample-chat.*连接成功.*ms/,
    ),
  );
  expect(b.matches(":disabled")).toBe(false);
  expect(advanced.matches(":disabled")).toBe(false);
  fireEvent.click(b);
  expect(ui.getByRole("status").textContent).toBe("");
});

test("first chat saves a typed chat ID without a separate Add click",async()=>{
 const onSave=vi.fn();
 invoke.mockResolvedValue(base);
 const ui=render(<SettingsModal chatSetupOnly value={base} onSave={onSave} onClose={vi.fn()}/>);
 fireEvent.change(ui.getByLabelText("API Base URL"),{target:{value:"http://127.0.0.1:11434/v1"}});
 fireEvent.change(ui.getByLabelText("模型 ID"),{target:{value:"local-chat"}});
 fireEvent.click(ui.getByRole("button",{name:"保存并返回对话"}));
 await waitFor(()=>expect(onSave).toHaveBeenCalled());
 const catalog=invoke.mock.calls.find(c=>c[0]==="model_catalog_save")![1].catalog;
 expect(catalog.services[0].models[0].id).toBe("local-chat");
 expect(catalog.defaults.chat).toBe(await modelReference(catalog.services[0],"local-chat"));
});

function openSettings() {
  const onClose = vi.fn();
  const onSave = vi.fn();
  const ui = render(
    <SettingsModal value={base} onClose={onClose} onSave={onSave} />,
  );
  const button = (name: string) => ui.getByRole("button", { name });
  const input = (label: string) => ui.getByLabelText(label) as HTMLInputElement;
  const edit = (label: string, value: string) =>
    fireEvent.change(input(label), { target: { value } });
  return { ui, button, input, edit, onClose, onSave };
}

test("advanced settings reuse one dialog and return focus and drafts on Back or Escape", () => {
  const { ui, button, input, edit, onClose } = openSettings();
  const dialog = ui.getByRole("dialog");
  const advanced = button("工作台与高级设置");
  edit("服务名称", "Test provider");
  edit("查找服务", "provider");
  edit("模型 ID", "pending-chat");
  for (const action of ["back", "escape"]) {
    fireEvent.click(advanced);
    expect(ui.getByRole("dialog", { hidden: true })).toBe(dialog);
    const back = button("返回模型服务");
    expect(document.activeElement).toBe(back);
    if (action === "back") fireEvent.click(back);
    else fireEvent.keyDown(back, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(ui.getByRole("dialog", { hidden: true })).toBe(dialog);
    expect(document.activeElement).toBe(advanced);
    expect(input("查找服务").value).toBe("provider");
    expect(input("服务名称").value).toBe("Test provider");
    expect(input("模型 ID").value).toBe("pending-chat");
  }
  fireEvent.keyDown(advanced, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled();
});

test("a pending model ID blocks the advanced save and returns to the service draft", async () => {
  invoke.mockResolvedValue(base);
  const { ui, button, input, edit, onSave } = openSettings();
  edit("模型 ID", "pending-chat");
  fireEvent.click(button("工作台与高级设置"));
  expect(input("每批切片数").matches(":disabled")).toBe(true);
  expect(ui.queryByRole("button", { name: "保存设置" })).toBeNull();
  fireEvent.click(button("查看更改"));
  expect(input("模型 ID").value).toBe("pending-chat");
  edit("服务名称", "Test provider");
  edit("API Base URL", "https://example.test/v1");
  fireEvent.click(button("添加"));
  fireEvent.click(button("保存设置"));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(base));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0][0]).toBe("model_catalog_save");
  expect(invoke.mock.calls[0][1].catalog.services[0].models).toMatchObject([
    { id: "pending-chat", uses: ["chat"] },
  ]);
});

test("an advanced parameter draft blocks service changes and saves only via advanced settings", async () => {
  invoke.mockResolvedValue(base);
  const { ui, button, input, edit, onSave } = openSettings();
  fireEvent.click(button("工作台与高级设置"));
  fireEvent.click(ui.getByText("高级参数"));
  edit("每批切片数", "12");
  fireEvent.click(button("返回模型服务"));
  expect(input("服务名称").matches(":disabled")).toBe(true);
  expect(button("添加服务").matches(":disabled")).toBe(true);
  expect(ui.queryByRole("button", { name: "保存设置" })).toBeNull();
  fireEvent.click(button("返回高级设置"));
  expect(input("每批切片数").value).toBe("12");
  fireEvent.click(button("保存设置"));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(base));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[0][0]).toBe("save_settings");
  expect(invoke.mock.calls[0][1].value.embedding.batchSize).toBe(12);
});

test("a pending advanced check blocks Back, Escape and backdrop dismissal until it finishes", async () => {
  let finish!: (message: string) => void;
  invoke.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      finish = resolve;
    }),
  );
  const { ui, button, onClose } = openSettings();
  const dialog = ui.getByRole("dialog");
  fireEvent.click(button("工作台与高级设置"));
  fireEvent.click(button("测试连接"));
  expect(dialog.getAttribute("aria-busy")).toBe("true");
  for (const name of ["返回模型服务", "默认模型", "关闭设置", "取消", "保存设置"]) {
    expect(button(name).matches(":disabled")).toBe(true);
  }
  expect(button("停止测试").matches(":disabled")).toBe(false);
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent.mouseDown(dialog.parentElement!);
  expect(onClose).not.toHaveBeenCalled();
  expect(button("返回模型服务").matches(":disabled")).toBe(true);
  finish("test complete");
  await ui.findByText("test complete");
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(document.activeElement).toBe(button("工作台与高级设置"));
  expect(onClose).not.toHaveBeenCalled();
});

test("changing the service URL clears its temporary key before discovery", async () => {
  invoke.mockResolvedValue([]);
  const { ui, button, input, edit } = openSettings();
  edit("API Base URL", "https://one.test/v1");
  const service = within(input("API Base URL").closest("fieldset")!);
  const key = service.getByLabelText<HTMLInputElement>("API Key");
  fireEvent.change(key, { target: { value: "synthetic-key" } });
  expect(key.value).toBe("synthetic-key");
  edit("API Base URL", "https://two.test/v1");
  expect(key.value).toBe("");
  fireEvent.click(button("获取模型"));
  await ui.findByText(/可选模型/);
  expect(invoke).toHaveBeenCalledWith(
    "model_catalog_probe",
    expect.objectContaining({
      service: expect.objectContaining({ address: "https://two.test/v1" }),
      key: null,
    }),
  );
});

test("an unadded ID stays on its own provider until reviewed", () => {
  const { ui, button, input, edit } = openSettings();
  edit("服务名称", "Provider A");
  edit("模型 ID", "pending");
  fireEvent.click(button("添加服务"));
  expect(input("模型 ID").value).toBe("");
  edit("服务名称", "Provider B");
  fireEvent.click(button("保存设置"));
  expect(ui.getByRole("alert").textContent).toMatch(/先添加/);
  expect(input("服务名称").value).toBe("Provider A");
  expect(input("模型 ID").value).toBe("pending");
  expect(invoke).not.toHaveBeenCalled();
});

test("reverting a service edit releases the advanced fields without saving", () => {
  const { button, input, edit } = openSettings();
  const original = input("服务名称").value;
  edit("服务名称", "Temporary");
  edit("服务名称", original);
  fireEvent.click(button("工作台与高级设置"));
  expect(input("每批切片数").matches(":disabled")).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
});

test("discovery ranks suggestions but only assigns explicit roles and never probes a paid endpoint", async()=>{
 invoke.mockImplementation((cmd)=>cmd==="model_catalog_probe"?Promise.resolve(["secret-custom","gpt-image-1","veo-3.1","qwen3-vl","text-embedding-3"]):Promise.resolve(base));
 const {ui,button,edit,onSave}=openSettings();
 edit("服务模板","AIHubMix");
 fireEvent.change(within(ui.getByLabelText("API Base URL").closest("fieldset")!).getByLabelText("API Key"),{target:{value:"fake-only"}});
 fireEvent.click(button("获取模型"));
 await ui.findByText("veo-3.1");
 const usage=ui.getByRole("combobox",{name:"模型用途"});
 fireEvent.change(usage,{target:{value:"video"}});
 fireEvent.click(button("只看推荐 · 视频生成"));
 expect(ui.queryByText("qwen3-vl")).toBeNull();
 fireEvent.click(button("veo-3.1"));
 fireEvent.change(usage,{target:{value:"vision"}});
 fireEvent.click(button("qwen3-vl"));
 fireEvent.click(button("保存设置"));
 await waitFor(()=>expect(onSave).toHaveBeenCalled());
 const commands=invoke.mock.calls;
 expect(commands.map(c=>c[0])).toEqual(["model_catalog_probe","model_catalog_save"]);
 const {catalog}=commands[1][1];
 expect(Object.keys(catalog.defaults).sort()).toEqual(["video","vision"]);
 expect(catalog.services[0].models.map((m:{uses:string[]})=>m.uses)).toEqual([["video"],["vision"]]);
});

test("first chat reuses an embedding service and discards the empty quick-setup row", async () => {
  const settings = structuredClone(base);
  const service: ModelService = {
    id: "existing",
    name: "已有服务",
    address: "https://models.example.test/v1",
    enabled: true,
    hasKey: true,
    models: [],
  };
  const embedding = await modelReference(service, "embedding-model");
  service.models.push({id:"embedding-model", reference:embedding, uses:["embedding"]});
  settings.modelCatalog = { revision: 1, services: [service], defaults: { embedding } };
  const onSave = vi.fn();
  invoke.mockImplementation(async (command: string) =>
    command === "model_catalog_probe" ? ["qwen4-35b-a3b"] : settings,
  );
  const ui = render(
    <SettingsModal chatSetupOnly value={settings} onSave={onSave} onClose={vi.fn()} />,
  );
  fireEvent.click(ui.getByRole("button", { name: "已有服务" }));
  fireEvent.click(ui.getByRole("button", { name: "获取模型" }));
  fireEvent.click(await ui.findByRole("button", { name: "qwen4-35b-a3b" }));
  fireEvent.click(ui.getByRole("button", { name: "保存并返回对话" }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  const saved = invoke.mock.calls.find(([op]) => op === "model_catalog_save")![1];
  expect(saved.catalog.services).toHaveLength(1);
  expect(saved.catalog.services[0].id).toBe("existing");
  expect(saved.catalog.defaults).toEqual({
    embedding,
    chat: await modelReference(service, "qwen4-35b-a3b"),
  });
  expect(saved.keys).toEqual({});
});

test("a partially entered key on another service cannot disappear silently", async () => {
  const ui = render(
    <SettingsModal value={base} onSave={vi.fn()} onClose={vi.fn()} />,
  );
  fireEvent.change(within(ui.container.querySelector<HTMLElement>(".mc-content:not([hidden])")!).getByLabelText("API Key"), { target: { value: "fixture" } });
  fireEvent.click(ui.getByRole("button", { name: "添加服务" }));
  fireEvent.change(ui.getByLabelText("服务模板"), { target: { value: "DeepSeek" } });
  fireEvent.click(ui.getByRole("button", { name: "保存设置" }));
  expect((await ui.findByRole("alert")).textContent).toContain("请填写完整的服务地址");
  expect(invoke).not.toHaveBeenCalled();
});
