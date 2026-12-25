import { useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import { markdown, noteLabels, type Entry } from "./Decisions";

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
  const [saved, finish] = useState<{
    title: string;
    created: boolean;
    indexed: boolean;
  }>();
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
    try {
      const { draft, at } = entry;
      if (!save) {
        const [fresh] = await invoke<Entry[]>("decision_list", {
          project,
          id: draft.id,
          beforeRevision: null,
        });
        if (generation.current !== token) return;
        if (
          !fresh ||
          !current(fresh) ||
          fresh.at !== at ||
          fresh.draft.id !== draft.id ||
          fresh.draft.revision !== draft.revision ||
          fresh.draft.expires !== draft.expires ||
          fresh.draft.anchors.length !== draft.anchors.length ||
          fresh.draft.anchors.some(
            (a, i) =>
              a.hash !== draft.anchors[i].hash ||
              a.documentId !== draft.anchors[i].documentId ||
              a.startLine !== draft.anchors[i].startLine ||
              a.endLine !== draft.anchors[i].endLine ||
              a.role !== draft.anchors[i].role,
          ) ||
          markdown(fresh) !== markdown(entry)
        ) {
          warn(invalid);
          return;
        }
        rename(
          Array.from(
            draft.decision.replace(illegal, " ").trim().replace(/^\.+/, ""),
          )
            .slice(0, 48)
            .join(""),
        );
        show(markdown(fresh));
        return;
      }
      // The backend re-reads the newest revision and checks its exact rendered
      // Markdown before creating one managed document per saved version.
      const doc = await invoke<{
        title: string;
        created: boolean;
        indexed: boolean;
      }>("decision_save_note", {
        project,
        request: {
          id: draft.id,
          revision: draft.revision,
          at,
          title,
          preview,
          labels: noteLabels(entry),
        },
      });
      if (
        !doc?.title ||
        typeof doc.created !== "boolean" ||
        typeof doc.indexed !== "boolean"
      )
        throw Error("Invalid receipt");
      if (generation.current !== token) return;
      show("");
      finish(doc);
      void onCreated?.().catch(() => {});
    } catch (e) {
      if (generation.current !== token) return;
      if (String(e).startsWith("BUSY:")) {
        warn(
          t(
            "请等当前问答或资料更新完成后再试。",
            "Wait for the current answer or update to finish, then try again.",
          ),
        );
        return;
      }
      show("");
      warn(
        String(e) === "DECISION_NOTE_TRASHED"
          ? t(
              "该版本的笔记在回收站，请先恢复。",
              "Restore the note for this version from Trash first.",
            )
          : !save || String(e).includes("Refresh and check the sources.")
            ? invalid
            : t(
                "未确认保存结果，请先检查文档列表。",
                "Save unconfirmed. Check the document list first.",
              ),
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
        {saved.created
          ? t("已保存", "Saved")
          : t("本版本已另存", "This version was already saved")}{" "}
        · {saved.title}
        {!saved.indexed && (
          <small> · {t("索引待更新。", "Index update pending.")}</small>
        )}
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
              "每个版本只创建一份笔记。它可被本空间检索，删除决定或来源不会删除笔记。",
              "Creates one searchable note per version in this space. Deleting the decision or its sources keeps the note.",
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
