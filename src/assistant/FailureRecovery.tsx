import { useState } from "react";
import { useLocale } from "../i18n";
import type { Candidate } from "./types";

export default function FailureRecovery({
  candidate,
  onSettings,
  onError,
}: {
  candidate: Candidate;
  onSettings?: (reference?: string) => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  const diagnostic = candidate.transport;
  const failed = candidate.status === "failed";
  const modelNeedsAttention = failed && (
    [401, 403, 404].some(status => diagnostic?.httpStatus === status)
    || /凭据|API 密钥|模型服务尚未启用|无法连接模型服务/.test(candidate.error ?? "")
  );
  const settingsAction = modelNeedsAttention && onSettings && (
    <button type="button" onClick={() => onSettings(candidate.modelReference)}>
      {t("检查本轮模型服务", "Check this turn’s model service")}
    </button>
  );
  if (!diagnostic) return settingsAction || null;
  const { phase, elapsedMs, httpStatus, retryAt } = diagnostic;
  const phaseLabel = {
    queued: t("排队", "Queued"),
    connecting: t("连接服务", "Connecting"),
    waiting: t("等待模型首字", "Waiting for first text"),
    receiving: t("接收回复", "Receiving reply"),
  }[phase];
  const hasPartial = candidate.response?.finishReason === "interrupted";
  const showRecovery =
    candidate.status === "failed" || candidate.status === "stopped";
  if (!showRecovery) return null;
  const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
  const requestId = [candidate.requestId, candidate.id].find((id) =>
    uuid.test(id),
  );
  const fields = [
    [t("阶段", "Stage"), phaseLabel],
    [t("用时", "Elapsed"), `${(elapsedMs / 1000).toFixed(1)} s`],
    ["HTTP", httpStatus ?? t("未收到响应头", "No response headers")],
    ...(requestId ? [[t("本地请求编号", "Local request ID"), requestId]] : []),
  ];
  const retryTime = retryAt == null ? undefined : new Date(retryAt * 1000);
  return (
    <div className="assistant-recovery">
      {hasPartial && (
        <p role="status">
          {t(
            "回复中断，已保留收到的文字。可按原问题和资料重新生成。",
            "Reply interrupted. The received text is saved. Regenerate using the original question and sources.",
          )}
        </p>
      )}
      {candidate.status === "failed" &&
        phase === "waiting" &&
        (httpStatus == null || (httpStatus >= 200 && httpStatus < 300)) && (
          <p>
            {t(
              "服务可能已收到上一次请求。点「重新生成」会再次发送。",
              "The provider may have received the previous request. Regenerate sends it again.",
            )}
          </p>
        )}
      {retryTime && Number.isFinite(retryTime.getTime()) && (
        <p>
          {t("服务建议重试时间", "Provider retry time")} ·{" "}
          {retryTime.toLocaleString()}
        </p>
      )}
      {settingsAction}
      <details className="assistant-evidence">
        <summary>{t("请求诊断", "Request diagnostics")}</summary>
        {fields.map(([key, value]) => (
          <small key={key}>
            {key} · {value}
          </small>
        ))}
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(
                fields.map(([key, value]) => `${key} · ${value}`).join("\n"),
              );
              setCopied(true);
            } catch (error) {
              onError(error);
            }
          }}
        >
          {copied
            ? t("已复制诊断", "Diagnostics copied")
            : t("复制诊断", "Copy diagnostics")}
        </button>
      </details>
    </div>
  );
}
