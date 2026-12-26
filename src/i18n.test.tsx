// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import Titlebar from "./shell/Titlebar";
import {
  documentCount,
  languageNames,
  localized,
  systemMessage,
  translate,
  initializeLocale,
  localeReady,
  msg,
  resolveLanguage,
  setLanguagePreference,
  useLocale,
} from "./i18n";
import { WikiClaimEvidence } from "./knowledge/WikiClaimEvidence";
import {
  calendarEventLabel,
  calendarMonthLabel,
} from "./calendar/localizedCalendar";
import { seasonEpisodes } from "./companion/localizedStories";
import StoryReader, { storyBookmark } from "./companion/StoryReader";
import type { CharacterId } from "./companion/types";
import { defaultRerankProvider, type Settings } from "./types";
import SettingsModal from "./SettingsModal";
import english from "./locales/en.json";
import labels from "./locales/ui.json";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const provider = {
  enabled: false,
  baseUrl: "https://local.example/v1",
  model: "model",
  dimensions: null,
  maxInputChars: 1200,
  batchSize: 8,
  contextChars: 16000,
};
const settings: Settings = {
  chat: provider,
  embedding: provider,
  rerank: defaultRerankProvider,
  hasChatKey: false,
  hasEmbeddingKey: false,
  hasRerankKey: false,
};
// Most tests exercise synchronous lookups after startup. Cold activation is tested separately.
beforeAll(async () => {
  setLanguagePreference("ja");
  await localeReady();
  await setLanguagePreference("zh-CN");
  await localeReady();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  setLanguagePreference("zh-CN");
  localStorage.clear();
  vi.restoreAllMocks();
  invoke.mockClear();
});

test("selects the first supported script, retaining a locale override across restarts", () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue([
    "zh-TW",
    "en-GB",
    "zh-CN",
  ]);
  expect(resolveLanguage("system", ["ja", "zh-SG"])).toBe("ja");
  expect(resolveLanguage("system", ["zh-Hant", "en-AU"])).toBe("zh-TW");
  expect(resolveLanguage("system", ["x---", "es-MX"])).toBe("es");
  expect(resolveLanguage("system", ["zh-HK"])).toBe("zh-TW");
  expect(resolveLanguage("system", ["zh-Hans-TW"])).toBe("zh-CN");
  expect(resolveLanguage("system", ["it", "de-AT"])).toBe("de");
  expect(resolveLanguage("system", ["fr-CA"])).toBe("fr");
  expect(resolveLanguage("system", ["ko-KR"])).toBe("ko");
  expect(resolveLanguage("system", ["fi", "it"])).toBe("en");
  expect(resolveLanguage("zh-CN", ["en"])).toBe("zh-CN");
  let stop = initializeLocale();
  expect(document.documentElement.lang).toBe("zh-TW");
  expect(localStorage.getItem("inkstone:language")).toBe("system");
  setLanguagePreference("zh-CN");
  stop();
  stop = initializeLocale();
  expect(document.documentElement.lang).toBe("zh-CN");
  stop();
});

test("upgrades an existing workspace in Chinese and follows OS changes only in system mode", () => {
  const langs = vi
    .spyOn(navigator, "languages", "get")
    .mockReturnValue(["en-GB"]);
  localStorage.setItem("inkstone:panel-width", "350");
  const stop = initializeLocale();
  expect(localStorage.getItem("inkstone:language")).toBe("zh-CN");
  expect(document.documentElement.lang).toBe("zh-CN");
  setLanguagePreference("system");
  expect(document.documentElement.lang).toBe("en");
  langs.mockReturnValue(["zh-Hans-CN"]);
  window.dispatchEvent(new Event("languagechange"));
  expect(document.documentElement.lang).toBe("zh-CN");
  stop();
});

test("switches through settings without remounting an edited field, translating submitted data, or calling a provider", () => {
  const ui = render(
    <SettingsModal value={settings} onClose={vi.fn()} onSave={vi.fn()} />,
  );
  const field = ui.getByLabelText("模型名称") as HTMLInputElement;
  fireEvent.change(field, { target: { value: "模型名称·Model" } });
  fireEvent.change(ui.getByLabelText("语言 / Language"), {
    target: { value: "en" },
  });
  expect(ui.getByRole("dialog", { name: "Model settings" })).toBeTruthy();
  expect(ui.getByLabelText("Model name")).toBe(field);
  expect(field.value).toBe("模型名称·Model");
  expect(ui.getByRole("tab", { name: /Embedding model/ })).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem("inkstone:language")).toBe("en");
  fireEvent.change(ui.getByLabelText("Language / 语言"), {
    target: { value: "zh-CN" },
  });
  expect(ui.getByLabelText("模型名称")).toBe(field);
  expect(invoke).not.toHaveBeenCalled();
});

