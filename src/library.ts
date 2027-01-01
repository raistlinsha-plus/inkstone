export interface LibraryProject {
  color?: number;
  systemTitle?: boolean;
  archived?: boolean;
  pinned?: boolean;
  id: string;
  title: string;
}
export interface LibraryDocument {
  id: string;
  projectId: string;
  path: string;
  title: string;
  source: string;
  updated: number;
  opened: number;
  status: "ready" | "trashed" | "purging";
}
export interface ImportTask {
  folder?: string;
  id: string;
  projectId: string;
  paths: string[];
  status: string;
}
export interface LibraryView {
  projects: LibraryProject[];
  documents: LibraryDocument[];
  pendingImports: ImportTask[];
}
export interface ImportItem {
  bookId?: string;
  source: string;
  status: string;
  documentId: string | null;
  message: string;
}
export interface ImportResult {
  jobId: string;
  projectId: string;
  items: ImportItem[];
  warnings: string[];
  cancelled: boolean;
}

export function eligibleNotes(documents: LibraryDocument[], id: string) {
  return documents.filter(
    (d) =>
      d.projectId === id &&
      d.status === "ready" &&
      /\.(?:md|txt|markdown)$/i.test(d.path),
  );
}
