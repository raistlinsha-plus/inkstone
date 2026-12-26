import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLocale } from "../i18n";

export default function TaskOrigin({
  documentId,
  taskId,
}: {
  documentId: string;
  taskId: string;
}) {
  const { t } = useLocale();
  const [value, setValue] = useState<{
    quote: string;
    assistant: boolean;
    conversationTitle: string;
  } | null>(null);
  const [request,setRequest]=useState(0);
  const [state,setState]=useState<"loading"|"loaded"|"failed">("loading");
  useEffect(() => {
    setState("loading");
    let current = true;
    setValue(null);
    void invoke<typeof value>("task_origin", { documentId, taskId })
      .then((r) => {
        if (current){setValue(r);setState("loaded");}
      })
      .catch(() => {if(current)setState("failed")});
    return () => {
      current = false;
    };
  }, [documentId, taskId, request]);
  if(state==="loading")return <small role="status">{t("正在读取聊天原话…","Loading original message…")}</small>;
  if(state==="failed")return <div role="alert">{t("暂时无法读取原话，任务仍保留。","Could not load the message. Your task is safe.")}
    <button type="button" onClick={()=>setRequest(r=>r+1)}>{t("重试","Retry")}</button></div>;
  if (!value) return <small>{t("原会话不可用，任务仍保留。","Original conversation unavailable. The task is preserved.")}</small>;
  return (
    <details>
      <summary>{t("查看聊天原话", "View original message")}</summary>
      <small>
        {value.conversationTitle} ·{" "}
        {value.assistant
          ? t("AI 建议", "Assistant suggestion")
          : t("你说", "You wrote")}
      </small>
      <blockquote>{value.quote}</blockquote>
    </details>
  );
}
