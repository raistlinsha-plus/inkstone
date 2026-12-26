// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
afterEach(() => {
  vi.doUnmock("./locales/ui.json");
  vi.resetModules();
  localStorage.clear();
});
test("the default languages skip the large catalog and late loads respect the latest selection", async () => {
  const load = vi.fn(async () => ({
    default: {
      关闭: ["關閉", "閉じる", "닫기", "Cerrar", "Fermer", "Schließen"],
    },
  }));
  vi.doMock("./locales/ui.json", load);
  const m = await import("./i18n");
  await m.setLanguagePreference("en");
  await m.setLanguagePreference("zh-CN");
  expect(load).not.toHaveBeenCalled();
  m.setLanguagePreference("de");
  m.setLanguagePreference("en");
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  await m.localeReady();
  expect(m.translate("关闭", "Close")).toBe("Close");
  expect(document.documentElement.lang).toBe("en");
  m.setLanguagePreference("fr");
  await m.localeReady();
  expect(m.translate("关闭", "Close")).toBe("Fermer");
  expect(load).toHaveBeenCalledOnce();
});
test("a failed pack preserves the active language and never leaves startup pending", async () => {
  vi.doMock("./locales/ui.json", async () => {
    throw new Error("unavailable");
  });
  const m = await import("./i18n");
  await m.setLanguagePreference("en");
  localStorage.setItem("inkstone:language", "es");
  const stop = m.initializeLocale();
  await m.localeReady();
  expect(m.translate("关闭", "Close")).toBe("Close");
  expect(localStorage.getItem("inkstone:language")).toBe("es");
  stop();
});
