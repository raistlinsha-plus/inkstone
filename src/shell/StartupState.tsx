import { useState } from "react";
import { msg, translate as t } from "../i18n";
import { LoaderCircle, RefreshCw } from "lucide-react";

/** Loading and failure are distinct from a successfully opened, empty library. */
export default function StartupState({
  error,
  onRetry,
  target,
  onLibrary,
}: {
  target?: string;
  onLibrary?: () => void;
  error: string;
  onRetry: () => void;
}) {
  const [status,setStatus] = useState("");
  const hint = /permission|denied|access|权限|拒绝|授权|os error (1|13)\b/i.test(error)
    ? t("请检查当前账户是否有权读取此目录，授权后重新打开。","Check that this account can read the folder. Grant access and reopen.")
    : /not found|no such|不存在|已移除|找不到|os error 2\b/i.test(error)
      ? t("目录可能被移动或磁盘未连接。请恢复原路径或重新连接磁盘。","The folder might have moved. Restore the path or reconnect its drive.")
      : t("本次读取未完成。请检查磁盘连接，稍后重试。","Reading did not finish. Check the disk connection and retry.");
  return (
    <section className="startup-state" aria-label={msg("打开资料")}>
      {error ? (
        <>
          <h1>{msg("资料暂时无法打开")}</h1>
          <p className="startup-target">{target}</p>
          <p role="alert">{hint}</p>
          <button className="button primary" onClick={onRetry}>
            <RefreshCw size={16} aria-hidden="true" />
            {msg("重新打开资料")}
          </button>
          {onLibrary && <button className="button" onClick={onLibrary}>{t("返回本机资料库","Open local library")}</button>}
          <button type="button" className="button" onClick={async () => {
            try {
              await navigator.clipboard.writeText([target,error].filter(Boolean).join("\n"));
              setStatus(t("已复制路径和错误信息，分享前请检查隐私。","Path and error copied. Review before sharing."));
            } catch {setStatus(t("请展开详情手动复制。","Open details to copy manually."));}
          }}>{t("复制诊断","Copy diagnostics")}</button>
          {status && <p role="status">{status}</p>}
          <details>
            <summary>{msg("错误详情")}</summary>
            <pre>{error}</pre>
          </details>
        </>
      ) : (
        <>
          <LoaderCircle size={24} className="spin" aria-hidden="true" />
          <h1 role="status">{msg("正在打开文档空间…")}</h1>
          <p>{msg("正在恢复空间、文档和编辑位置。")}</p>
        </>
      )}
    </section>
  );
}
