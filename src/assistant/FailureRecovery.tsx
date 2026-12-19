import { useState } from "react";
import { msg, useLocale } from "../i18n";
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
  const reason = candidate.response?.finishReason;
  const warning = candidate.error || candidate.response?.warning || "";
  // A valid prefix is retained even when a provider reports truncation. Some
  // answer paths already supply the corresponding warning.
  if (candidate.status === "complete") {
    const notice =
      reason === "length"
        ? "回答达到输出长度限制，内容已截断。请缩小问题范围后重试。"
        : reason === "content_filter"
          ? "服务结束原因：content_filter，请核对回答是否完整。"
          : null;
    return notice && !warning.includes(notice) ? (
      <p className="chat-reply-notice" role="status">
        {msg(notice)}
      </p>
    ) : null;
  }
  const modelNeedsAttention =
    failed &&
    ([401, 403, 404].some((status) => diagnostic?.httpStatus === status) ||
      /凭据|API 密钥|模型服务尚未启用|无法连接模型服务|检查模型的思考设置|检查模型是否支持对话/.test(
        warning,
      ));
  const settingsAction = modelNeedsAttention && onSettings && (
    <button type="button" onClick={() => onSettings(candidate.modelReference)}>
      {t("检查本轮模型服务", "Check this turn’s model service")}
    </button>
  );
  const status=diagnostic?.httpStatus;
  const recovery=failed&&(
    status===429 ? t("请求过于频繁。请稍后重试，或选择其他可用模型。","Too many requests. Wait or try a different model.") :
    status===401||status===403 ? t("服务拒绝访问。请核对凭据和模型权限。","Check credentials and access to this model.") :
    status===413||/context.length|context.window|上下文过长|token.limit/i.test(warning) ? t("上下文过长。请减少附件或选取更短的原文。","Shorten the selection or remove attachments.") :
    status===415||/unsupported.image|image.input|不支持图片/i.test(warning) ? t("请切换到支持图片输入的多模态模型或仅发送文字。","Select a multimodal model with image input, or send text only.") :
    status==null&&diagnostic?.phase==="connecting" ? t("连接未建立。请核对网络和服务地址。","Could not connect. Check your network and provider address.") : "");
  const partial = reason === "interrupted" && (
    <p role="status">
      {t(
        "回复中断，已保留收到的文字。可按原问题和资料重新生成。",
        "Reply interrupted. The received text is saved. Regenerate using the original question and sources.",
      )}
    </p>
  );
  if (!diagnostic)
    return (
      <>
        {partial}
        {recovery&&<p role="status">{recovery}</p>}
        {settingsAction}
      </>
    );
  const { phase, elapsedMs, httpStatus, retryAt } = diagnostic;
  const phaseLabel = {
    queued: t("排队", "Queued"),
    connecting: t("连接服务", "Connecting"),
    waiting: t("等待模型首字", "Waiting for first text"),
    receiving: t("接收回复", "Receiving reply"),
  }[phase];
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
      {recovery&&<p role="status">{recovery}</p>}
      {partial}
      {candidate.status === "failed" &&
        phase === "waiting" &&
        (httpStatus == null || (httpStatus >= 200 && httpStatus < 300)) && (
          <p>
            {httpStatus == null
              ? t("服务可能已收到上一次请求。点「重新生成」会再次发送。",
                  "The provider may have received the previous request. Regenerate sends it again.")
              : t("服务已响应。点「重新生成」会再次发送问题。",
                  "The provider responded. Regenerate sends your question again.")}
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
