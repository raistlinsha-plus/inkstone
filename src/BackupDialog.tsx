import RecoverBackupNote, {
  type RecoverTarget,
  type BackupNote,
} from "./library/RecoverBackupNote";
import { msg, translate as t } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { invoke as call } from "./platform/ipc";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, X } from "lucide-react";
import ModalDialog from "./ModalDialog";
import { BackupStudio, type TransferProject } from "./assistant/StudioTransfer";
import BundleDialog from "./library/BundleDialog";
import { recover } from "./space/quickNote";
import {
  latestCheck,
  recordCheck,
  CheckTimes,
  DataCoverage,
  Capacity,
  type Estimate,
  type Checked,
} from "./library/DataCoverage";
import WorkArchive from "./library/WorkArchive";
import "./library/my-data.css";
interface BackupReport extends Checked {
  path: string;
  files: number;
  totalBytes: number;
  createdAt: number;
  manifestHash: string;
  mode: "backup" | "restore-preview";
  warnings: string[];
}
interface BackupValidation extends Checked {
  notes?: BackupNote[];
  valid: boolean;
  path: string;
  files: number;
  totalBytes: number;
  createdAt: number;
  schemaVersion: number;
  manifestHash: string;
  issues: string[];
  warnings: string[];
}
export default function BackupDialog({
  projects,
  libraryId,
  currentRoot,
  documentCount,
  target,
  onClose,
  onPrepare,
  onBusy,
}: {
  projects?: TransferProject[];
  libraryId?: string;
  currentRoot?: string;
  documentCount?: number;
  target?: RecoverTarget;
  onClose: () => void;
  onPrepare: () => Promise<boolean>;
  onBusy: (busy: boolean) => void;
}) {
  const [path, setPath] = useState(""),
    [parent, setParent] = useState(""),
    [name, setName] = useState(
      () =>
        `Inkstone备份-${new Date().toISOString().slice(0, 10)}.inkstone.zip`,
    ),
    [restoreName, setRestoreName] = useState("Inkstone恢复预演"),
    [validation, setValidation] = useState<BackupValidation | null>(null),
    [report, setReport] = useState<BackupReport | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [estimate, setEstimate] = useState<Estimate>();
  const [work, setWork] = useState({ history: false, templates: false });
  const includeWork = work.history || work.templates;
  const estimateBackup = () =>
    includeWork
      ? call("library_backup_estimate", { work })
      : call("library_backup_estimate");
  const [recent, setRecent] = useState(() => latestCheck(libraryId));
  const [exportSpace, chooseSpace] = useState(
    target?.projectId ?? projects?.[0]?.id ?? "",
  );
  const [exporting, setExporting] = useState<TransferProject>();
  const quickDraft = libraryId ? recover(libraryId, projects ?? []) : undefined;
  const flight = useRef(false),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const select = async (which: "parent" | "path") => {
    try {
      const result = await open({
        directory: which === "parent",
        multiple: false,
        ...(which === "path"
          ? { filters: [{ name: "Inkstone 备份", extensions: ["zip"] }] }
          : {}),
        title: which === "parent" ? "选择新建备份的父目录" : "选择已有备份包",
      });
      if (typeof result === "string" && active.current) {
        if (which === "parent") setParent(result);
        else {
          setPath(result);
          setValidation(null);
          setReport(null);
        }
      }
    } catch (e) {
      if (active.current) setError(String(e));
    }
  };
  const validName = (value: string) =>
    !!value.trim() && !/[\\/]/.test(value) && !/^\.{1,2}$/.test(value.trim());
  const run = async (
    kind: "create" | "validate" | "restore" | "estimate" | "export",
  ) => {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    if (kind !== "estimate" && kind !== "export") setReport(null);
    try {
      if (kind === "estimate") {
        setEstimate(undefined);
        const next = await estimateBackup();
        if (active.current) setEstimate(next);
      } else if (kind === "export") {
        const space = projects?.find((p) => p.id === exportSpace);
        if (space && (await onPrepare()) && active.current) setExporting(space);
      } else if (kind === "create") {
        if (!parent || !validName(name) || !/\.zip$/i.test(name.trim()))
          throw Error("请选择父目录并填写新的 ZIP 备份文件名");
        if (!(await onPrepare())) return;
        if (projects) {
          const next = await estimateBackup();
          if (!active.current) return;
          setEstimate(next);
          if (next.issues.length)
            throw Error(
              t(
                "预检发现缺件或超限，请核对上方清单。已有备份保留。",
                "Review missing files or size limits above. Existing backups were kept.",
              ),
            );
        }
        const result = await invoke<BackupReport>("library_create_backup", {
          target: parent.replace(/\/$/, "") + "/" + name.trim(),
          ...(includeWork ? { work } : {}),
        });
        if (active.current) {
          setReport(result);
          setRecent(recordCheck(libraryId, result));
          setPath(result.path);
          setValidation(null);
        }
      } else if (kind === "validate") {
        setValidation(null);
        const result = await invoke<BackupValidation>(
          "library_validate_backup",
          { path },
        );
        if (active.current) {
          setValidation(result);
          if (result.valid) setRecent(recordCheck(libraryId, result));
        }
      } else {
        if (!validation?.valid || validation.path !== path)
          throw Error("请先校验所选备份");
        if (!parent || !validName(restoreName))
          throw Error("请选择父目录并填写全新的预演文件夹名称");
        if (!(await onPrepare())) return;
        const result = await invoke<BackupReport>("library_restore_backup", {
          path,
          manifestHash: validation.manifestHash,
          target: parent.replace(/\/$/, "") + "/" + restoreName.trim(),
        });
        if (active.current) {
          setReport(result);
          setRecent(recordCheck(libraryId, result));
        }
      }
    } catch (e) {
      if (active.current) setError(String(e));
    } finally {
      flight.current = false;
      onBusy(false);
      if (active.current) setBusy(false);
    }
  };
  if (exporting)
    return (
      <BundleDialog
        projectId={exporting.id}
        documentId={null}
        title={exporting.title}
        onClose={() => setExporting(undefined)}
      />
    );
  return (
    <ModalDialog
      label={msg("我的数据与备份")}
      className="backup-modal"
      onClose={onClose}
      busy={busy}
    >
      <div className="modal-heading">
        <div>
          <h2>{msg("我的数据与备份")}</h2>
        </div>
        <button
          className="icon-button"
          disabled={busy}
          aria-label={msg("关闭我的数据与备份")}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      {projects && documentCount !== undefined && (
        <strong className="backup-count">
          {t(
            "资料库内 · " +
              projects.length +
              " 个空间 · " +
              documentCount +
              " 篇文档",
            "In the library · " +
              projects.length +
              " spaces · " +
              documentCount +
              " documents",
          )}
        </strong>
      )}
      <section className="data-overview">
        {currentRoot && (
          <small>
            {target
              ? t("当前受管空间", "Current managed space")
              : t(
                  "外部目录 · 不在整库备份内",
                  "External folder · outside library backup",
                )}{" "}
            · {currentRoot}
          </small>
        )}
        {recent ? (
          <div>
            <strong>{t("上次校验通过的备份", "Last verified archive")}</strong>
            <CheckTimes value={recent} />
            <small title={recent.manifestHash}>
              SHA-256 · {recent.manifestHash.slice(0, 16)}… ·{" "}
              {t(
                "仅本机记录，恢复前请重新校验。",
                "Local receipt. Verify again before restoring.",
              )}
            </small>
          </div>
        ) : (
          <small>
            {t(
              "本机尚无成功校验记录",
              "No successful check recorded on this device",
            )}
          </small>
        )}
        {!!(quickDraft?.text || quickDraft?.title) && (
          <div role="status" className="panel-warning">
            {t(
              "有一份仅存本机的随手记，请先保存为文档再备份。",
              "A quick draft exists only on this device. Save it as a note before backup.",
            )}
          </div>
        )}
        <div className="data-actions">
          <button
            className="button"
            disabled={busy}
            onClick={() => void run("estimate")}
          >
            {t("预估备份容量", "Estimate backup size")}
          </button>
          <small>
            {t(
              "上限 2 GiB · 单项 128 MiB · 50,000 个文件",
              "Limits: 2 GiB · 128 MiB per file · 50,000 files",
            )}
          </small>
        </div>
        {estimate && <Capacity estimate={estimate} />}
        <details>
          <summary>
            {t("备份范围和本机保留项", "Backup scope and device-only data")}
          </summary>
          <p>
            {t(
              "整库备份包含全部受管空间，按校验清单确认。未应用的表单请先保存。单篇找回只另存正文与所属附件，知识迁移用于匹配现有原文。",
              "Verify managed spaces against the archive report. Apply form edits first. Single-note recovery copies text and its assets. Knowledge transfer matches existing originals.",
            )}
          </p>
          <p>
            {t(
              "外部原件和创作素材另存。设置、密钥、口令、随手记草稿、阅读位置、翻旧稿排除项、布局、创作模板、摆设和任务对话链接仅留本机。",
              "Save external originals and studio files separately. Settings, keys, passwords, quick drafts, reading positions, rediscovery exclusions, layout, templates, decorations and task-chat links stay on this device.",
            )}
          </p>
          <p>
            {t(
              "日历与关键词索引可在本机重建。重新生成向量可能使用远程服务并产生费用。",
              "Calendar and keyword indexes can be rebuilt locally. Rebuilding embeddings may use paid remote services.",
            )}
          </p>
          <WorkArchive busy={busy} />
        </details>
        {!!projects?.length && (
          <details>
            <summary>
              {t(
                "离库导出 · 文档和附件",
                "Portable export · notes and attachments",
              )}
            </summary>
            <p>
              {t(
                "导出所选空间的可用文档和相对路径附件。解压后可用普通编辑器阅读，不含历史版本或会话。原件可在清单里另选。",
                "Export available notes and relative attachments. Read them in any text editor after extraction. No history or chats. Choose retained originals at review.",
              )}
            </p>
            <div className="data-actions">
              <select
                aria-label={t("导出空间", "Export space")}
                disabled={busy}
                value={exportSpace}
                onChange={(e) => chooseSpace(e.currentTarget.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
              <button
                className="button"
                disabled={busy || !exportSpace}
                onClick={() => void run("export")}
              >
                {t("核对导出内容", "Review export")}
              </button>
            </div>
          </details>
        )}
      </section>
      {projects?.length ? (
        <BackupStudio
          projects={projects}
          initial={target?.projectId}
          busy={busy}
          onBusy={(v) => {
            flight.current = v;
            setBusy(v);
            onBusy(v);
          }}
        />
      ) : null}
      <section className="backup-section">
        <h3>{t("1. 生成资料库备份", "1. Create a library backup")}</h3>
        <fieldset className="backup-work-options" disabled={busy}>
          <legend>
            {t("附加工作存档 · 可选", "Include a Work archive · optional")}
          </legend>
          <div className="data-actions">
            {(["history", "templates"] as const).map((key) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={work[key]}
                  onChange={(e) => {
                    setWork({ ...work, [key]: e.currentTarget.checked });
                    setEstimate(undefined);
                  }}
                />
                {key === "history"
                  ? t("本机工作历史", "Local Work history")
                  : t("个人工作模板", "Personal Work templates")}
              </label>
            ))}
          </div>
          <small>
            {includeWork
              ? t(
                  "存档未加密，可能含私人文字与引文，请妥善保管。恢复后只读，不含外部工作、授权、提醒和执行队列。",
                  "Keep this unencrypted archive private. Restored text and quotes are read-only. No external jobs, grants, reminders or queues are carried over.",
                )
              : t(
                  "默认不备份工作历史与模板。",
                  "Work history and templates are excluded by default.",
                )}
          </small>
        </fieldset>
        <label>
          {msg("保存位置")}
          <div className="path-picker">
            <input
              readOnly
              value={parent}
              placeholder={msg("选择一个父目录")}
            />
            <button
              className="button"
              disabled={busy}
              onClick={() => void select("parent")}
            >
              <FolderOpen size={14} />
              {msg("选择父目录")}
            </button>
          </div>
        </label>
        <label>
          {msg("新备份文件名")}
          <input
            aria-label={msg("备份文件名")}
            disabled={busy}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          className="button primary"
          disabled={
            busy || !parent || !validName(name) || !/\.zip$/i.test(name.trim())
          }
          onClick={() => void run("create")}
        >
          {msg("生成并校验备份")}
        </button>
      </section>
      <section className="backup-section">
        <h3>{msg("2. 校验已有备份")}</h3>
        <div className="path-picker">
          <input
            aria-label={msg("所选备份路径")}
            readOnly
            value={path}
            placeholder={msg("选择备份 ZIP 包")}
          />
          <button
            className="button"
            disabled={busy}
            onClick={() => void select("path")}
          >
            {msg("选择备份包")}
          </button>
        </div>
        <button
          className="button"
          disabled={busy || !path}
          onClick={() => void run("validate")}
        >
          {msg("校验清单与文件")}
        </button>
        {validation && (
          <div
            role="status"
            className={validation.valid ? "backup-result" : "panel-warning"}
          >
            <strong>
              {validation.valid ? msg("备份校验通过") : msg("备份校验失败")}
            </strong>
            <p>
              {validation.files} {msg("个文件 ·")}{" "}
              {(validation.totalBytes / 1024 / 1024).toFixed(2)} MB · schema{" "}
              {validation.schemaVersion}
            </p>
            {validation.valid && <DataCoverage value={validation} />}
            {validation.valid &&
              (validation.coverage?.workRuns != null ||
                validation.coverage?.workTemplates != null) && (
                <WorkArchive
                  key={validation.manifestHash}
                  busy={busy}
                  archive={{ path, manifestHash: validation.manifestHash }}
                />
              )}
            {validation.valid && (
              <small title={validation.manifestHash}>
                SHA-256 · {validation.manifestHash.slice(0, 16)}…
              </small>
            )}
            {validation.issues.map((i, n) => (
              <p key={n}>{i}</p>
            ))}
            {!!validation.warnings.length && (
              <details>
                <summary>{t("查看恢复限制", "Review recovery limits")}</summary>
                {validation.warnings.map((i, n) => (
                  <p key={n}>{i}</p>
                ))}
              </details>
            )}
          </div>
        )}
      </section>
      {target &&
        validation?.valid &&
        validation.path === path &&
        !!validation.notes?.length && (
          <RecoverBackupNote
            key={JSON.stringify([
              path,
              validation.manifestHash,
              target.projectId,
            ])}
            target={target}
            projects={projects}
            path={path}
            manifestHash={validation.manifestHash}
            notes={validation.notes}
            prepare={onPrepare}
            busy={busy}
            onBusy={(v) => {
              flight.current = v;
              setBusy(v);
              onBusy(v);
            }}
          />
        )}
      <section className="backup-section">
        <h3>{msg("3. 恢复到全新目录预演")}</h3>
        <p className="muted">
          {msg(
            "校验备份后，使用上方父目录创建隔离的恢复副本。当前工作库不被覆盖，也不会自动切换。",
          )}
        </p>
        <div className="path-picker">
          <input
            aria-label={msg("恢复预演父目录")}
            readOnly
            value={parent}
            placeholder={msg("选择恢复预演的父目录")}
          />
          <button
            className="button"
            disabled={busy}
            onClick={() => void select("parent")}
          >
            {msg("选择恢复父目录")}
          </button>
        </div>
        <label>
          {msg("新预演文件夹")}
          <input
            aria-label={msg("恢复预演文件夹名称")}
            disabled={busy}
            value={restoreName}
            onChange={(e) => setRestoreName(e.target.value)}
          />
        </label>
        <button
          className="button"
          disabled={
            busy || !validation?.valid || !parent || !validName(restoreName)
          }
          onClick={() => void run("restore")}
        >
          {msg("生成恢复预演副本")}
        </button>
      </section>
      {busy && <p role="status">{msg("正在处理，请保持当前窗口打开…")}</p>}
      {error && (
        <p className="panel-warning" role="alert">
          {error}
        </p>
      )}
      {report && (
        <div className="backup-result" role="status">
          <strong>
            {report.mode === "backup"
              ? msg("备份已生成并校验")
              : msg("恢复预演已完成，当前库保持原样")}
          </strong>
          <p>
            {report.mode === "backup"
              ? t("备份包", "Backup archive")
              : t("预演目录", "Preview folder")}{" "}
            · {report.path}
          </p>
          <p>
            {t("仍在使用当前资料库", "Current library remains active")}
            {target && " · " + target.name}
          </p>
          <DataCoverage value={report} />
          {report.mode === "backup" &&
            (report.coverage?.workRuns != null ||
              report.coverage?.workTemplates != null) && (
              <WorkArchive
                key={report.manifestHash}
                busy={busy}
                archive={{
                  path: report.path,
                  manifestHash: report.manifestHash,
                }}
              />
            )}
          <p>
            {report.files} {msg("个文件 ·")}{" "}
            {(report.totalBytes / 1024 / 1024).toFixed(2)} MB
          </p>
          <small title={report.manifestHash}>
            SHA-256 · {report.manifestHash.slice(0, 16)}…
          </small>
          {!!report.warnings.length && (
            <details>
              <summary>{t("查看恢复限制", "Review recovery limits")}</summary>
              {report.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </details>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
