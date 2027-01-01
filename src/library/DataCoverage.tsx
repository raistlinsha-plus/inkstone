import { translate as t } from "../i18n";
import { readLayoutSetting, writeLayoutSetting } from "../platform/layout";

export interface Estimate {
  location: string;
  files: number;
  totalBytes: number;
  maxTotal: number;
  maxFiles: number;
  maxFile: number;
  projects: number;
  documents: number;
  drafts: number;
  issues: string[];
}
interface Coverage {
  projects: number;
  documents: number;
  trashed: number;
  assets: number;
  versions: number;
  drafts: number;
  personalTasks: number;
  assistant: boolean;
  wiki: boolean;
  companion: boolean;
  chunkRules: boolean;
  workRuns?: number | null;
  workTemplates?: number | null;
  desks: number;
  deskRefs: number;
  deskMissing: number;
  readingLinks: number;
  readingChanged: number;
  readingMissing: number;
  unreadable: number;
}
export interface Checked {
  createdAt: number;
  checkedAt?: number;
  manifestHash: string;
  coverage?: Coverage | null;
}

// Device-local receipt only. Never copy titles, archive paths or extracted
// text into the layout store. A receipt cannot authorize a restore.
const receiptKey = (library: string) => "inkstone:backup-receipt:v1:" + library;
export function latestCheck(library?: string): Checked | undefined {
  if (!library) return;
  try {
    const value = JSON.parse(readLayoutSetting(receiptKey(library)) || "null");
    if (
      value &&
      Number.isSafeInteger(value.checkedAt) &&
      Number.isSafeInteger(value.createdAt) &&
      typeof value.manifestHash === "string" &&
      /^[\da-f]{64}$/.test(value.manifestHash)
    ) {
      return {
        createdAt: value.createdAt,
        checkedAt: value.checkedAt,
        manifestHash: value.manifestHash,
      };
    }
  } catch {
    /* Invalid local display preferences never imply a verified backup. */
  }
}
export function recordCheck(
  library: string | undefined,
  report: Checked,
): Checked {
  const stamp = {
    createdAt: report.createdAt,
    checkedAt: report.checkedAt,
    manifestHash: report.manifestHash,
  };
  if (library && report.checkedAt)
    writeLayoutSetting(receiptKey(library), JSON.stringify(stamp));
  return stamp;
}
const when = (seconds: number) => new Date(seconds * 1000).toLocaleString();
export function CheckTimes({ value }: { value: Checked }) {
  return (
    <div className="backup-times">
      {value.createdAt > 0 && (
        <span>
          {t("备份生成", "Created")} · {when(value.createdAt)}
        </span>
      )}
      {!!value.checkedAt && (
        <span>
          {t("校验通过", "Verified")} · {when(value.checkedAt)}
        </span>
      )}
    </div>
  );
}
const mib = (x: number) =>
  (x / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: 2 }) +
  " MiB";
