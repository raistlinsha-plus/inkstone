import { useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  type Draft,
  confirmDiscard,
  createNoteSpace,
  recover,
  saveNote,
  storeDraft,
  settleDraft,
} from "../space/quickNote";
import { Check, X, FileUp, TextQuote } from "lucide-react";
import type { LibraryProject, LibraryDocument } from "../library";
import { isTaskNote } from "../library/mediaTypes";
import ModalDialog from "../ModalDialog";
import { translate as t, systemMessage } from "../i18n";
import { isImeEvent } from "../platform/ime";
import "../assistant/note-clip.css";

export interface QuickNoteQuit {
  confirmExit: () => Promise<boolean>;
  resume: () => void;
}

export default function QuickNote({
  quitGuard,
  importFiles,
  selection,
  library,
  projects,
  current,
  close,
  begin,
  end,
  saved,
}: {
  quitGuard?: Ref<QuickNoteQuit>;
  importFiles?: (project:string) => void;
  selection?: () => string;
  library: string;
  projects: LibraryProject[];
  current?: string | null;
  close: () => void;
  begin: () => boolean;
  end: () => void;
  saved: (note: LibraryDocument, open: boolean) => void;
}) {
  const [draft, setDraft] = useState(() => recover(library, projects, current));
  const [passage, setPassage] = useState(()=>selection?.().trim() || "");
  const original = useRef(draft);
  const recovered = !!(original.current.text || original.current.title);
  const [created, setCreated] = useState<LibraryProject>();
  const choices = (
    created && !projects.some((p) => p.id === created.id)
      ? [...projects, created]
      : projects
  ).filter((p) => !p.archived);
  const originalSpace =
    projects.find((p) => p.id === original.current.project)?.title ??
    original.current.projectName;
  const missingDestination =
    !!draft.project && !choices.some((p) => p.id === draft.project);
  const [warning, warn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const frozen = useRef(false);
  const body = useRef<HTMLTextAreaElement>(null);
  const restore = useRef<(() => void) | null>(null);
  function rememberInput() {
    const active = document.activeElement;
    const input = active instanceof HTMLInputElement && active.closest(".quick-note") ? active : body.current;
    if (!input) return;
    const start = input.selectionStart, end = input.selectionEnd, direction = input.selectionDirection;
    const top = input.scrollTop;
    restore.current = () => requestAnimationFrame(() => {
      if (!input.isConnected || input.disabled || input.closest("[inert]")) return;
      input.focus({preventScroll:true});
      if (start != null && end != null) input.setSelectionRange(start,end,direction ?? undefined);
      input.scrollTop = top;
    });
  }
  const name = draft.title.trim().replace(/\.md$/i, "");
  const valid =
    !draft.pending &&
    !!draft.text.trim() &&
    !missingDestination &&
    (!choices.length || choices.some((p) => p.id === draft.project));
  function edit(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    if (patch.project !== undefined)
      next.projectName = choices.find((p) => p.id === patch.project)?.title;
    else if (!next.projectName)
      next.projectName = choices.find((p) => p.id === next.project)?.title;
    setDraft(next);
    setError("");
    try {
      storeDraft(library, next);
      warn(false);
    } catch {
      warn(true);
    }
  }
  async function askDiscard(message: string) {
    if (lock.current) return false;
    rememberInput();
    lock.current = true;
    setBusy(true);
    let confirmed = false;
    try {
      confirmed = await confirmDiscard(message, t("快记", "Quick note"));
      return confirmed;
    } catch {
      setError(
        t("无法确认操作，已保留草稿。", "Could not confirm. Draft kept."),
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
      if (!confirmed) restore.current?.();
    }
  }
  async function canLeave() {
    if (lock.current) return false;
    return !warning || await askDiscard(t(
      "草稿无法保留，仍要关闭？",
      "The draft cannot be kept. Close anyway?",
    ));
  }
  async function dismiss() {
    if (await canLeave()) close();
  }
  // Native quit bypasses ModalDialog. Keep the same decision and hold the
  // approved snapshot still until all other quit guards also accept.
  useImperativeHandle(quitGuard, () => ({
    async confirmExit() {
      if (lock.current) return false;
      rememberInput();
      if (!await canLeave() || lock.current) return false;
      frozen.current = true;
      lock.current = true;
      setBusy(true);
      return true;
    },
    resume() {
      if (!frozen.current) return;
      frozen.current = false;
      lock.current = false;
      setBusy(false);
      restore.current?.();
    },
  }));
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
    let projectId = draft.project;
    try {
      if (!choices.length) {
        const space = await createNoteSpace(t("我的笔记", "My notes"));
        setCreated(space);
        projectId = space.id;
        edit({ project: projectId });
      }
      try {
        storeDraft(library, { ...draft, project: projectId, pending: true });
      } catch {
        warn(true);
      }
      note = await saveNote(
        projectId,
        title + ".md",
        (name ? "# " + name + "\n\n" : "") + draft.text.trimEnd() + "\n",
      );
      settleDraft(library);
    } catch (cause) {
      if (/中断|interrupted|channel closed/i.test(String(cause))) {
        setDraft((d) => ({ ...d, pending: true }));
      } else {
        setDraft((d) => ({ ...d, pending: false }));
        try {
          storeDraft(library, { ...draft, project: projectId });
        } catch {
          warn(true);
        }
      }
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
          onMouseDown={e=>e.preventDefault()}
          onClick={dismiss}
          aria-label={t("关闭", "Close")}
        >
          <X size={17} />
        </button>
      </div>
      {draft.pending && (
        <div role="alert">
          {t(
            "上次保存结果未知。请先核对文档列表，避免重复保存。",
            "Check your documents before retrying the interrupted save.",
          )}
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() => edit({ pending: false })}
          >
            {t("已核对，继续编辑", "Checked, continue editing")}
          </button>
        </div>
      )}
      {recovered && (
        <small role="status">
          {t("已恢复此设备的快记草稿", "Recovered this device’s quick note")}
          {originalSpace &&
            " · " + t("原空间", "Original space") + " · " + originalSpace}
        </small>
      )}
      {missingDestination && !choices.length && (
        <div role="alert">
          {t(
            "原空间不可用。请先确认新笔记的去向。",
            "Original space unavailable. Confirm where to save first.",
          )}
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() => edit({ project: "" })}
          >
            {t("改存新空间「我的笔记」", "Use a new My notes space")}
          </button>
        </div>
      )}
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
        ) : missingDestination ? null : (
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
        ref={body}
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
            !e.repeat &&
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
        {warning && (draft.title || draft.text) && <button type="button" className="button ghost"
          disabled={busy} onClick={async () => {
            try {
              await navigator.clipboard.writeText([draft.title,draft.text].filter(Boolean).join("\n\n"));
              setError(t("已复制快记内容。", "Quick note copied."));
            } catch {
              body.current?.focus();
              body.current?.select();
              setError(t("无法复制，请手动复制正文。","Could not copy. Copy the selected text manually."));
            }
          }}>{t("复制快记","Copy note")}</button>}
        {(draft.title || draft.text) && (
          <button
            type="button"
            className="button ghost"
            disabled={busy}
            onClick={async () => {
              if (
                await askDiscard(t("丢弃这份快记草稿？", "Discard this draft?"))
              )
                edit({ text: "", title: "", pending: false });
            }}
          >
            {t("丢弃草稿", "Discard draft")}
          </button>
        )}
      </div>
      <div className="modal-actions">
        {passage && <button type="button" className="button ghost"
          disabled={busy || draft.pending}
          onClick={()=>{
            edit({text:[draft.text,passage].filter(Boolean).join("\n\n")});
            setPassage("");
            body.current?.focus();
          }}><TextQuote size={15}/>{t("加入选段","Add selection")}</button>}
        {importFiles && draft.project && !missingDestination && <button type="button" className="button ghost"
          title={t("打开导入预览，保留本机草稿","Open import preview and keep this local draft")}
          disabled={busy || warning || draft.pending}
          onClick={()=>{ if(!lock.current) importFiles(draft.project); }}>
          <FileUp size={15}/>{t("导入文件…","Import files…")}</button>}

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
