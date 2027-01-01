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
 expect(ui.queryByText("qwen3-vl")).toBeNull();
 fireEvent.click(button("只看推荐 · 多模态"));
 fireEvent.click(button("qwen3-vl"));
 expect(ui.getByText(/已选 2 · 筛选外 1/)).toBeTruthy();
 fireEvent.click(button("预览添加"));
 fireEvent.click(button("确认添加"));
 fireEvent.click(button("保存设置"));
 await waitFor(()=>expect(onSave).toHaveBeenCalled());
 const commands=invoke.mock.calls;
 expect(commands.map(c=>c[0])).toEqual(["model_catalog_probe","model_catalog_save"]);
 const {catalog}=commands[1][1];
 expect(catalog.defaults).toEqual({});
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

test("editing a URL during directory discovery cancels it, ignores late results, and clears the draft key", async () => {
  const { ui, button, input, edit, onSave } = openSettings();
  edit("服务模板", "AIHubMix");
  const provider = within(input("API Base URL").closest("fieldset")!);
  const key = provider.getByLabelText("API Key") as HTMLInputElement;
  fireEvent.change(key, { target: { value: "fixture-old-key" } });
  let resolve!: (ids: string[]) => void;
  const first = new Promise<string[]>((done) => { resolve = done; });
  invoke.mockImplementationOnce(() => first)
    .mockResolvedValueOnce(null) // cancel
    .mockResolvedValueOnce(["new-model"])
    .mockResolvedValueOnce(base);
  fireEvent.click(button("获取模型"));
  edit("API Base URL", "https://new.test/v1");
  expect(key.value).toBe("");
  expect(invoke.mock.calls[1][0]).toBe("cancel_provider_test");
  fireEvent.click(button("获取模型"));
  await ui.findByRole("button", {name:"new-model"});
  resolve(["old-model"]);
  await first;
  expect(ui.queryByText("old-model")).toBeNull();
  expect(invoke.mock.calls[2][1]).toMatchObject({
    key: null, usage: "discover", service: { address: "https://new.test/v1" },
  });
  fireEvent.click(button("关闭目录"));
  fireEvent.click(button("保存设置"));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(invoke.mock.calls[3][1].keys).toEqual({});
});

test("directory sync never deletes missing IDs or truncates a batch over 512 models", async () => {
  const service: ModelService = {
    id: "saved", name:"目录服务", address:"https://models.test/v1", enabled:true, hasKey:true,
    models:Array.from({length:511}, (_,i)=>({
      id:"private-"+i, reference:"same:"+i, uses:["chat"]
    })),
  };
  const value = { ...base, modelCatalog:{revision:1, services:[service], defaults:{}} };
  const ui=render(<SettingsModal value={value} onClose={vi.fn()} onSave={vi.fn()}/>);
  const button=(name:string)=>ui.getByRole("button",{name});
  invoke.mockResolvedValue({
    ids:["gpt-one","gpt-two"], partial:true, duplicates:3, declared:{"gpt-one":["vision"]},
  });
  fireEvent.click(button("获取模型"));
  await ui.findByText(/目录不完整.*已去重 3/);
  expect(ui.getByLabelText("服务声明 · 读图")).toBeTruthy();
  fireEvent.click(button("选择整组 · GPT"));
  fireEvent.click(button("预览添加"));
  expect(ui.getByText(/超出上限 1/)).toBeTruthy();
  expect(button("确认添加").matches(":disabled")).toBe(true);
  fireEvent.click(button("取消选择 gpt-one"));
  fireEvent.click(button("确认添加"));
  expect(ui.getByText("private-0")).toBeTruthy();
  expect(ui.getByText("512")).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(1);
});

test("service and model removal keep defaults intact until an explicit replacement", async () => {
  const service: ModelService={
    id:"stable", name:"常用服务", address:"https://models.test/v1",enabled:true,hasKey:true,
    models:[{id:"default-chat",uses:["chat"],reference:"default"}],
  };
  const value = {...base, modelCatalog:{revision:1, services:[service], defaults:{chat:"default"}}};
  const ui=render(<SettingsModal value={value} onClose={vi.fn()} onSave={vi.fn()}/>);
  const button=(name:string)=>ui.getByRole("button",{name});
  for(const action of [()=>button("移除模型 default-chat"),()=>ui.getByRole("checkbox",{name:"启用"})]){
    fireEvent.click(action());
    expect((ui.getByLabelText("问答") as HTMLSelectElement).value).toBe("default");
    expect(ui.getByRole("alert").textContent).toContain("请先在默认模型中改选");
    fireEvent.click(button("常用服务"));
    expect(ui.getByText("default-chat")).toBeTruthy();
  }
  expect(invoke).not.toHaveBeenCalled();
});

