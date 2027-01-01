import { invoke } from "../platform/ipc";
import { translate as t } from "../i18n";
import type { ImportItem } from "../library";
import { chapters, manifest, restore, summary } from "./book";

export async function importBook(
  source: string,
  cancelled: () => boolean,
): Promise<ImportItem | null> {
  try {
    const opened = await invoke("epub_open", { path: source });
    if (cancelled()) return null;
    // The reader derives this identity from the original bytes, independent of its path.
    if (opened.imported)
      return {
        source,
        status: "skipped",
        bookId: opened.id,
        documentId: null,
        message: t(
          "已有电子书 · 保留进度与批注",
          "Already imported · reading position and notes kept",
        ),
      };
    const book = await manifest(opened),
      notes = restore(opened.notes);
    if (cancelled()) return null;
    const blocks = await chapters(book)(notes.chapter);
    if (cancelled()) return null;
    await invoke("epub_store", {
      save: {
        summary: summary(book, notes, blocks.length, true),
        // A linked copy can be made portable without replacing or normalising existing notes.
        notes: opened.notes || JSON.stringify(notes),
        revision: opened.revision,
        copy: true,
      },
    });
    return {
      source,
      status: "imported",
      bookId: opened.id,
      documentId: null,
      message: t("电子书 · 已保存本机副本", "Books · saved a local copy"),
    };
  } catch (error) {
    return {
      source,
      status: "failed",
      documentId: null,
      message: String(error),
    };
  }
}
