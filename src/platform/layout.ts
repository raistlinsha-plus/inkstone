type PanePreference = "sidebar-closed" | "task-sidebar-closed" | "panel-open";

export function readLayoutSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLayoutSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Layout preferences are optional; document persistence is independent. */
  }
}

export function readPanePreference(name: PanePreference): boolean {
  return readLayoutSetting(`inkstone:${name}`) === "true";
}

export function savePanePreference(name: PanePreference, value: boolean) {
  writeLayoutSetting(`inkstone:${name}`, String(value));
}
