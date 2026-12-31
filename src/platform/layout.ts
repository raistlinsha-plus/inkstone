type PanePreference =
  | "chat-sidebar-closed"
  | "books-sidebar-closed"
  | "sidebar-closed"
  | "task-sidebar-closed"
  | "panel-open";

export function readLayoutSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Callers with user-visible settings must surface failures instead of silently ignoring them. */
export function persistPreference(key: string, value: string) {
  localStorage.setItem(key, value);
}

export function writeLayoutSetting(key: string, value: string) {
  try {
    persistPreference(key, value);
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
