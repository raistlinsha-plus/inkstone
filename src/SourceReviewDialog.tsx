import { msg, translate as t } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { History, RefreshCw, X } from "lucide-react";
import { changedPassages } from "./assistant/revisionDraft";
import {useRead} from "./space/state";
import ModalDialog from "./ModalDialog";
import type { LibraryDocument } from "./library";

export interface SourceUpdatePreview {
  documentId: string;
  title: string;
  status:
    | "unchanged"
    | "source-changed"
    | "local-changed"
    | "conflict"
    | "unavailable"
    | "baseline-unavailable";
  managedHash: string;
  managedFingerprint: string;
  sourceFingerprint: string | null;
  canUpdate: boolean;
  canKeepBoth?: boolean;
  message: string;
  currentContent: string;
  sourceContent: string | null;
  attachmentChanges: string[];
  warnings: string[];
}
interface Version {
  id: string;
  created: number;
  reason: string;
  contentHash: string;
  attachmentCount: number;
}
interface MutationResult {
  document: LibraryDocument;
  warning: string | null;
}

export default function SourceReviewDialog({
  document,
  initialTab = "source",
  spaceName,
  onClose,
  onChanged,
  onBusy,
}: {
  document: LibraryDocument;
  initialTab?: "source" | "history";
  spaceName?: string;
  onClose: () => void;
  onChanged: (doc: LibraryDocument) => Promise<void>;
  onBusy: (busy: boolean) => void;
}) {
  const [preview, setPreview] = useState<SourceUpdatePreview | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [tab, setTab] = useState(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [committed, setCommitted] = useState(false);
  const [restore, setRestore] = useState<string | null>(null);
  const selected = versions.find(v => v.id === restore);
  const versionDate = (v:Version) => new Date(v.created * (v.created < 1e12 ? 1000 : 1)).toLocaleString();
  const historyState = useRead(restore && preview ? JSON.stringify([document.id, restore, preview.managedFingerprint]) : null,
    () => invoke<{content:string;currentCount:number;versionCount:number;attachmentsChanged:boolean}>("library_preview_version", {
      id: document.id, versionId: restore, expectedManagedFingerprint: preview?.managedFingerprint,
    }));
  const historical = historyState?.value;
  const versionChanges = useMemo(() => !historical || !preview ? [] :
    changedPassages(preview.currentContent, historical.content), [preview,historical]);
  const [changesOnly, setChangesOnly] = useState(true);
  const differences = useMemo(() => {
    if (!preview || preview.sourceContent == null || preview.sourceContent === preview.currentContent) return [];
    return changedPassages(preview.currentContent, preview.sourceContent);
  }, [preview]);
  const mounted = useRef(true),
    inFlight = useRef(false),
    sequence = useRef(0);
  const load = async () => {
    const id = ++sequence.current;
    setPreview(null);
    setVersions([]);
    setRestore(null);
    setError("");
    setBusy(true);
    try {
      const [p, h] = await Promise.all([
        invoke<SourceUpdatePreview>("library_check_source_update", {
          id: document.id,
        }),
        invoke<Version[]>("library_history", { id: document.id }),
      ]);
      if (mounted.current && sequence.current === id) {
        setPreview(p);
        setVersions(h);
      }
    } catch (e) {
      if (mounted.current && sequence.current === id) setError(String(e));
    } finally {
      if (mounted.current && sequence.current === id) setBusy(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      ++sequence.current;
    };
  }, [document.id]);
  const mutate = async (kind: "update" | "copy" | "restore") => {
    if (!preview || inFlight.current || busy || committed || (kind === "restore" && !historical)) return;
    inFlight.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    let result: MutationResult | undefined;
    try {
      result =
        kind === "restore"
          ? await invoke<MutationResult>("library_restore_version", {
              id: document.id,
              versionId: restore,
              expectedManagedFingerprint: preview.managedFingerprint,
            })
          : await invoke<MutationResult>("library_apply_source_update", {
              id: document.id,
              expectedManagedFingerprint: preview.managedFingerprint,
              expectedSourceFingerprint: preview.sourceFingerprint,
              keepBoth: kind === "copy",
            });
      setCommitted(true);
      if (mounted.current) {
        try {
          await onChanged(result.document);
          if (result.warning)
            setError(`文件已保存：${result.warning}。请关闭后重新检查。`);
          else onClose();
        } catch (e) {
          setError(`文件已保存，刷新失败，请关闭后重新打开：${String(e)}`);
        }
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
      onBusy(false);
    }
  };
  return (
    <ModalDialog
      label={msg("来源更新与历史版本")}
      className="source-review-modal"
      busy={busy}
      onClose={onClose}
    >
      <div className="modal-heading">
        <div>
          <h2>{document.title}</h2>
          {spaceName && <p>{msg("所属空间：")}{spaceName}</p>}
          <p>{msg("比较外部原件与当前副本；更新前保留可恢复版本。")}</p>
        </div>
        <button
          className="icon-button"
          aria-label={msg("关闭来源比较")}
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="source-review-tabs">
        <button
          aria-pressed={tab === "source"}
          onClick={() => setTab("source")}
        >
          <RefreshCw size={16} />
          {msg("来源更新")}
        </button>
        <button
          aria-pressed={tab === "history"}
          onClick={() => setTab("history")}
        >
          <History size={16} />
          {msg("历史版本")}
        </button>
        <button disabled={busy} onClick={() => void load()}>
          {msg("重新检查")}
        </button>
      </div>
      {error && (
        <p role="alert" className="panel-warning">
          {error}
        </p>
      )}
      {busy && <p role="status">{msg("正在检查或保存，请稍候…")}</p>}
      {tab === "source" && preview && (
        <>
          <p role="status" className="source-update-status">
            {preview.message}
          </p>
          {preview.warnings.map((w, i) => (
            <p className="panel-warning" key={i}>
              {w}
            </p>
          ))}
          {!!preview.attachmentChanges.length && (
            <details open>
              <summary>{msg("附件变化（")}{preview.attachmentChanges.length}）</summary>
              <ul>
                {preview.attachmentChanges.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </details>
          )}
          {document.source && <details>
            <summary>{t("外部原件位置", "Original file location")}</summary>
            <p dir="auto" className="source-original-path">{document.source}</p>
          </details>}
          {differences.length > 0 && (
            <label className="source-diff-toggle">
              <input type="checkbox" checked={changesOnly} onChange={e => setChangesOnly(e.target.checked)} />
              {t("仅显示有变化的段落", "Show changed paragraphs only")}
            </label>
          )}
          {changesOnly && differences.length > 0 ? (
            <section className="source-differences" aria-label={t("正文变化", "Text changes")}>
              {differences.map((part, index) => (
                <div className="source-diff-pair" key={index}>
                  {part.before && <div><b>{msg("当前副本")}</b><pre>{part.before}</pre></div>}
                  {part.after && <div><b>{msg("原件更新后的内容")}</b><pre>{part.after}</pre></div>}
                </div>
              ))}
            </section>
          ) : <div className="source-comparison">
            <label>
              {msg("当前副本")}
              <textarea
                readOnly
                aria-label={msg("当前副本内容")}
                value={preview.currentContent}
              />
            </label>
            <label>
              {msg("原件更新后的内容")}
              <textarea
                readOnly
                aria-label={msg("原件更新后的内容")}
                value={preview.sourceContent ?? "原件当前不可读取"}
              />
            </label>
          </div>}
          {preview.canUpdate && <p className="muted">{t("更新会替换整个空间副本，预览筛选不改变写入范围。","Updating replaces the entire space copy regardless of the preview filter.")} {t("正文差异组","Text change groups")} {differences.length} · {t("附件变更提示","Attachment notices")} {preview.attachmentChanges.length}</p>}
          <div className="modal-actions">
            <button className="button" onClick={onClose} disabled={busy}>
              {msg("取消")}
            </button>
            <div />
            <button
              className="button"
              disabled={
                busy || committed ||
                !preview.sourceFingerprint ||
                preview.sourceContent === null ||
                preview.canKeepBoth === false ||
                preview.status === "unchanged"
              }
              onClick={() => void mutate("copy")}
            >
              {msg("保留两份")}
            </button>
            <button
              className="button primary"
              disabled={busy || committed || !preview.canUpdate}
              onClick={() => void mutate("update")}
            >
              {msg("更新已有文档")}
            </button>
          </div>
        </>
      )}
      {tab === "history" && (
        <div className="source-history">
          <p>{msg("更新或恢复前的正文与附件一并保留；恢复不会修改外部原件。")}</p>
          {!busy && !versions.length && (
            <p>{msg("尚无历史版本。首次更新后会在这里保留旧版本。")}</p>
          )}
          <div className="version-list">
          {versions.map((v) => (
            <div className="source-version" key={v.id} data-selected={restore === v.id}>
              <span>
                <strong>
                  {new Date(
                    v.created * (v.created < 1e12 ? 1000 : 1),
                  ).toLocaleString()}
                </strong>
                <small>
                  {v.reason} · {v.attachmentCount} {msg("个附件")}
                </small>
              </span>
              <button
                className="button"
                disabled={busy || committed || !preview}
                aria-pressed={restore === v.id}
                aria-description={versionDate(v)}
                onClick={() => setRestore(v.id)}
              >
                {msg("选择恢复")}
              </button>
            </div>
          ))}
          </div>
          {selected && (
            <section className="version-preview">
              <strong role="status">{t("所选版本","Selected version")} · {versionDate(selected)} · {selected.reason}</strong>
              {!historyState && <p>{t("正在读取版本…","Loading version…")}</p>}
              {historyState?.error && <p role="alert">{historyState.error}</p>}
              {historical && <>
                <p>{historical.attachmentsChanged ? t("附件已变化","Attachments changed") : t("附件相同","Same attachments")} · {historical.currentCount} → {historical.versionCount}</p>
                <div className="source-differences" tabIndex={0}>
                  {versionChanges.length ? versionChanges.map((part,index) => <div key={index} className="source-diff-pair">
                    <div><b>{msg("当前副本")}</b><pre>{part.before || "—"}</pre></div>
                    <div><b>{t("恢复后","After restoring")}</b><pre>{part.after || "—"}</pre></div>
                  </div>) : <p>{t("两版正文相同","Identical note text")}</p>}
                  <details><summary>{t("查看所选版本全文","Read the selected version")}</summary><pre>{historical.content}</pre></details>
                </div>
              </>}
              <p>{msg("将恢复所选版本，当前副本先保留为另一历史版本。")}</p>
              <button
                className="button"
                disabled={busy}
                onClick={() => setRestore(null)}
              >
                {msg("取消恢复")}
              </button>
              <button
                className="button primary"
                disabled={busy || committed || !preview || !historical}
                onClick={() => void mutate("restore")}
              >
                {msg("确认恢复此版本")} · {versionDate(selected)}
              </button>
            </section>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
