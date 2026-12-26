import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import type { Settings } from "../types";

type Language = { key: string; value: string; scope: string; enabled: boolean };
type WebConfig = { enabled: boolean; hasKey: boolean };

export function answerLanguage(preferences: Language[], skip: boolean) {
  if (skip) return t("本轮停用 · 随提问", "Off for this turn · Match question");
  const active = preferences.filter(p => p.enabled && p.key === "language");
  const choice = active.find(p => p.scope === "space") ?? active.find(p => p.scope === "global");
  const labels: Record<string,string> = {
    en: t("英语","English"), ja: t("日语","Japanese"), "zh-CN": t("简体中文","Simplified Chinese")
  };
  return (choice ? choice.scope === "space" ? t("空间","Space") : t("全局","Global") : t("默认","Default"))
    + " · " + (labels[choice?.value ?? ""] ?? t("随提问","Match question"));
}

export default function ServiceDisclosure({settings, target, local, webOff, general, workspaceRoot, skip, onSettings}: {
  settings: Settings; target: {address:string; model:string; name?:string};
  local: boolean; webOff: boolean; general: boolean; workspaceRoot?: string;
  skip: boolean; onSettings: () => void;
}) {
  const [web, setWeb] = useState<WebConfig>();
  const [preferences, setPreferences] = useState<Language[]>();
  useEffect(() => {
    let active = true;
    setPreferences(undefined);
    void invoke<WebConfig>("web_search_settings").then(next => {
      if (active) setWeb(next);
    }, () => {});
    void invoke<{preferences:Language[]}>("assistant_memory_settings", {
      workspaceRoot, ...(general ? { general: true } : {})
    }).then(data => {
      if (active && Array.isArray(data?.preferences)) setPreferences(data.preferences);
    }, () => {});
    return () => { active = false; };
  }, [workspaceRoot, general]);
  const unknown = t("状态待核对","Status unknown");
  const off = t("关闭","Off");
  const targetLabel = [target.name,target.model,target.address].filter(Boolean).join(" · ");
  return <section className="chat-services">
    <p>{t("回答语言","Answer language")} · {skip || preferences ? answerLanguage(preferences ?? [], skip) : unknown}</p>
    <small>{t("问题明确指定语言时优先，引文保留原文。","Explicit language requests take priority. Quotes stay in their original language.")}</small>
    <details>
      <summary>{t("可能使用的服务","Possible services")}</summary>
      {local ? <p>{t("本机查找，不调用模型。","On-device lookup without a model.")}</p> :
        <ul>
          <li>{t("问题及选中上下文","Question and context")} · {settings.chat.enabled ? targetLabel : off}</li>
          <li>{t("核对候选原文","Review candidate passages")} · {settings.chat.enabled && settings.candidateReading ? targetLabel : off}</li>
          <li>{t("检索向量 · 问题文本","Embedding · Query")} · {settings.embedding.enabled ? settings.embedding.model + " · " + settings.embedding.baseUrl : off}</li>
          <li>{t("重排 · 问题和候选段","Rerank · Query and passages")} · {settings.rerank?.enabled ? settings.rerank.model + " · " + settings.rerank.endpoint : off}</li>
        </ul>}
      {!local && <small>{t("仅在使用时发送对应资料。服务价格未知，可能计费。","Only used services receive the listed data. Prices unknown, charges may apply.")}</small>}
    </details>
    {!local && !webOff && <p>{t("公开链接 · 发送后直接读取，摘录会发给问答模型。", "Public links · Pages are read on send. Excerpts go to the chat model.")}</p>}
    <p>Brave · {t("搜索词","Search terms")} · {local || webOff ? t("本轮关闭","Off this turn") : !web ? unknown :
      !web.enabled ? t("未授权","Not authorized") : !web.hasKey ? t("缺少密钥","Missing key") : t("按需使用，配额以请求结果为准","As needed. Quota checked on request.")}</p>
    {!local && webOff && settings.chat.enabled && <small>{t("网页搜索已关，问题仍会发送给所选问答模型。", "Web search is off. The selected chat model still receives your question.")}</small>}
    <button type="button" onClick={onSettings}>{t("联网设置与测试","Web settings and test")}</button>
  </section>;
}
