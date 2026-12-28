import { createContext, useContext, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t, systemMessage } from "../i18n";
import type { LibraryDocument, LibraryView } from "../library";
import { isTaskNote } from "../library/mediaTypes";

interface Preview {
  noteHash: string; tail?: string;
  imageHash: string;
  markdown: string;
  attachment: string;
}
interface Receipt {
  before: string;
  after: string;
  hash: string;
  warning: string | null;
}
export const NoteImageContext = createContext<{
  annotate?: (name: string) => void;
  library: LibraryView;
  open?: (note: LibraryDocument) => void;
  check(note: LibraryDocument): void;
  saved(note: LibraryDocument, preview: Pick<Preview, "noteHash">, result: Receipt): void;
} | null>(null);

export default function InsertSavedImage({
  photo,
  documents,
  onInserted,
}: {
  photo: LibraryDocument;
  onInserted?: (note: LibraryDocument) => void;
  documents: LibraryDocument[];
}) {
  const host = useContext(NoteImageContext);
  const [query, setQuery] = useState("");
  const [inserted, setInserted] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [space, setSpace] = useState(photo.projectId);
  const [noteId, setNoteId] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const all = host?.library.documents ?? documents;
  const notes = all.filter(
    (d) =>
      d.projectId === space &&
      d.id !== photo.id &&
      d.status === "ready" &&
      isTaskNote(d.path),
  );
  const matches = notes.filter(d => (d.title + " " + d.path).toLowerCase().includes(query.trim().toLowerCase()));
  const savedNote = notes.find(d => d.id === inserted);
  const target = matches.find((d) => d.id === noteId);
  if (!host) return null;
  const spaces = host.library.projects.filter((p) => !p.archived);
  async function act() {
    if (!host || !target || saving.current) return;
    saving.current = true;
    setBusy(true);
    setMessage("");
    try {
      host.check(target);
      const ids = { photo: photo.id, note: target.id };
      if (!preview)
        setPreview(await invoke<Preview>("note_image_preview", ids));
      else {
        const result = await invoke<Receipt>("note_image_append", {
          ...ids,
          approved: preview,
        });
        host.saved(target, preview, result);
        setInserted(target.id);
        onInserted?.(target);
        setMessage(
          result.warning ||
            t(`已插入《${target.title}》`, `Inserted in ${target.title}`),
        );
        setPreview(undefined);
      }
    } catch (error) {
      setMessage(systemMessage(String(error)));
      setPreview(undefined);
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }
  return (
    <section className="note-image-target">
      <button
        type="button"
        aria-expanded={expanded}
        disabled={busy}
        onClick={() => setExpanded(!expanded)}
      >
        {t("插入笔记…", "Insert into a note…")}
      </button>
      {expanded && (
        <>
          <label>
            {t("目标空间", "Destination space")}
            <select
              value={space}
              disabled={busy}
              onChange={(e) => {
                setQuery("");
                setSpace(e.target.value);
                setNoteId("");
                setPreview(undefined);
                setMessage("");
              }}
            >
              {spaces.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("搜索笔记", "Search notes")}
            <input type="search" value={query} disabled={busy} onChange={e => {
              setQuery(e.target.value);
              setPreview(undefined);
              setNoteId("");
            }}/>
          </label>
          <label>
            {t("目标笔记", "Destination note")}
            <select
              value={noteId}
              disabled={busy}
              onChange={(e) => {
                setNoteId(e.target.value);
                setPreview(undefined);
                setMessage("");
              }}
            >
              <option value="">
                {t("选择 Markdown 笔记", "Choose a Markdown note")}
              </option>
              {matches.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} · {d.path}
                </option>
              ))}
            </select>
          </label>
          {preview && target && (
            <p>
              {target.path} · {t("末段","End")} · {preview.tail || t("空笔记","Empty note")}<br/>
              {t(
                `将「${photo.title}」作为本地附件插到《${target.title}》末尾。原文保留。`,
                `Append “${photo.title}” to “${target.title}” as a local attachment. The existing text is preserved.`,
              )}
            </p>
          )}
          <button type="button" disabled={busy || !target} onClick={act}>
            {preview
              ? t("追加到笔记末尾", "Append to end of note")
              : t("预览插入", "Preview insertion")}
          </button>
          {savedNote && host.open && <button type="button" disabled={busy} onClick={() => host.open?.(savedNote)}>{t("打开笔记","Open note")} · {savedNote.path}</button>}
          {message && <p role="status">{message}</p>}
        </>
      )}
    </section>
  );
}
