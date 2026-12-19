// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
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
import { setLanguagePreference } from "./i18n";
test.each(["zh-CN", "en"] as const)(
  "editing default embedding URL in %s",
  async (lang) => {
    setLanguagePreference(lang);
    const settings = structuredClone(base);
    const svc: ModelService = {
      id: "svc1",
      name: "Test",
      address: "https://old.example.test/v1",
      enabled: true,
      hasKey: false,
      models: [],
    };
    const reference = await modelReference(svc, "shared");
    svc.models.push({ id: "shared", reference, uses: ["chat", "embedding"] });
    settings.modelCatalog = {
      revision: 1,
      services: [svc],
      defaults: { embedding: reference, chat: reference },
    };
    invoke.mockResolvedValue(settings);
    const onSave = vi.fn();
    const ui = render(
      <SettingsModal value={settings} onClose={vi.fn()} onSave={onSave} />,
    );
    const content = within(
      ui.container.querySelector<HTMLElement>(".mc-content:not([hidden])")!,
    );
    fireEvent.change(content.getByLabelText("API Base URL"), {
      target: { value: "https://new.example.test/v1" },
    });
    const save = () =>
      fireEvent.click(
        ui.getByRole("button", {
          name: lang === "en" ? "Save settings" : "保存设置",
        }),
      );
    save();
    const msg = await ui.findByRole("alert");
    const box = ui.queryByRole("checkbox", {
      name: /已有向量|Existing vectors/,
    });
    expect(msg.textContent).toMatch(/请确认向量|Confirm the effect/);
    expect(box).not.toBeNull();
    if (box) fireEvent.click(box);
    fireEvent.click(ui.getByRole("button", { name: "Test" }));
    fireEvent.change(content.getByLabelText("API Base URL"), {
      target: { value: "https://final.example.test/v1" },
    });
    save();
    const changed = await ui.findByRole("checkbox", {
      name: /已有向量|Existing vectors/,
    });
    expect((changed as HTMLInputElement).checked).toBe(false);
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(changed);
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls.length).toBe(1);
  },
);
