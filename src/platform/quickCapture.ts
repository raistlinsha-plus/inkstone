import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "./ipc";
import { readLayoutSetting, persistPreference } from "./layout";

const storageKey = "inkstone:global-quick-note:v1";
export const choices = ["N", "J", "K"];
export const supported = () => /Mac/.test(navigator.platform) && isTauri();
export function loadPreference() {
  const key = readLayoutSetting(storageKey);
  return key && choices.includes(key) ? key : "";
}
export const savePreference = (value: string) =>
  persistPreference(storageKey, value);
export const configure = (key: string) =>
  invoke("configure_quick_capture", { shortcut: key || null });
export const finish = (stay: boolean) =>
  invoke("return_quick_capture_focus", { stay });
export const onCapture = (activate: () => void) =>
  listen("inkstone-quick-capture", activate);