test("shows the same original Wiki quote, title and reference after switching language", () => {
  const open = vi.fn();
  const source = {
    documentId: "id",
    path: "关闭.md",
    title: "关闭",
    quote: "我的文档",
    startLine: 9,
    endLine: 11,
    hash: "original",
  };
  function Reader() {
    useLocale();
    return (
      <WikiClaimEvidence
        claims={[{ claim: "报告", status: "supported", refIndices: [0] }]}
        sources={[source]}
        onOpen={open}
      />
    );
  }
  const ui = render(<Reader />);
  const button = ui.getByRole("button");
  act(() => setLanguagePreference("en"));
  expect(msg("关闭")).toBe("Close");
  expect(button.textContent).toContain("关闭");
  expect(ui.getByText("我的文档")).toBeTruthy();
  expect(button.textContent).toContain("9–11");
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
});

test("every English story has the same stages, paragraph anchors, art and choice branches", () => {
  for (const role of ["motuan", "zhiwei", "yanzhou"] as const) {
    const en = seasonEpisodes(role, "en");
    const zh = seasonEpisodes(role, "zh-CN");
    expect(en).toHaveLength(3);
    for (const [i, episode] of en.entries()) {
      expect([episode.id, episode.stage, episode.cgId]).toEqual([
        zh[i].id,
        zh[i].stage,
        zh[i].cgId,
      ]);
      expect(episode.paragraphs).toHaveLength(zh[i].paragraphs.length);
      expect(episode.title).not.toBe(zh[i].title);
      expect(
        episode.paragraphs.every(
          (p) => p.length > 24 && !/[\u3400-\u9fff]/.test(p),
        ),
      ).toBe(true);
      expect(episode.choices.map((c) => [c.id, c.next])).toEqual(
        zh[i].choices.map((c) => [c.id, c.next]),
      );
      expect(
        episode.choices.every((choice) => choice.label && choice.result),
      ).toBe(true);
    }
  }
});

test("switching languages in a running story keeps its current paragraph and bookmark", () => {
  const role: CharacterId = "motuan";
  function Reader() {
    const { language } = useLocale();
    return (
      <StoryReader
        generation="library"
        role={role}
        episode={seasonEpisodes(role, language)[0]}
        read={false}
        choice={null}
        lockedChoice={false}
        busy={false}
        canFinish
        onChoice={vi.fn()}
        onFinish={vi.fn()}
        onSkip={vi.fn()}
      />
    );
  }
  const ui = render(<Reader />);
  fireEvent.click(ui.getByRole("button", { name: "继续" }));
  act(() => setLanguagePreference("en"));
  const episode = seasonEpisodes(role, "en")[0];
  expect(ui.getByText(episode.paragraphs[1])).toBeTruthy();
  expect(storyBookmark("library", episode.id).read()).toBe(1);
  expect(ui.getByRole("button", { name: "Previous passage" })).toBeTruthy();
});

test("English window chrome uses a single brand and correctly counts live and removed documents", () => {
  setLanguagePreference("en");
  const ui = render(
    <Titlebar workspaceName="工作计划" panelOpen={false} onToggle={vi.fn()} />,
  );
  expect(
    ui.container.querySelector(".titlebar-name")?.textContent?.trim(),
  ).toBe("Inkstone");
  expect(ui.getByText("工作计划")).toBeTruthy();
  expect(documentCount(1)).toBe("1 document");
  expect(documentCount(2)).toBe("2 documents");
  expect(documentCount(2, true)).toBe("2 removed documents");
});

test("all-day dates stay in their floating date range across DST and independent region formats", () => {
  const source = {
    id: "stable",
    title: "计划",
    start: "2026-11-01",
    end: "2026-11-03",
    timeZone: "America/Los_Angeles",
    allDay: true,
    status: "planned" as const,
    notes: "",
  };
  const us = calendarEventLabel(source, "Pacific/Honolulu", "en-US", "en");
  const gb = calendarEventLabel(source, "Asia/Shanghai", "en-GB", "en");
  expect(us).toContain("Nov 1, 2026");
  expect(us).toContain("Nov 2, 2026");
  expect(gb).toContain("1 Nov 2026");
  expect(calendarMonthLabel("2026-11-01", undefined, "en-GB")).toBe(
    "November 2026",
  );
});

const addedLanguages = [
  [
    "zh-TW",
    "模型設定",
    "模型名稱",
    "知識圖譜",
    "行內公式",
    "2 篇文件",
    "第 27 行",
  ],
  [
    "ja",
    "モデル設定",
    "モデル名",
    "知識グラフ",
    "行内数式",
    "文書 2 件",
    "27 行目",
  ],
  [
    "ko",
    "모델 설정",
    "모델 이름",
    "지식 그래프",
    "인라인 수식",
    "문서 2개",
    "27행",
  ],
  [
    "es",
    "Configuración de modelos",
    "Nombre del modelo",
    "Grafo de conocimiento",
    "Fórmula en línea",
    "2 documentos",
    "Línea 27",
  ],
  [
    "fr",
    "Paramètres des modèles",
    "Nom du modèle",
    "Graphe de connaissances",
    "Formule en ligne",
    "2 documents",
    "Ligne 27",
  ],
  [
    "de",
    "Modelleinstellungen",
    "Modellname",
    "Wissensgraph",
    "Inline-Formel",
    "2 Dokumente",
    "Zeile 27",
  ],
] as const;

