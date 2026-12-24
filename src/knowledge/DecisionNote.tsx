import { useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import { markdown, type Entry } from "./Decisions";

type Props = { project: string; entry: Entry; onCreated?: () => Promise<void> };
function current({ draft, references }: Entry) {
  return (
    draft.revision > 0 &&
    (!draft.expires || draft.expires > Date.now()) &&
    references.length === draft.anchors.length &&
    references.every((r, i) => {
      const a = draft.anchors[i];
      return (
        r.status === "current" &&
        r.current &&
        r.current.documentId === a.documentId &&
        r.current.hash === a.hash &&
        r.current.startLine === a.startLine &&
        r.current.endLine === a.endLine &&
        r.current.role === a.role &&
        !!r.quote.trim() &&
        (!r.previous || r.previous === r.quote)
      );
    })
  );
}
const illegal = /[\\/:*?"<>|\p{Cc}]/gu;
function filename(name: string) {
  const stem = name.trim().replace(/\.md$/i, "").trim();
  const title = stem + ".md";
  return !stem ||
    stem.startsWith(".") ||
    stem.match(illegal) ||
    Array.from(title).length > 120 ||
    new TextEncoder().encode(title).length > 240
    ? ""
    : title;
}

export function DecisionNote(props: Props) {
  const {
    project,
    entry: { draft, at },
  } = props;
  return (
    <Note
      key={JSON.stringify([project, draft.id, draft.revision, at])}
      {...props}
    />
  );
}

function Note({ project, entry, onCreated }: Props) {
  const [preview, show] = useState("");
  const [name, rename] = useState("");
  const [saved, finish] = useState("");
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const invalid = t(
    "请刷新并核对决定、有效期和来源。",
    "Refresh and check the decision, expiry and sources.",
  );
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const remaining = () => {
      const ms = entry.draft.expires - Date.now();
      if (ms > 0) timer = setTimeout(remaining, Math.min(ms, 2147483647));
      else {
        show("");
        warn(invalid);
      }
    };
    if (entry.draft.expires) remaining();
    return () => {
      clearTimeout(timer);
      generation.current++;
      pending.current = false;
      show("");
      warn("");
      wait(false);
    };
  }, [entry, invalid]);

  const title = filename(name);
  async function run(save: boolean) {
    if (
      pending.current ||
      !project ||
      !current(entry) ||
      (save && (!title || !preview))
    )
      return;
    pending.current = true;
    const token = generation.current;
    wait(true);
    warn("");
    let writing = false;
    try {
      // The native reader checks the active space and re-reads indexed sources.
      // Only the newest saved revision may be copied, even when history exists.
      const [fresh] = await invoke<Entry[]>("decision_list", {
        project,
        id: entry.draft.id,
        beforeRevision: null,
      });
      if (generation.current !== token) return;
      if (
        !fresh ||
        !current(fresh) ||
        fresh.at !== entry.at ||
        fresh.draft.id !== entry.draft.id ||
        fresh.draft.revision !== entry.draft.revision ||
        fresh.draft.expires !== entry.draft.expires ||
        fresh.draft.anchors.some(
          (a, i) =>
            a.hash !== entry.draft.anchors[i]?.hash ||
            a.documentId !== entry.draft.anchors[i]?.documentId,
        ) ||
        fresh.draft.anchors.length !== entry.draft.anchors.length ||
        markdown(fresh) !== markdown(entry) ||
        (save && markdown(fresh) !== preview)
      ) {
        show("");
        warn(invalid);
        return;
      }
      if (!save) {
        rename(
          Array.from(
            fresh.draft.decision
              .replace(illegal, " ")
              .trim()
              .replace(/^\.+/, ""),
          )
            .slice(0, 48)
            .join(""),
        );
        show(markdown(fresh));
        return;
      }
      writing = true;
      const doc = await invoke<{ title: string }>("library_create_document", {
        projectId: project,
        title,
        content: preview,
      });
      void onCreated?.().catch(() => {});
      if (generation.current === token) {
        show("");
        finish(doc.title);
      }
    } catch {
      if (generation.current !== token) return;
      show("");
      warn(
        writing
          ? t(
              "未确认保存结果，请先检查文档列表。",
              "Save unconfirmed. Check the document list first.",
            )
          : invalid,
      );
    } finally {
      if (generation.current === token) {
        pending.current = false;
        wait(false);
      }
    }
  }
  if (!current(entry) || !project) return <small>{invalid}</small>;
  if (saved)
    return (
      <p role="status">
        {t("已保存", "Saved")} · {saved}
      </p>
    );
  return (
    <div className="ink-decision-note">
      {!preview ? (
        <button type="button" disabled={busy} onClick={() => void run(false)}>
          {t("另存为笔记", "Save as a note")}
        </button>
      ) : (
        <>
          <label>
            {t("笔记文件名", "Note filename")} (.md)
            <input
              type="text"
              value={name}
              disabled={busy}
              aria-invalid={!title}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          {!title && (
            <small role="alert">
              {t(
                "请用简短的文件名，不含路径或特殊符号。",
                "Use a short filename without paths or special characters.",
              )}
            </small>
          )}
          <label>
            Markdown
            <textarea readOnly rows={8} value={preview} />
          </label>
          <small>
            {t(
              "在当前空间新建可检索的独立笔记，重名自动编号。来源变更或删除后，副本仍会保留。",
              "Creates a separate, searchable note in this space. Duplicate names are numbered. The copy remains when sources change or are deleted.",
            )}
          </small>
          <header>
            <button type="button" disabled={busy} onClick={() => show("")}>
              {t("取消", "Cancel")}
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || !title}
              onClick={() => void run(true)}
            >
              {t("保存笔记", "Save note")}
            </button>
          </header>
        </>
      )}
      {busy && <small role="status">{t("正在核对…", "Checking…")}</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
