import english from "./locales/en.json";

import { useSyncExternalStore } from "react";

export const languageNames = {
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
} as const;
export type Language = keyof typeof languageNames;
export const isLanguage = (value: string): value is Language =>
  Object.hasOwn(languageNames, value);
export const isChinese = (language: Language) =>
  language === "zh-CN" || language === "zh-TW";

// ui.json contains only application copy, in this column order.
// The source Chinese string is the stable key, with the English variant
// appended for context when the same string has multiple uses.
const column = { "zh-TW": 0, ja: 1, ko: 2, es: 3, fr: 4, de: 5 } as const;
let labels: Readonly<Record<string, readonly string[]>> = {};
let catalogReady = false;
let loading: Promise<void> | undefined;
function loadCatalog() {
  return (loading ??= import("./locales/ui.json")
    .then(({ default: catalog }) => {
      labels = catalog;
      catalogReady = true;
    })
    .finally(() => {
      loading = undefined;
    }));
}

export type LanguagePreference = Language | "system";

const preferenceKey = "inkstone:language";
const listeners = new Set<() => void>();
export const subscribeLocale = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function resolveLanguage(
  preference: LanguagePreference,
  languages: readonly string[],
): Language {
  if (preference !== "system") return preference;
  for (const language of languages) {
    try {
      const locale = new Intl.Locale(language);
      if (locale.language === "zh") {
        const script = locale.maximize().script;
        if (script === "Hant") return "zh-TW";
        if (script === "Hans") return "zh-CN";
      }
      if (isLanguage(locale.language)) return locale.language;
    } catch {
      /* Skip invalid language tags. */
    }
  }
  return "en";
}

const systemLanguages = () =>
  navigator.languages?.length ? navigator.languages : [navigator.language];
export function systemRegion(): string {
  for (const tag of systemLanguages()) {
    try {
      return new Intl.Locale(tag).toString();
    } catch {
      /* Try the next region. */
    }
  }
  return "en";
}

let snapshot = {
  language: "zh-CN" as Language,
  preference: "system" as LanguagePreference,
  region: "zh-CN",
  localeError: false,
  pendingLanguage: undefined as LanguagePreference | undefined,
};
const current = () => snapshot;
// Source-language message IDs keep translated UI copy separate from document data.
export type Message = keyof typeof english;
export function localized(language: Language, zh: string, en: string): string {
  if (language === "zh-CN" || zh === en) return zh;
  if (language === "en") return en;
  const context = zh + "\t" + en;
  const row = Object.hasOwn(labels, context)
    ? labels[context]
    : Object.hasOwn(labels, zh)
      ? labels[zh]
      : undefined;
  if (row) return row[column[language]];
  // Only numeric placeholders can be expanded. Never replace matching
  // substrings in user titles, quoted passages or model output.
  const numbers: string[] = [];
  const key = zh.replace(/\d+/g, (n) => {
    numbers.push(n);
    return "{" + (numbers.length - 1) + "}";
  });
  if (numbers.length && Object.hasOwn(labels, key)) {
    return labels[key][column[language]].replace(
      /\{(\d+)\}/g,
      (token, position: string) => numbers[Number(position)] ?? token,
    );
  }
  return language === "zh-TW" ? zh : en;
}

export const translate = (zh: string, en: string) =>
  localized(snapshot.language, zh, en);
export const msg = (key: Message) => translate(key, english[key]);
// The backend can join several application notices with line breaks. Never
// translate substrings inside arbitrary diagnostics or model output.
function systemLine(line: string) {
  if (Object.hasOwn(english, line)) return msg(line as Message);
  const status = /^模型服务返回 HTTP ([1-5]\d\d)$/.exec(line);
  return status
    ? translate(line, `The model provider returned HTTP ${status[1]}.`)
    : line;
}
export function systemMessage(text: string) {
  if (snapshot.language === "zh-CN") return text;
  if (Object.hasOwn(english, text)) return msg(text as Message);
  return text.split("\n").map(systemLine).join("\n");
}
export function documentCount(count: number, removed = false) {
  const number = new Intl.NumberFormat(snapshot.region).format(count);
  const language = snapshot.language;
  const one = new Intl.PluralRules(language).select(count) === "one";
  switch (language) {
    case "zh-CN":
      return `${number} 篇${removed ? "已移除文档" : "文档"}`;
    case "zh-TW":
      return `${number} 篇${removed ? "已移除文件" : "文件"}`;
    case "ja":
      return `${removed ? "削除済みの" : ""}文書 ${number} 件`;
    case "ko":
      return `${removed ? "삭제한 " : ""}문서 ${number}개`;
    case "es":
      return `${number} ${one ? "documento" : "documentos"}${removed ? (one ? " eliminado" : " eliminados") : ""}`;
    case "fr":
      return `${number} ${one ? "document" : "documents"}${removed ? (one ? " supprimé" : " supprimés") : ""}`;
    case "de":
      return `${number} ${removed ? (one ? "entferntes " : "entfernte ") : ""}${one ? "Dokument" : "Dokumente"}`;
    case "en":
      return `${number} ${removed ? "removed " : ""}${one ? "document" : "documents"}`;
  }
}

export function useLocale() {
  const state = useSyncExternalStore(subscribeLocale, current, current);
  return { ...state, setPreference: setLanguagePreference, t: translate };
}

let generation = 0;
let requested = snapshot.preference;
let ready = Promise.resolve();
function publish(next: typeof snapshot) {
  if (
    (Object.keys(next) as (keyof typeof next)[]).every(
      (k) => next[k] === snapshot[k],
    )
  )
    return;
  snapshot = next;
  listeners.forEach((listener) => listener());
}
function apply(preference: LanguagePreference) {
  requested = preference;
  const sequence = ++generation;
  const language = resolveLanguage(preference, systemLanguages());
  const region = systemRegion();
  const activate = (localeError: boolean) => {
    if (sequence !== generation) return;
    // Keep the current language on failure, including the default language at startup.
    const active = localeError ? snapshot.language : language;
    document.documentElement.lang = active;
    publish({
      language: active,
      preference,
      region,
      localeError,
      pendingLanguage: undefined,
    });
  };
  if (language === "zh-CN" || language === "en" || catalogReady) {
    ready = Promise.resolve();
    activate(false);
  } else {
    ready = loadCatalog().then(
      () => activate(false),
      () => activate(true),
    );
    publish({ ...snapshot, pendingLanguage: preference, localeError: false });
  }
  return ready;
}
// An OS event or a newer preference may supersede the initial async load.
export async function localeReady() {
  let active;
  do {
    active = ready;
    await active;
  } while (active !== ready);
}
export function setLanguagePreference(preference: LanguagePreference) {
  try {
    localStorage.setItem(preferenceKey, preference);
  } catch {
    /* The window preference still applies. */
  }
  void apply(preference);
}
function savedPreference(): LanguagePreference {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved && (saved === "system" || isLanguage(saved))) return saved;
    const upgrading = Object.keys(localStorage).some((key) =>
      /^inkstone[:.]/.test(key),
    );
    const first = upgrading ? "zh-CN" : "system";
    localStorage.setItem(preferenceKey, first);
    return first;
  } catch {
    return "system";
  }
}
export function initializeLocale() {
  apply(savedPreference());
  const changed = () => apply(requested);
  const stored = (event: StorageEvent) => {
    if (!event.key || event.key === preferenceKey) apply(savedPreference());
  };
  window.addEventListener("languagechange", changed);
  window.addEventListener("storage", stored);
  return () => {
    generation++;
    window.removeEventListener("languagechange", changed);
    window.removeEventListener("storage", stored);
  };
}
