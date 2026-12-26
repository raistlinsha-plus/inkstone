import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Archive, Download, RefreshCw, Upload } from "lucide-react";
import { translate as t, systemMessage } from "../i18n";
import "./studio-transfer.css";

export interface StudioCoverage {
  works: number;
  images: number;
  videos: number;
  loose: number;
  pending: number;
  local: number;
  issues: string[];
  blocked: string[];
}
interface Transfer {
  folder?: string;
  digest: string;
  parts: number;
  assets: number;
  works: number;
  issues: string[];
  focus?: string;
}
export const inspectStudio = (projectId: string) =>
  invoke<StudioCoverage>("studio_work", {
    projectId,
    action: "coverage",
    work: null,
  });

type PanelProps = {
  projectId: string;
  busy: boolean;
  onBusy: (value: boolean) => void;
  coverage?: StudioCoverage;
  onReload: (restored?: string) => Promise<void>;
  disabled?: boolean;
  work?: { name: string };
  names?: Record<string,string>;
  inspect?: (id:string)=>void;
  pending?: {id:string; label:string; reason:string}[];
  readOnly?: boolean;
  issues?: string[];
};
export function StudioTransfer({
  projectId,
  busy,
  onBusy,
  coverage,
  onReload,
  work,
  disabled,
  readOnly,
  issues = [], names = {}, inspect, pending = [],
}: PanelProps) {
  const [result, setResult] = useState<Transfer>();
  const [error, setError] = useState("");
  const [operation, setOperation] = useState("");
  const running = useRef(false);
  const warnings = coverage?.issues ?? [];
  const count = (coverage?.images ?? 0) + (coverage?.videos ?? 0);
  async function run(action: "backup" | "recover" | "retry", single = false) {
    if (busy || running.current) return;
    running.current = true;
    onBusy(true);
    setOperation(action);
    setError("");
    setResult(undefined);
    try {
      if (action === "retry") return await onReload();
      const report = await invoke<Transfer | null>("studio_work", {
        projectId,
        action,
        work: single ? work : null,
      });
      if (!report) return;
      setResult(report);
      if (action === "recover") await onReload(report.focus ?? "");
    } catch (e) {
      setError(systemMessage(e instanceof Error ? e.message : String(e)));
    } finally {
      setOperation("");
      running.current = false;
      onBusy(false);
    }
  }
  const retry = (
    <button
      type="button"
      className="button"
      disabled={busy || disabled}
      onClick={() => void run("retry")}
    >
      <RefreshCw size={14} />
      {t("重新读取", "Reload")}
    </button>
  );
  const hasWarning = warnings.length > 0 || issues.length > 0;
  return (
    <section className="studio-transfer">
      {hasWarning && (
        <div className="st-warning" role="alert">
          <span>
            {issues.length > 0 &&
              t(
                "未能读取" + issues.join("、") + "。",
                "Couldn't read " + issues.join(", ") + ". ",
              )}
            {warnings.length > 0 &&
              t(
                "有 " + warnings.length + " 条记录需检查。",
                warnings.length + " entries need attention. ",
              )}
            {t(
              "其余素材可用，可重试或导入副本。",
              "Retry or import a copy. Available assets are kept.",
            )}
          </span>
          {retry}
        </div>
      )}
      <details>
        <summary>
          <Archive size={15} />
          <strong>{t("创作迁移", "Studio transfer")}</strong>
          {coverage && (
            <span>
              {t(
                coverage.works +
                  " 个作品 · " +
                  count +
                  " 份素材 · " +
                  coverage.pending +
                  " 个待取回 · " +
                  coverage.local +
                  " 条仅本机",
                coverage.works +
                  " works · " +
                  count +
                  " assets · " +
                  coverage.pending +
                  " pending · " +
                  coverage.local +
                  " local only",
              )}
            </span>
          )}
        </summary>
        <div className="st-body">
          {coverage && (
            <div className="st-facts">
              <span>
                {t("图片", "Images")} <b>{coverage.images}</b>
              </span>
              <span>
                {t("本机视频", "Local videos")} <b>{coverage.videos}</b>
              </span>
              <span>
                {t("其中未归组", "Ungrouped")} <b>{coverage.loose}</b>
              </span>
              <span>
                {t("仅本机状态", "Local statuses")} <b>{coverage.local}</b>
              </span>
            </div>
          )}
          <small>
            {t(
              "分卷包含所选空间的可用素材、提示词、采用状态与分支，每卷最多 64 份素材，素材合计不超过 512 MiB。生成中或待下载的视频请先在「最近创作」取回，服务订单与密钥不会迁移。",
              "Parts include available assets, prompts, choices and branches in this space. Each holds up to 64 assets totalling at most 512 MiB. Download pending clips from Recent first. Orders and keys stay private.",
            )}
          </small>
          {pending.length > 0 && <details>
            <summary>{t("未包含的短片","Excluded clips")} · {pending.length}</summary>
            {pending.map(clip => <button type="button" disabled={busy || disabled} key={clip.id} onClick={() => inspect?.(clip.id)}>
              {clip.label} · {clip.reason === "completed" ? t("待取回","Pending download") : clip.reason}
            </button>)}
          </details>}
          {warnings.length > 0 && (
            <details>
              <summary>
                {t("查看待检查记录", "Review affected records")}
              </summary>
              <ul>
                {warnings.map((id) => (
                  <li key={id}>{names[id] && inspect
                    ? <button type="button" disabled={busy || disabled} onClick={() => inspect(id)}>{names[id]}</button>
                    : id}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="st-actions">
            {work && (
              <button
                type="button"
                className="button"
                disabled={busy || disabled}
                onClick={() => void run("backup", true)}
                title={work.name}
              >
                <Download size={14} />
                {t("分卷导出当前作品", "Split current work")}
              </button>
            )}
            <button
              type="button"
              className="button"
              disabled={busy || disabled || (!count && !!coverage)}
              onClick={() => void run("backup")}
            >
              <Download size={14} />
              {t("导出本空间创作", "Export space studio")}
            </button>
            {!readOnly && (
              <button
                type="button"
                className="button"
                disabled={busy || disabled}
                onClick={() => void run("recover")}
              >
                <Upload size={14} />
                {t("恢复分卷副本", "Restore copies")}
              </button>
            )}
            {!hasWarning && retry}
          </div>
          <small>
            {disabled
              ? t("请先保存作品更改。", "Save your changes first.")
              : t(
                  "恢复时选择包含 studio.json 和全部分卷的文件夹。校验通过后新增独立副本，不覆盖原作。",
                  "Select the folder containing studio.json and all parts. Recovery adds verified copies and keeps existing works.",
                )}
          </small>
        </div>
      </details>
      {operation && (
        <small role="status">
          {t("正在处理，请保持窗口打开…", "Working. Keep this window open…")}
        </small>
      )}
      {error && (
        <small role="alert" className="image-gen-error">
          {error}
        </small>
      )}
      {result && (
        <div role="status" className="st-report">
          <b>
            {result.folder
              ? t("已导出", "Exported")
              : t("已校验并恢复副本", "Verified and restored copies")}{" "}
            ·{" "}
            {t(
              result.parts +
                " 卷，" +
                result.works +
                " 个作品，" +
                result.assets +
                " 份素材",
              result.parts +
                " parts, " +
                result.works +
                " works, " +
                result.assets +
                " assets",
            )}
          </b>
          {result.folder && <small>{result.folder}</small>}
          <small title={result.digest}>
            SHA-256 · {result.digest.slice(0, 16)}…
          </small>
          {result.issues.length > 0 && (
            <details>
              <summary>
                {t(
                  "未包含 " + result.issues.length + " 条异常记录",
                  result.issues.length + " unreadable records excluded",
                )}
              </summary>
              <ul>
                {result.issues.map((id) => (
                  <li key={id}>{id}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

export interface TransferProject {
  id: string;
  title: string;
  archived?: boolean;
}
export function BackupStudio({
  projects,
  initial,
  busy,
  onBusy,
}: {
  projects: TransferProject[];
  initial?: string;
  busy: boolean;
  onBusy: (v: boolean) => void;
}) {
  const [selected, select] = useState(initial);
  const space = projects.find((s) => s.id === selected) ?? projects[0];
  const id = space?.id;
  const [state, setState] = useState<{ id: string; info?: StudioCoverage }>();
  const latest = useRef(0);
  async function update() {
    const version = ++latest.current;
    if (!id) return;
    const info = await inspectStudio(id).catch(() => undefined);
    if (latest.current === version) setState({ id, info });
  }
  useEffect(() => {
    void update();
    return () => {
      latest.current++;
    };
  }, [id]);
  if (!id) return null;
  const current = state?.id === id ? state : undefined;
  return (
    <div className="backup-studio">
      <label>
        <span>{t("另存创作 · 按空间", "Separate studio export")}</span>
        <select
          value={id}
          disabled={busy}
          onChange={(e) => select(e.target.value)}
        >
          {projects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
              {s.archived ? t("（已归档）", " (archived)") : ""}
            </option>
          ))}
        </select>
      </label>
      <StudioTransfer
        key={id}
        projectId={id}
        readOnly={space.archived}
        busy={busy}
        onBusy={onBusy}
        coverage={current?.info}
        issues={
          current && !current.info ? [t("创作清单", "studio inventory")] : []
        }
        onReload={update}
      />
    </div>
  );
}
