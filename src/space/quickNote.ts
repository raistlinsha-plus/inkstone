import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "../platform/ipc";
import type { LibraryProject } from "../library";

const draftKey = (library: string) => "inkstone:quick-note:v1:" + library;

export type Draft = { project: string; title: string; text: string };
export function recover(
  library: string,
  projects: LibraryProject[],
  current?: string | null,
): Draft {
  try {
    const value = JSON.parse(localStorage.getItem(draftKey(library)) || "null");
    if (
      value &&
      ["title", "text", "project"].every((k) => typeof value[k] === "string")
    )
      return value;
  } catch {
    /* storage may be unavailable */
  }
  return {
    project:
      projects.find((p) => p.id === current)?.id ?? projects[0]?.id ?? "",
    title: "",
    text: "",
  };
}

// Let the caller warn before closing if draft storage is unavailable.
export function storeDraft(library: string, draft?: Draft) {
  if (draft && (draft.title || draft.text))
    localStorage.setItem(draftKey(library), JSON.stringify(draft));
  else localStorage.removeItem(draftKey(library));
}

export function confirmDiscard(message: string, title: string) {
  return confirm(message, { title, kind: "warning" });
}

export function createNoteSpace(title: string) {
  return invoke("library_create_project", { title });
}

export function saveNote(projectId: string, title: string, content: string) {
  return invoke("library_create_document", { projectId, title, content });
}
