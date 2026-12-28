import { useContext, useEffect, useRef, useState, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Image as ImageIcon, Undo2 } from "lucide-react";
import ModalDialog from "../ModalDialog";
import type { LibraryDocument } from "../library";
import { systemMessage, translate as t } from "../i18n";
import LocalMarkup from "./LocalMarkup";
import ImageGeneration, { type ImageQuitGuard } from "./ImageGeneration";
import type { NoteSelection, Reference } from "./ImageEditReference";
import { NoteImageContext } from "./InsertSavedImage";

type Entry = {
  selection: NoteSelection;
  line: number;
  context?: string;
  name: string;
  path: string;
};
type Gallery = { revision: string; entries: Entry[]; canUndo: boolean };
type Change = {
  before: string;
  after: string;
  hash: string;
  warning: string | null;
};

function Thumbnail({entry}: {entry: Entry}) {
  const slot = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!slot.current || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(rows => {
      if (!rows.some(row => row.isIntersecting)) return;
      observer.disconnect();
      void invoke<{url:string}>("note_image_reference", {target:entry.selection})
        .then(data => { if (active) setSrc(data.url); }, () => {});
    });
    observer.observe(slot.current);
    return () => { active = false; observer.disconnect(); };
  }, [entry]);
  return <span ref={slot} className="ink-note-thumbnail">
    {src ? <img src={src} alt="" width="46" height="46"/> : <ImageIcon size={18}/>}
  </span>;
}

export default function NoteImageEditor({
  note,
  clicked,
  quitGuard,
  refresh,
  onOpen,
  onClose,
}: {
  note: LibraryDocument;
  clicked?: { name: string; start?: number; local?: boolean };
  quitGuard: RefObject<ImageQuitGuard | null>;
  refresh: () => Promise<unknown>;
  onOpen: (d: LibraryDocument) => void;
  onClose: () => void;
}) {
  const host = useContext(NoteImageContext);
  const [local,setLocal]=useState<NoteSelection>();
  const [gallery, setGallery] = useState<Gallery>();
  const [reference, setReference] = useState<Reference>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function select(entry: Entry, position = (gallery?.entries.indexOf(entry) ?? -1) + 1) {
    setBusy(true);
    setError("");
    try {
      host?.check(note);
      const result = await invoke<{ url: string; hash: string }>(
        "note_image_reference",
        { target: entry.selection },
      );
      if (mounted.current)
        setReference({
          url: result.url,
          name: (entry.name || entry.path) + " · #" + position
            + " · " + t("行","Line") + " " + entry.line + " · " + (entry.context ?? entry.path),
          noteSource: { target: entry.selection, hash: result.hash },
        });
    } catch (e) {
      if (mounted.current) setError(systemMessage(String(e)));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    let live = true;
    setError("");
    invoke<Gallery>("note_image_gallery", { note: note.id })
      .then((result) => {
        if (!live) return;
        setGallery(result);
        const matches = clicked
          ? result.entries.filter((e) => e.name === clicked.name)
          : [];
        const entry =
          !reload && clicked
            ? clicked.start !== undefined
              ? result.entries.find(
                  (e) =>
                    e.selection.start === clicked.start &&
                    e.name === clicked.name,
                )
              : matches.length === 1
                ? matches[0]
                : undefined
            : undefined;
        if (entry && clicked?.local) setLocal(entry.selection);
        else if (entry) void select(entry, result.entries.indexOf(entry) + 1);
      })
      .catch((e) => {
        if (live) setError(systemMessage(String(e)));
      });
    return () => {
      live = false;
    };
  }, [note.id, reload]);
  async function change(photo?: LibraryDocument) {
    if (!host || !gallery) return;
    host.check(note);
    const source = reference?.noteSource;
    const result =
      photo && source
        ? await invoke<Change>("note_image_replace", {
            target: source.target,
            photo: photo.id,
            expectedImage: source.hash,
          })
        : await invoke<Change>("note_image_undo", {
            note: note.id,
            revision: gallery.revision,
          });
    host.saved(note, { noteHash: gallery.revision }, result);
    setReference(undefined);
    setGallery(undefined);
    setReload((n) => n + 1);
  }
  if (local && host)
    return <LocalMarkup target={local} guard={quitGuard} close={()=>setLocal(undefined)}
      saved={()=>{setLocal(undefined);setReference(undefined);setGallery(undefined);setReload(n=>n+1)}} />;
  if (reference && host)
    return (
      <ImageGeneration
        projects={host.library.projects}
        documents={host.library.documents}
        projectId={note.projectId}
        inlineReference={reference}
        onAnnotate={()=>setLocal(reference.noteSource!.target)}
        onReplaceOccurrence={(photo) => change(photo)}
        quitGuard={quitGuard}
        onRefresh={refresh}
        onOpen={onOpen}
        onClose={onClose}
      />
    );
  return (
    <ModalDialog
      label={t("修改文档配图", "Edit document images")}
      className="image-generation note-image-picker"
      onClose={onClose}
    >
      <header className="image-gen-header">
        <h2>{t("修改文档配图", "Edit document images")}</h2>
        <button type="button" onClick={onClose}>
          {t("关闭", "Close")}
        </button>
      </header>
      <p>{note.title}</p>
      {!gallery && !error && (
        <p role="status">
          {t("正在读取笔记配图…", "Reading images in the note…")}
        </p>
      )}
      {gallery &&
        gallery.entries.map((e,i) => (
          <div className="markup-entry" key={gallery.revision + "-" + e.selection.start}>
          <button
            className="note-image-row"
            type="button"
            disabled={busy}
            onClick={() => void select(e)}
          >
            <Thumbnail entry={e}/>
            <span>
              <strong>#{i + 1} · {e.name || e.path}</strong>
              {e.context && <small>{e.context}</small>}
              <small>
                {t("第", "Line ")}
                {e.line}
                {t(" 行", "")} · {e.path}
              </small>
            </span>
            <span>{t("改这张图", "Edit image")}</span>
          </button>
          {host && <button className="button small" type="button" disabled={busy} onClick={()=>setLocal(e.selection)}>{t("本地批注","Annotate locally")}</button>}
          </div>
        ))}
      {gallery && !gallery.entries.length && (
        <p>
          {t(
            "这篇笔记还没有可编辑的本地配图。",
            "This note has no editable local images.",
          )}
        </p>
      )}
      {gallery?.canUndo && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              await change();
            } catch (e) {
              setError(systemMessage(String(e)));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Undo2 size={15} />{" "}
          {t("撤销上次配图替换", "Undo last image replacement")}
        </button>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={() => setReload((n) => n + 1)}>
            {t("重新读取", "Reload")}
          </button>
        </p>
      )}
    </ModalDialog>
  );
}
