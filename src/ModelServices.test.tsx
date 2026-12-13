// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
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
  const ui = render(
    <SettingsModal value={c} onClose={vi.fn()} onSave={vi.fn()} />,
  );
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(ui.getByRole("button", { name: "测试" }));
  const b = ui.getByRole("button", { name: "Provider B" });
  expect(b.matches(":disabled")).toBe(true);
  finish([]);
  await waitFor(() =>
    expect(ui.getByRole("status").textContent).toMatch(
      /sample-chat.*连接成功.*ms/,
    ),
  );
  expect(b.matches(":disabled")).toBe(false);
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