test("a partial directory selection survives sync failures and can be discarded without saving", async () => {
  const {ui, button, edit, onClose} =openSettings();
  edit("服务模板","AIHubMix");
  invoke.mockResolvedValueOnce(Array.from({length:2001},(_,i)=>"model-"+i))
    .mockRejectedValueOnce("429");
  fireEvent.click(button("获取模型"));
  await ui.findByText(/目录不完整/);
  edit("筛选服务端模型","model-1999");
  fireEvent.click(button("model-1999"));
  fireEvent.click(button("同步"));
  expect((await ui.findByRole("alert")).textContent).toContain("请求受限");
  fireEvent.keyDown(document,{key:"Escape"});
  fireEvent.click(button("继续选择"));
  expect(button("model-1999").getAttribute("aria-pressed")).toBe("true");
  fireEvent.keyDown(document,{key:"Escape"});
  fireEvent.click(button("放弃选择"));
  expect(ui.queryByText("model-1999")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(onClose).not.toHaveBeenCalled();
});

test("a competing catalog save rebases only additive edits, retains foreign defaults, and waits for review", async () => {
  const service: ModelService={id:"a",name:"Gateway",address:"https://models.test/v1",hasKey:true,enabled:true,models:[]};
  const initial = {...base,modelCatalog:{revision:2, services:[service],defaults:{}}};
  const latest=structuredClone(initial);
  latest.modelCatalog.revision++;
  const foreign = await modelReference(service,"other");
  latest.modelCatalog.services[0].models.push({id:"other",reference:foreign,uses:["chat"]});
  latest.modelCatalog.defaults={chat:foreign};
  invoke.mockResolvedValueOnce({latest}).mockResolvedValueOnce(latest);
  const onSave = vi.fn();
  const ui=render(<SettingsModal value={initial} onClose={vi.fn()} onSave={onSave}/>);
  const click=(name:string)=>fireEvent.click(ui.getByRole("button",{name}));
  fireEvent.change(ui.getByLabelText("模型 ID"),{target:{value:"mine"}});
  click("添加");
  click("保存设置");
  expect((await ui.findByRole("alert")).textContent).toContain("合入最新草稿");
  expect(ui.getByText("other", {selector:"strong"})).toBeTruthy();
  expect(ui.getByText("mine", {selector:"strong"})).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(onSave).not.toHaveBeenCalled();
  click("保存设置");
  await waitFor(()=>expect(onSave).toHaveBeenCalled());
  const catalog=invoke.mock.calls[1][1].catalog;
  expect(catalog.services[0].models.map((m:{id:string})=>m.id)).toEqual(["other","mine"]);
  expect(catalog.defaults).toEqual({chat:foreign});
  expect(catalog.revision).toBe(3);
});

test("a concurrent destination change must not retarget an unsaved addition or its secret", async () => {
  const service: ModelService={id:"a",name:"Gateway",address:"https://models.test/v1",hasKey:true,enabled:true,models:[]};
  const value={...base,modelCatalog:{revision:2, services:[service],defaults:{}}};
  const latest={...base,modelCatalog:{revision:3,services:[{...service,address:"https://other.test/v1"}],defaults:{}}};
  invoke.mockResolvedValueOnce({latest});
  const ui=render(<SettingsModal value={value} onClose={vi.fn()} onSave={vi.fn()}/>);
  fireEvent.change(ui.getByLabelText("模型 ID"),{target:{value:"mine"}});
  fireEvent.click(ui.getByRole("button",{name:"添加"}));
  fireEvent.click(ui.getByRole("button",{name:"保存设置"}));
  expect((await ui.findByRole("alert")).textContent).toContain("未覆盖新配置");
  expect((ui.getByLabelText("API Base URL") as HTMLInputElement).value).toBe(service.address);
  expect(ui.getByText("mine",{selector:"strong"})).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(1);
});

test("explicit negative capability beats family inference and still allows unknown IDs", async () => {
  const {ui, button, edit} = openSettings();
  edit("服务模板", "AIHubMix");
  const denied = ["gpt-5-textonly", "acme-vl", "acme-new-visionless"];
  const unknown = "private-custom";
  invoke.mockResolvedValue({
    ids: [...denied, unknown, "gpt-5-ok"], partial: false, duplicates: 0,
    declared: {"gpt-5-textonly": ["chat"]}, denied: Object.fromEntries(denied.map(id => [id, ["vision"]])),
  });
  fireEvent.click(button("获取模型"));
  await ui.findByText("gpt-5-ok");
  const usage = ui.getByRole("combobox", {name: "模型用途"});
  fireEvent.change(usage, {target: {value:"vision"}});
  for (const id of denied) expect(button(id).matches(":disabled")).toBe(true);
  expect(button(unknown).matches(":disabled")).toBe(false);
  fireEvent.click(button("只看推荐 · 多模态"));
  for (const id of denied) expect(ui.queryByText(id)).toBeNull();
  expect(ui.getByText("gpt-5-ok")).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(1);
});

test("manual and first-chat entry enforce UTF-8 bytes before saving the catalog", async () => {
  const limit = "模".repeat(85) + "a";
  const ui = render(<SettingsModal chatSetupOnly value={base} onSave={vi.fn()} onClose={vi.fn()} />);
  fireEvent.change(ui.getByLabelText("服务模板"), {target:{value:"DeepSeek"}});
  const input = ui.getByLabelText("模型 ID");
  const add = ui.getByRole("button", {name:"添加"});
  fireEvent.change(input, {target:{value:limit+"a"}});
  expect(add.matches(":disabled")).toBe(true);
  expect(ui.getByText(/256 个 UTF-8 字节/)).toBeTruthy();
  fireEvent.keyDown(input, {key:"Enter"});
  fireEvent.click(ui.getByRole("button", {name:"保存并返回对话"}));
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.change(input, {target:{value:limit}});
  expect(add.matches(":disabled")).toBe(false);
  fireEvent.click(add);
  expect(ui.queryByText(/256 个 UTF-8 字节/)).toBeNull();
});

test("a refreshed denial blocks a pending addition without changing existing assignments", async () => {
  const service: ModelService = {
    id:"stable", name:"Gateway", address:"https://models.test/v1", enabled:true, hasKey:true,
    models:[{id:"gpt-5-old",reference:"old",uses:["vision"]}],
  };
  const value ={...base,modelCatalog:{revision:1,services:[service],defaults:{vision:"old"}}};
  const ui = render(<SettingsModal value={value} onClose={vi.fn()} onSave={vi.fn()}/>);
  const button=(name:string)=>ui.getByRole("button",{name});
  const page = {ids:["gpt-5-old","gpt-5-new"],partial:false,duplicates:0,declared:{}};
  invoke.mockResolvedValueOnce(page).mockResolvedValueOnce({
    ...page, denied: {"gpt-5-new":["vision"],"gpt-5-old":["vision"]},
  });
  fireEvent.click(button("获取模型"));
  await ui.findByText("gpt-5-new");
  fireEvent.change(ui.getByRole("combobox", {name:"模型用途"}), {target:{value:"vision"}});
  fireEvent.click(button("gpt-5-new"));
  fireEvent.click(button("同步"));
  await waitFor(()=>expect(button("gpt-5-new").matches(":disabled")).toBe(true));
  expect(button("gpt-5-old").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(button("预览添加"));
  expect(button("确认添加").matches(":disabled")).toBe(true);
  expect(ui.getByText(/服务已声明不支持/)).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(2);
});

test("directory batches reject overlong IDs before presenting the selection", async () => {
  const {ui,button,edit} = openSettings();
  edit("服务模板","AIHubMix");
  const id = "模".repeat(85);
  invoke.mockResolvedValueOnce([id, id+"a", id+"ab", "invalid\u0001id"]);
  fireEvent.click(button("获取模型"));
  await ui.findByText(/已跳过无效模型 ID.*2$/);
  expect(button(id)).toBeTruthy();
  expect(button(id+"a")).toBeTruthy();
  expect(ui.queryByText(id+"ab")).toBeNull();
  expect(ui.queryByText("invalid\u0001id")).toBeNull();
});