test.each(addedLanguages)(
  "keeps drafts, user text and saved settings in %s",
  (code, title, model, graph, math, docs, line) => {
    const ui = render(
      <SettingsModal value={settings} onClose={vi.fn()} onSave={vi.fn()} />,
    );
    const field = ui.getByLabelText("模型名称") as HTMLInputElement;
    const selector = ui.getByLabelText("语言 / Language") as HTMLSelectElement;
    expect(selector.options).toHaveLength(
      Object.keys(languageNames).length + 1,
    );
    fireEvent.change(field, { target: { value: "我的文档 · 关闭" } });
    fireEvent.change(selector, { target: { value: code } });
    expect(ui.getByRole("dialog", { name: title })).toBeTruthy();
    expect(ui.getByLabelText(model)).toBe(field);
    expect(field.value).toBe("我的文档 · 关闭");
    expect(translate("知识图谱", "Knowledge graph")).toBe(graph);
    expect(translate("行内公式", "Inline formula")).toBe(math);
    expect(translate("第 27 行", "Line 27")).toBe(line);
    expect(documentCount(2)).toBe(docs);
    expect(systemMessage("模型服务返回 HTTP 429")).toContain("HTTP 429");
    expect(systemMessage("model: 模型服务返回 HTTP 429")).toBe(
      "model: 模型服务返回 HTTP 429",
    );
    expect(translate("关闭", "关闭")).toBe("关闭");
    expect(msg("输入“删除”以确认")).toContain("删除");
    expect(msg("输入删除以确认")).toContain("删除");
    expect(document.documentElement.lang).toBe(code);
    expect(localStorage.getItem("inkstone:language")).toBe(code);
    ui.unmount();
    const stop = initializeLocale();
    expect(document.documentElement.lang).toBe(code);
    stop();
    expect(invoke).not.toHaveBeenCalled();
  },
);

test("catalog has complete columns and preserves original numeric placeholders", () => {
  const invalid = Object.entries(labels).filter(([key, row]) => {
    const tokens = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
    return (
      row.length !== addedLanguages.length ||
      row.some(
        (text) =>
          !text.trim() ||
          /<(?:unk|0x[A-Fa-f0-9]+|\/?s)>|\uFFFD/.test(text) ||
          tokens(key.split("\t")[0]) !== tokens(text),
      )
    );
  });
  expect(invalid.slice(0, 4)).toEqual([]);
  const missing = Object.entries(english).filter(
    ([zh, en]) => zh !== en && !Object.hasOwn(labels, zh),
  );
  expect(missing).toEqual([]);
  expect(localized("de", "constructor", "value")).toBe("value");
});

test("storage and language-change events keep a manual language independent of the OS", () => {
  const lang = vi
    .spyOn(navigator, "languages", "get")
    .mockReturnValue(["es-MX"]);
  const stop = initializeLocale();
  localStorage.setItem("inkstone:language", "ko");
  window.dispatchEvent(
    new StorageEvent("storage", { key: "inkstone:language" }),
  );
  expect(document.documentElement.lang).toBe("ko");
  lang.mockReturnValue(["de-DE"]);
  window.dispatchEvent(new Event("languagechange"));
  expect(document.documentElement.lang).toBe("ko");
  setLanguagePreference("system");
  expect(document.documentElement.lang).toBe("de");
  stop();
});

test.each(addedLanguages)(
  "preserves shortcuts, example syntax and cited text in %s",
  (code) => {
    const sample =
      "# Project: North Shore\nOwner: Anna\nBudget: 1200元\n\n# Event: Spring tour\nEvent ID: YH-0505\nRegistrations: 33";
    expect(
      localized(
        code,
        "# 项目：北岸阅读计划\n负责人：许青\n预算：1200元\n\n# 活动：春季导览\n活动编号：YH-0505\n登记人数：33人",
        sample,
      ),
    ).toBe(sample);
    expect(localized(code, "保存 ⌘S", "Save ⌘S")).toContain("⌘S");
    expect(localized(code, "撤销 · ⌘Z", "Undo · ⌘Z")).toContain("⌘Z");
    expect(localized(code, "查看 $0 所在周", "View week of $0")).toContain(
      "$0",
    );
    expect(
      localized(code, "第 2 行 · 第 12–31 字", "Line 2 · chars 12–31"),
    ).toContain("12–31");
    const quote = "已完成 · 第 2 行 · 第 12–31 字";
    expect(localized(code, quote, quote)).toBe(quote);
    expect(localized(code, "决定与比较", "Decisions and comparisons")).not.toBe(
      "Decisions and comparisons",
    );
  },
);

test("traditional stories preserve episode identifiers, paragraph anchors and choices", () => {
  for (const role of ["motuan", "zhiwei", "yanzhou"] as const) {
    const tw = seasonEpisodes(role, "zh-TW");
    for (const [i, ep] of seasonEpisodes(role, "zh-CN").entries()) {
      expect(tw[i].id).toBe(ep.id);
      expect(tw[i].paragraphs.length).toBe(ep.paragraphs.length);
      expect(tw[i].choices.map((c) => [c.id, c.next])).toEqual(
        ep.choices.map((c) => [c.id, c.next]),
      );
    }
  }
});
