import type { EditorMode } from "../Editor";

export interface EditorPosition {
  selection: number;
  scroll: number;
  /** Native editor coordinates preserve a range when resuming the same mode. */
  anchor?: number;
  visual?: { head: number; anchor: number };
}

export interface SavedEditorSession extends EditorPosition {
  path: string;
  mode?: EditorMode;
  documentId?: string;
  hash?: string;
}

const prefix = "inkstone:session:";
const key = (root: string) => prefix + root;
const disabledKey = "inkstone:positions-disabled";
const limit = 20;
const isMode = (value: unknown): value is EditorMode =>
  value === "source" ||
  value === "visual" ||
  value === "split" ||
  value === "mindmap";

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

export function positionsEnabled(): boolean {
  try {
    return localStorage.getItem(disabledKey) !== "1";
  } catch {
    return false;
  }
}

export function positionSummary() {
  try {
    let count = 0, spaces = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name?.startsWith(prefix)) continue;
      spaces++;
      count += sessions(name.slice(prefix.length)).length;
    }
    return { count, spaces };
  } catch { return null; }
}

export function clearEditorSessions(): boolean {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const name = localStorage.key(i);
      if (name?.startsWith(prefix)) localStorage.removeItem(name);
    }
    return true;
  } catch {
    return false;
  }
}

export function setPositionsEnabled(enabled: boolean): boolean {
  try {
    if (!enabled) localStorage.setItem(disabledKey, "1");
    if (enabled) localStorage.removeItem(disabledKey);
    return true;
  } catch {
    return false;
  }
}

// Whitelist coordinates and identity only. Explicit restores can include source text.
function decode(
  value: Partial<SavedEditorSession> | null,
): SavedEditorSession | undefined {
  if (typeof value?.path !== "string" || !value.path) return;
  return {
    path: value.path,
    mode: isMode(value.mode) ? value.mode : undefined,
    documentId:
      typeof value.documentId === "string" ? value.documentId : undefined,
    hash: typeof value.hash === "string" ? value.hash : undefined,
    selection: Math.floor(numberOrZero(value.selection)),
    scroll: numberOrZero(value.scroll),
    anchor:
      value.anchor !== undefined &&
      Number.isSafeInteger(value.anchor) &&
      value.anchor >= 0
        ? value.anchor
        : undefined,
    visual:
      value.mode === "visual" &&
      value.visual &&
      Number.isSafeInteger(value.visual.head) &&
      value.visual.head >= 0 &&
      Number.isSafeInteger(value.visual.anchor) &&
      value.visual.anchor >= 0
        ? { head: value.visual.head, anchor: value.visual.anchor }
        : undefined,
  };
}

function sessions(root: string): SavedEditorSession[] {
  try {
    const value = JSON.parse(localStorage.getItem(key(root)) ?? "null");
    const older = Array.isArray(value?.recent)
      ? value.recent.slice(0, limit - 1)
      : [];
    return [value, ...older]
      .map(decode)
      .filter((s): s is SavedEditorSession => !!s);
  } catch {
    return [];
  }
}

// Preserve the original top-level fields for upgrades and downgrades.
function write(root: string, [latest, ...recent]: SavedEditorSession[]) {
  if (!latest) localStorage.removeItem(key(root));
  else
    localStorage.setItem(
      key(root),
      JSON.stringify({ ...latest, recent: recent.slice(0, limit - 1) }),
    );
}

export function readEditorSession(
  root: string,
): SavedEditorSession | undefined {
  return positionsEnabled() ? sessions(root)[0] : undefined;
}

export function resumeEditorSession(
  root: string,
  path: string,
  documentId: string | undefined,
  hash: string,
): SavedEditorSession | undefined {
  if (!positionsEnabled() || !hash) return;
  return sessions(root).find(
    (item) =>
      item.hash === hash &&
      (documentId
        ? item.documentId === documentId
        : !item.documentId && item.path === path),
  );
}

export function forgetEditorSession(
  root: string,
  path: string,
  documentId?: string,
) {
  try {
    write(
      root,
      sessions(root).filter((item) =>
        documentId && item.documentId
          ? item.documentId !== documentId
          : item.path !== path,
      ),
    );
  } catch {
    // Document removal does not depend on view preferences.
  }
}

export function saveEditorSession(
  root: string,
  path: string,
  mode: EditorMode,
  position?: Partial<EditorPosition>,
  identity?: Pick<SavedEditorSession, "documentId" | "hash">,
) {
  if (!positionsEnabled()) return;
  const list = sessions(root);
  const previous = list[0];
  const same =
    previous?.path === path && previous?.documentId === identity?.documentId;
  const unchanged =
    same && previous.mode === mode && position?.selection === undefined;
  const next = decode({
    path,
    mode,
    documentId: identity?.documentId,
    hash: identity?.hash,
    selection: position?.selection ?? (same ? previous.selection : 0),
    scroll: position?.scroll ?? (same ? previous.scroll : 0),
    anchor: position?.anchor ?? (unchanged ? previous.anchor : undefined),
    visual: position?.visual ?? (unchanged ? previous.visual : undefined),
  });
  if (!next) return;
  try {
    write(root, [
      next,
      ...list.filter(
        (item) =>
          item.path !== path &&
          (!identity?.documentId || item.documentId !== identity.documentId),
      ),
    ]);
  } catch {
    // Document persistence does not depend on view preferences.
  }
}
