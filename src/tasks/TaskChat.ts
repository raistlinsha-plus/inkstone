import { createContext } from "react";
import type { ClipOrigin } from "../assistant/NoteClip";

// Keep attribution in the task's backed-up payload, but never put a chat ID,
// title, excerpt or workspace identifier in that payload.
export const chatOrigin = "<!--inkstone-origin:chat-->";
const linkPrefix = "inkstone:task-chat:";
const detached = "chat";
type Source = ClipOrigin & { project?: string };
export const TaskChatContext = createContext<((origin: Source) => void) | null>(
  null,
);

export function taskSource(id: string): Source | undefined {
  try {
    const source = JSON.parse(localStorage.getItem(linkPrefix + id) ?? "null");
    if (
      source &&
      typeof source.general === "boolean" &&
      [source.conversation, source.turn, source.candidate].every(
        (v) => typeof v === "string" && v,
      ) &&
      (source.project === undefined || typeof source.project === "string")
    )
      return source;
  } catch {
    /* A missing or unreadable link never blocks the task. */
  }
}

export function hasChatOrigin(id: string, content: string) {
  if (content.includes(chatOrigin)) return true;
  // Legacy personal tasks only have a local shortcut. Preserve their attribution
  // after deleting the source conversation without retaining a broken shortcut.
  try {
    const raw = localStorage.getItem(linkPrefix + id);
    return raw === detached || (!!raw && !!taskSource(id));
  } catch {
    return false;
  }
}
export function detachTaskLinks(conversationId: string) {
  try {
    const keys = Object.keys(localStorage).filter((key) =>
      key.startsWith(linkPrefix),
    );
    for (const key of keys) {
      if (
        taskSource(key.slice(linkPrefix.length))?.conversation ===
        conversationId
      )
        localStorage.setItem(key, detached);
    }
  } catch {
    // Local shortcuts must never block conversation deletion.
  }
}

// Document tasks have verified quotes in SQLite. Keep only the source kind
// locally so deleting a conversation drops the quote, not the task's label.
// Namespace by document to avoid attributing copied IDs in other notes.
export function documentChatTasks(documentId: string, linked: string[] = []) {
  const key = "inkstone:document-chat-tasks:" + documentId;
  try {
    const raw = localStorage.getItem(key);
    const stored = JSON.parse(raw ?? "[]");
    const ids = new Set<string>(
      Array.isArray(stored)
        ? stored.filter((id) => typeof id === "string")
        : [],
    );
    const size = ids.size;
    for (const id of linked) ids.add(id);
    const combined = [...ids];
    if (ids.size !== size)
      localStorage.setItem(key, JSON.stringify(combined.slice(-2048)));
    return combined;
  } catch {
    return linked;
  }
}
