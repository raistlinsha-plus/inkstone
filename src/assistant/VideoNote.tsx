import { useContext, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { NoteImageContext } from "./InsertSavedImage";
import { translate as t, systemMessage } from "../i18n";
import { isTaskNote } from "../library/mediaTypes";
import { FilePlus } from "lucide-react";

type Preview = { noteHash: string; tail?: string; markdown: string; bytes: number };
type Receipt = {
  before: string;
  after: string;
  hash: string;
  warning: string | null;
};

export function VideoNote({
  id,
  projectId,
  busy,
  setBusy,
}: {
  id: string;
  projectId: string;
  busy: boolean;
  setBusy: (b: boolean) => void;
}) {
  const host = useContext(NoteImageContext);
  const lock = useRef(false);
  const [query, setQuery] = useState("");
  const [inserted, setInserted] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [dest, setDest] = useState(projectId);
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [status, setStatus] = useState("");
  if (!host) return null;
  const spaces = host.library.projects.filter((p) => !p.archived);
  const space = spaces.find((p) => p.id === dest) ?? spaces[0];
  const notes = host.library.documents.filter(
    (d) =>
      d.projectId === space?.id && d.status === "ready" && isTaskNote(d.path),
  );
  const matches = notes.filter(d => (d.title + " " + d.path).toLowerCase().includes(query.trim().toLowerCase()));
  const savedNote = notes.find(d => d.id === inserted);
  const target = matches.find((d) => d.id === note);
  function reset() {
    setPreview(undefined);
    setStatus("");
  }
  async function insert() {
    if (!host || !target || busy || lock.current) return;
    lock.current = true;
    setBusy(true);
    reset();
    try {
      host.check(target);
      const args = { id, projectId, note: target.id };
      if (preview) {
        const result = await invoke<Receipt>("video_note_append", {
          ...args,
          approved: preview,
        });
        host.saved(target, preview, result);
        setInserted(target.id);
        setStatus(
          result.warning ||
            t(
              "已插入《" + target.title + "》",
              "Inserted into " + target.title,
            ),
        );
      } else setPreview(await invoke<Preview>("video_note_preview", args));
    } catch (e) {
      setStatus(systemMessage(String(e instanceof Error ? e.message : e)));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <div className="studio-service">
        <small>
          {t(
            "可将 128 MB 以内的短片作为本地附件，链接到笔记末尾。",
            "Append a local MP4 attachment link for clips up to 128 MB.",
          )}
        </small>
        <button
          type="button"
          aria-expanded={expanded}
          disabled={busy}
          onClick={() => {
            reset();
            setExpanded(!expanded);
          }}
        >
          <FilePlus size={15} />
          {expanded
            ? t("收起", "Collapse")
            : t("插入笔记…", "Insert into a note…")}
        </button>
      </div>
      {expanded && (
        <>
          <div className="studio-picker">
            <label>
              {t("目标空间", "Destination space")}
              <select
                disabled={busy}
                value={space?.id ?? ""}
                onChange={(e) => {
                  reset();
                  setQuery("");
                  setDest(e.target.value);
                  setNote("");
                }}
              >
                {spaces.map((p) => (
                  <option value={p.id} key={p.id}>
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
              setNote("");
            }}/>
          </label>
          <label>
            {t("目标笔记", "Destination note")}
              <select
                disabled={busy}
                value={target?.id ?? ""}
                onChange={(e) => {
                  reset();
                  setNote(e.target.value);
                }}
              >
                <option value="">
                  {notes.length
                    ? t("选择 Markdown 笔记", "Choose a Markdown note")
                    : t(
                        "此空间没有普通笔记",
                        "No compatible notes in this space",
                      )}
                </option>
                {matches.map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.title} · {d.path}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="studio-service">
          {savedNote && host.open && <button type="button" disabled={busy} onClick={() => host.open?.(savedNote)}>{t("打开笔记","Open note")} · {savedNote.path}</button>}
            <small role="status">
              {preview && target
                ? t(
                    "将复制到《" +
                      target.title +
                      "》的附件目录，移除创作记录不会影响副本。",
                    "A copy will remain with " +
                      target.title +
                      " even after deleting the Studio record.",
                  ) +
                  " · " +
                  (preview.bytes / 1048576).toFixed(2) +
                  " MB · " + target.path + " · " + t("笔记末尾","End of note") + " · " + (preview.tail || t("空笔记","Empty note"))
                : status}
            </small>
            <button
              type="button"
              disabled={busy || !target}
              onClick={() => void insert()}
            >
              {preview
                ? t("追加到笔记末尾", "Append to end of note")
                : t("预览插入", "Preview insertion")}
            </button>
          </div>
        </>
      )}
    </>
  );
}
