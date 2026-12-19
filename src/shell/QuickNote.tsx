import { useRef, useState } from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Check, X } from "lucide-react";
import type { LibraryProject, LibraryDocument } from "../library";
import { isTaskNote } from "../library/mediaTypes";
import ModalDialog from "../ModalDialog";
import { translate as t, systemMessage } from "../i18n";
import { isImeEvent } from "../platform/ime";
import "../assistant/note-clip.css";

type Draft = { project: string; title: string; text: string };
function recover(
  key: string,
  projects: LibraryProject[],
  current?: string | null,
): Draft {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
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
export default function QuickNote({
  library,
  projects,
  current,
  close,
  begin,
  end,
  saved,
}: {
  library: string;
  projects: LibraryProject[];
  current?: string | null;
  close: () => void;
  begin: () => boolean;
  end: () => void;
  saved: (note: LibraryDocument, open: boolean) => void;
}) {
  const key = "inkstone:quick-note:v1:" + library;
  const [draft, setDraft] = useState(() => recover(key, projects, current));
  const [created, setCreated] = useState<LibraryProject>();
  const choices =
    created && !projects.some((p) => p.id === created.id)
      ? [...projects, created]
      : projects;
  const [warning, warn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const name = draft.title.trim().replace(/\.md$/i, "");
  const valid =
    !!draft.text.trim() &&
    (!choices.length || choices.some((p) => p.id === draft.project));
  function edit(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    setError("");
    try {
      if (next.title || next.text)
        localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      warn(false);
    } catch {
      warn(true);
    }
  }
  async function askDiscard(message: string) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try {
      return await confirm(message, {
        title: t("快记", "Quick note"),
        kind: "warning",
      });
    } catch {
      setError(
        t("无法确认操作，已保留草稿。", "Could not confirm. Draft kept."),
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function dismiss() {
    if (
      !lock.current &&
      (!warning ||
        (await askDiscard(
          t(
            "草稿无法保留，仍要关闭？",
            "The draft cannot be kept. Close anyway?",
          ),
        )))
    )
      close();
  }
  async function submit(open: boolean) {
    if (!valid || lock.current) return;
    const first = draft.text
      .trim()
      .split("\n")[0]
      .replace(/^[#>\s*-]+/, "")
      .replace(/[\\/:"*?<>|]/g, " ")
      .trim();
    const title =
      name || [...first].slice(0, 36).join("") || t("快记", "Quick note");
    if (/[\\/\r\n]/.test(title) || !isTaskNote(title + ".md")) {
      setError(t("请填写普通笔记的名称。", "Enter a note name."));
      return;
    }
    if (!begin()) {
      setError(
        t("请等待当前操作完成。", "Wait for the current operation to finish."),
      );
      return;
    }
    setBusy(true);
    lock.current = true;
    let note: LibraryDocument | undefined;
    try {
      let projectId = draft.project;
      if (!choices.length) {
        const space = await invoke<LibraryProject>("library_create_project", {
          title: t("我的笔记", "My notes"),
        });
        setCreated(space);
        projectId = space.id;
        edit({ project: projectId });
      }
      note = await invoke<LibraryDocument>("library_create_document", {
        projectId,
        title: title + ".md",
        content:
          (name ? "# " + name + "\n\n" : "") + draft.text.trimEnd() + "\n",
      });
      try {
        localStorage.removeItem(key);
      } catch {
        /* the saved file is authoritative */
      }
    } catch (cause) {
      setError(
        systemMessage(cause instanceof Error ? cause.message : String(cause)),
      );
    } finally {
      lock.current = false;
      setBusy(false);
      end();
    }
    if (note) saved(note, open);
  }
  return (
    <ModalDialog
      className="note-clip quick-note"
      label={t("快记", "Quick note")}
      busy={busy}
      onClose={dismiss}
      dismissOnBackdrop={false}
    >
      <div className="modal-heading">
        <h2>{t("快记", "Quick note")}</h2>
        <button
          className="icon-button"
          disabled={busy}
          onClick={dismiss}
          aria-label={t("关闭", "Close")}
        >
          <X size={17} />
        </button>
      </div>
      <label>
        {t("保存到", "Save to")}
        {choices.length ? (
          <select
            value={draft.project}
            onChange={(e) => edit({ project: e.target.value })}
            disabled={busy}
          >
            {!choices.some((p) => p.id === draft.project) && (
              <option disabled value={draft.project}>
                {t(
                  "原空间不可用，请重新选择",
                  "Original space unavailable. Choose a space.",
                )}
              </option>
            )}
            {choices.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        ) : (
          <span>
            {t(
              "保存时将新建空间「我的笔记」",
              "Saving creates a space called My notes",
            )}
          </span>
        )}
      </label>
      <input
        aria-label={t("标题", "Title")}
        placeholder={t(
          "标题可留空，自动取首行",
          "Optional title, defaults to first line",
        )}
        maxLength={90}
        disabled={busy}
        value={draft.title}
        onChange={(e) => edit({ title: e.target.value })}
      />
      <textarea
        autoFocus
        aria-label={t("快记正文", "Quick note text")}
        rows={8}
        disabled={busy}
        placeholder={t(
          "记下此刻的想法，支持 Markdown…",
          "Capture an idea in Markdown…",
        )}
        value={draft.text}
        onChange={(e) => edit({ text: e.target.value })}
        onKeyDown={(e) => {
          if (
            !isImeEvent(e.nativeEvent) &&
            e.key === "Enter" &&
            (e.metaKey || e.ctrlKey)
          ) {
            e.preventDefault();
            void submit(false);
          }
        }}
      />
      {error && <p role="alert">{error}</p>}
      <div className="quick-note-hint">
        <small>
          {warning
            ? t(
                "本机无法暂存草稿，请先保存。",
                "Draft storage unavailable. Save before closing.",
              )
            : t("关闭后草稿保留在本机", "Closing keeps a local draft")}
        </small>
        {(draft.title || draft.text) && (
          <button
            type="button"
            className="button ghost"
            disabled={busy}
            onClick={async () => {
              if (
                await askDiscard(t("丢弃这份快记草稿？", "Discard this draft?"))
              )
                edit({ text: "", title: "" });
            }}
          >
            {t("丢弃草稿", "Discard draft")}
          </button>
        )}
      </div>
      <div className="modal-actions">
        <button
          className="button"
          disabled={busy || !valid}
          onClick={() => void submit(true)}
        >
          {t("保存并打开", "Save and open")}
        </button>
        <button
          className="button primary"
          title={/Mac/i.test(navigator.platform) ? "⌘ Enter" : "Ctrl + Enter"}
          disabled={busy || !valid}
          onClick={() => void submit(false)}
        >
          <Check size={16} />
          {t("保存笔记", "Save note")}
        </button>
      </div>
    </ModalDialog>
  );
}