export function Capacity({ estimate: v }: { estimate: Estimate }) {
  const near = v.totalBytes >= 0.9 * v.maxTotal || v.files >= 0.9 * v.maxFiles;
  return (
    <div className="data-capacity" role="status">
      <small>
        {t("资料库位置", "Library location")} · {v.location}
      </small>
      <strong>
        {t("预计未压缩大小", "Estimated uncompressed size")} ·{" "}
        {mib(v.totalBytes)} / {mib(v.maxTotal)}
      </strong>
      <progress
        aria-label={t("容量预估", "Capacity estimate")}
        max={v.maxTotal}
        value={Math.min(v.totalBytes, v.maxTotal)}
      />
      <small>
        {v.files.toLocaleString()} / {v.maxFiles.toLocaleString()}{" "}
        {t("个文件", "files")} · {t("单项上限", "Per file")} {mib(v.maxFile)} ·{" "}
        {t("恢复草稿", "Recovery drafts")} {v.drafts}
      </small>
      <small>
        {t(
          "按文件和数据库页估算，不含切片规则。实际容量以生成时的校验为准。",
          "Based on files and database pages, excluding splitting rules. The final archive is checked again.",
        )}
      </small>
      {!v.issues.length && near && (
        <p className="panel-warning">
          {t(
            "接近便携包上限，请预留空间。",
            "Near the archive limit. Allow extra space.",
          )}
        </p>
      )}
      {v.issues.length > 0 && (
        <div className="panel-warning">
          <strong>
            {t("需核对的项目（最多 20 项）", "Check these items (first 20)")}
          </strong>
          <ul>
            {v.issues.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
export function DataCoverage({ value }: { value: Checked }) {
  const c = value.coverage;
  if (!c) return <CheckTimes value={value} />;
  const stores: [string, boolean][] = [
    [t("会话与办公记录库", "Chat and office database"), c.assistant],
    [t("同伴记录库", "Companion database"), c.companion],
    [t("专题库", "Wiki database"), c.wiki],
    [t("切片规则", "Splitting rules"), c.chunkRules],
    [t("工作历史", "Work history"), c.workRuns != null],
    [t("个人工作模板", "Work templates"), c.workTemplates != null],
  ];
  const metrics: [string, number][] = [
    [t("空间", "Spaces"), c.projects],
    [t("在用文档", "Active notes"), c.documents],
    [t("废纸篓", "Trash"), c.trashed],
    [t("附件文件", "Asset files"), c.assets],
    [t("历史版本", "Versions"), c.versions],
    [t("恢复草稿", "Recovery drafts"), c.drafts],
    [t("个人任务", "Personal tasks"), c.personalTasks],
    [t("案头", "Desk groups"), c.desks],
  ];
  if (c.workRuns != null)
    metrics.push([t("工作记录", "Work turns"), c.workRuns]);
  if (c.workTemplates != null)
    metrics.push([t("个人模板", "Templates"), c.workTemplates]);
  return (
    <div className="data-coverage">
      <CheckTimes value={value} />
      <strong>{t("本次校验清单", "Verified contents")}</strong>
      <dl>
        {metrics.map(([key, num]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{num}</dd>
          </div>
        ))}
      </dl>
      <div>
        {t("案头引用", "Desk references")} · {c.deskRefs - c.deskMissing} /{" "}
        {c.deskRefs} {t("可定位", "available")}
      </div>
      <div>
        {t("读书摘录", "Reading excerpts")} ·{" "}
        {c.readingLinks - c.readingMissing - c.readingChanged} /{" "}
        {c.readingLinks} {t("原文版本一致", "matching source revision")}
      </div>
      {!!(
        c.deskMissing ||
        c.readingMissing ||
        c.readingChanged ||
        c.unreadable
      ) && (
        <div className="panel-warning">
          {t("需人工核对", "Review required")} ·{" "}
          {t("案头失效", "Unavailable desk links")} {c.deskMissing} ·{" "}
          {t("来源缺失", "Missing sources")} {c.readingMissing} ·{" "}
          {t("来源已变化", "Changed sources")} {c.readingChanged} ·{" "}
          {t("未能按文本读取", "Not verified as text")} {c.unreadable}
          <p>
            {t(
              "摘录正文保留。请在隔离副本中核对，系统不会按同名资料重新关联。",
              "Extracted text remains available. Review isolated copies. Names are never used to repair links.",
            )}
          </p>
        </div>
      )}
      {([true, false] as const).map((flag) => {
        const list = stores
          .filter(([, ok]) => ok === flag)
          .map(([label]) => label);
        return (
          !!list.length && (
            <div key={String(flag)}>
              {flag ? t("有此项", "Included") : t("包中没有", "Absent")} ·{" "}
              {list.join(" · ")}
            </div>
          )
        );
      })}
      <small>
        {t(
          "数据库在包内仅表示文件已校验，具体记录请在独立副本核对。",
          "Database presence confirms file checks. Inspect individual records in a separate copy.",
        )}
      </small>
    </div>
  );
}
