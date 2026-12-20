import { useEffect, useState } from "react";
import { FileText, MessageCircle, BookOpen, LoaderCircle } from "lucide-react";
import { invoke } from "../platform/ipc";
import { translate as t } from "../i18n";
import type { ReadingMode } from "../knowledge/SpaceRules";

export type ScopeInput = {
  question: string;
  scope: string;
  conversationId?: string;
  parentTurnId?: string;
};
type Decision = "chat" | "document";
export function useTurnPreview(input?: ScopeInput) {
  const key = input ? JSON.stringify(input) : "";
  const [result, setResult] = useState<{
    key: string;
    value?: Decision;
    failed?: boolean;
  }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      void invoke("preview_question_scope", JSON.parse(key)).then(
        (value) => {
          if (live) setResult({ key, value });
        },
        () => {
          if (live) setResult({ key, failed: true });
        },
      );
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);
  return key && result?.key === key ? result : undefined;
}
export function TurnScope({
  reading,
  previous,
  title,
  pending,
  failed,
  chat,
  disabled,
  onReading,
}: {
  reading: ReadingMode;
  previous?: ReadingMode;
  title: string;
  pending: boolean;
  failed?: boolean;
  chat: boolean;
  disabled: boolean;
  onReading: (mode: ReadingMode) => void;
}) {
  const Icon = pending
    ? LoaderCircle
    : chat
      ? MessageCircle
      : reading === "auto"
        ? FileText
        : BookOpen;
  const description = pending
    ? t("正在确认范围…", "Checking sources…")
    : failed
      ? t("请指定本轮范围", "Choose this turn’s sources")
      : chat
        ? t("普通聊天 · 不附笔记", "Chat · No note attached")
        : title;
  const labels = {
    auto: t("自动", "Auto"),
    general: t("不带资料", "No notes"),
    grounded: t("只看本文", "This note only"),
    mixed: t("本文与常识", "Note + knowledge"),
  };
  return (
    <>
    {previous && (
      <div className="turn-scope turn-source-summary">
        <span role="status">{t("下一问恢复", "Next turn resets to ") + labels[reading]}</span>
        <button type="button" disabled={disabled} onClick={() => onReading(previous)}>
          {t("沿用", "Use again · ") + labels[previous]}
        </button>
      </div>
    )}
    <div className="turn-scope">
      <span role="status" title={description}>
        <Icon size={14} />
        {description}
      </span>
      <select
        disabled={disabled}
        aria-label={t("本轮资料范围", "Sources for this turn")}
        value={reading}
        onChange={(event) => onReading(event.target.value as ReadingMode)}
      >
        {Object.entries(labels).map(([mode,label]) =>
          <option key={mode} value={mode}>{label}</option>)}
      </select>
    </div>
    </>
  );
}
