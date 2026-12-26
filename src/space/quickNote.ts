import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "../platform/ipc";
import type { LibraryProject } from "../library";

const draftKey = (library: string) => "inkstone:quick-note:v1:" + library;

const completed = new Map<string, string>();
export type Draft = { pending?:boolean; project: string; projectName?: string; title: string; text: string };
export function recover(
  library: string,
  projects: LibraryProject[],
  current?: string | null,
): Draft {
  try {
    const raw = localStorage.getItem(draftKey(library));
    const value = raw && completed.get(library)!==raw ? JSON.parse(raw) : null;
    if (
      value &&
      ["title", "text", "project"].every((k) => typeof value[k] === "string")
    )
      return { ...value, projectName: typeof value.projectName === "string" ? value.projectName : undefined };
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
  completed.delete(library);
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

// Keep an interrupted write distinguishable from a new draft, even if the
// process quits between native persistence and the JS completion callback.
export function settleDraft(library:string) {
  const key=draftKey(library);
  try {
    const raw=localStorage.getItem(key);
    if(raw) completed.set(library,raw);
    try { localStorage.removeItem(key); }
    catch { localStorage.setItem(key,"null"); }
    completed.delete(library);
  } catch { /* session guard above and durable pending marker on restart */ }
}
