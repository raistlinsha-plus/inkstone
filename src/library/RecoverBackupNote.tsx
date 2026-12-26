import { useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t, systemMessage } from "../i18n";
import { useRead } from "../space/state";
import type { LibraryDocument } from "../library";
import "./delivery.css";

export type BackupNote = {
  id: string;
  title: string;
  space: string;
  trashed: boolean;
};
type Preview = {
  title: string;
  content: string;
  assets: number;
  saved?: LibraryDocument | null;
};
export type RecoverTarget = {
  projectId: string;
  name: string;
  refresh: () => Promise<void>;
  open?: (doc:LibraryDocument)=>void;
};
export default function RecoverBackupNote({
  target,
  projects,
  notes,
  path,
  manifestHash,
  prepare,
  busy,
  onBusy,
}: {
  target: RecoverTarget;
  projects?: {id:string; title:string; archived?:boolean}[];
  notes: BackupNote[];
  path: string;
  manifestHash: string;
  prepare: () => Promise<boolean>;
  busy: boolean;
  onBusy: (v: boolean) => void;
}) {
  const [filter, setFilter] = useState("");
  const [documentId, choose] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<LibraryDocument>();
  const [destination,setDestination] = useState(target.projectId);
  const choices=projects?.filter(p=>!p.archived) ?? [{id:target.projectId,title:target.name}];
  const project=choices.find(p=>p.id===destination) ?? choices[0];
  const flight = useRef(false);
  const request = useRef("");
  function select(id: string) {
    setError("");
    setSaved(undefined);
    choose(id);
    request.current = id ? crypto.randomUUID() : "";
  }
  const matches = notes.filter((n) =>
    (n.title + " " + n.space)
      .toLocaleLowerCase()
      .includes(filter.trim().toLocaleLowerCase()),
  );
  const args = { path, manifestHash, documentId, projectId: project?.id };
  const preview = useRead(documentId && project ? JSON.stringify(args) : null, () =>
    invoke<Preview>("library_backup_note", args),
  );
  const save = async () => {
    if (flight.current || !project || busy || !preview?.value || saved) return;
    flight.current = true;
    onBusy(true);
    setError("");
    try {
      if (!(await prepare())) return;
      const result = await invoke<Preview>("library_backup_note", {
        ...args,
        operation: request.current,
      });
      if (!result.saved)
        throw Error(t("未取得恢复结果", "Missing recovery result"));
      setSaved(result.saved);
      await target.refresh();
    } catch (e) {
      setError(systemMessage(String(e)));
    } finally {
      flight.current = false;
      onBusy(false);
    }
  };
  return (
    <section className="backup-section recover-note">
      <h3>{t("找回单篇文档", "Recover one note")}</h3>
      <label>{t("恢复到空间","Restore to space")}
        <select value={project?.id ?? ""} disabled={busy || !choices.length}
          onChange={e=>{ setDestination(e.target.value); select(documentId); }}>
          {choices.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
      </label>
      {!project && <p role="alert">{t("没有可写空间，请先恢复或新建空间。","Restore or create a writable space first.")}</p>}
      <p>
        {t(
          `正文与本篇附件将另存到「${project?.title ?? "—"}」。同名文档不会被覆盖。跨文档链接、任务和索引需另行核对。`,
          `Save a new copy with this note’s attachments in “${project?.title ?? "—"}”. Existing notes remain unchanged. Check cross-links, tasks and indexing afterwards.`,
        )}
      </p>
      <div className="path-picker">
        <input
          type="search"
          aria-label={t("筛选备份文档", "Filter backup notes")}
          placeholder={t("搜索标题或空间…", "Search title or space…")}
          value={filter}
          disabled={busy}
          onChange={(e) => {
            setFilter(e.target.value);
            select("");
          }}
        />
        <select
          aria-label={t("选择备份文档", "Select a backup note")}
          disabled={busy}
          value={documentId}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">
            {t(
              `选择文档（${matches.length}）`,
              `Select note (${matches.length})`,
            )}
          </option>
          {matches.map((n) => (
            <option key={n.id} value={n.id}>
              {n.space} / {n.title}
              {n.trashed && t(" · 回收站", " · Trash")}
            </option>
          ))}
        </select>
      </div>
      {documentId && !preview && (
        <p role="status">{t("读取备份正文…", "Reading backup…")}</p>
      )}
      {preview?.value && (
        <>
          <p>
            {preview.value.title} ·{" "}
            {t(
              `${preview.value.assets} 个附件`,
              `${preview.value.assets} attachments`,
            )}
          </p>
          <pre
            tabIndex={0}
            aria-label={t("备份正文预览", "Review backup text")}
          >
            {preview.value.content}
          </pre>
          {saved ? (
            <p role="status">
              {t("已另存为 ", "Saved as ")}
              {saved.title} · {t("请核对跨文档链接、任务与附件。","Check links, tasks and attachments.")}
              {target.open && <button type="button" disabled={busy} onClick={()=>target.open?.(saved)}>{t("打开副本","Open copy")}</button>}
            </p>
          ) : (
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => void save()}
            >
              {t("另存为新文档", "Save a new copy")}
            </button>
          )}
        </>
      )}
      {(error || preview?.error) && (
        <p role="alert">{error || preview?.error}</p>
      )}
    </section>
  );
}
