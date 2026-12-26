import { positionsEnabled } from "../document/editorSession";
import type { LibraryView, LibraryDocument } from "../library";
import { isTaskNote } from "../library/mediaTypes";
import { persistPreference, readLayoutSetting } from "../platform/layout";

export const recentKey = "inkstone:recent-hidden";
export const activityVisible = () => readLayoutSetting(recentKey) !== "1";
export function inSpace(library: LibraryView, project: string) {
  if (
    !project ||
    !library.projects.some((p) => p.id === project && !p.archived)
  )
    return [];
  return library.documents.filter(
    (d) => d.projectId === project && d.status === "ready",
  );
}
export function recentDocuments(library: LibraryView, project: string) {
  return activityVisible() && positionsEnabled()
    ? inSpace(library, project).filter((d) => d.opened)
    : [];
}
export function oldNotes(
  library: LibraryView,
  project: string,
  excluded: string[],
) {
  return activityVisible()
    ? inSpace(library, project).filter(
        (d) =>
          isTaskNote(d.path) &&
          !d.source &&
          !d.path.split("/").some((part) => part.startsWith(".")) &&
          !excluded.includes(d.id),
      )
    : [];
}
export const openedAt = (d: LibraryDocument) =>
  d.opened < 1e12 ? d.opened * 1000 : d.opened;
export function saveExcluded(key: string, ids: string[]) {
  persistPreference(key, JSON.stringify(ids));
}
export function readExcluded(key: string): string[] {
  try {
    const value = JSON.parse(readLayoutSetting(key) ?? "[]");
    if (Array.isArray(value)) return value.filter((v) => typeof v === "string");
  } catch {
    /* do not use corrupt exclusions */
  }
  return [];
}
