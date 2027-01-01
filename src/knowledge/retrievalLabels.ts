import { translate as t, msg, type Message } from "../i18n";

const labels = new Map<string, Message>([
  ["direct", "直接回答"],
  ["local", "本地资料"],
  ["web", "公开网页"],
  ["mixed", "本地资料和公开网页"],
  ["web-unavailable", "公开资料未核验"],
  ["no-evidence", "所选资料缺少足够证据"],
  ["bm25", "本地关键词（BM25）"],
  ["hybrid", "本地关键词和向量"],
  ["selected", "指定资料"],
]);

export const retrievalLabel = (code: string, readingDocument = false) => {
  if (code === "deep") return t("深度查证 · 多轮重排", "Deep search · rerank");
  if (code === "bridges") return t("本地多跳", "Local multi-hop");
  if (code === "local-missing") return t("本机查找 · 缺少依据", "Local lookup · Missing evidence");
  if (code === "local-choice") return t("本机查找 · 待区分人员", "Local lookup · Choose a person");
  if (code === "local-decision") return t("本机查找 · 决定与异议", "Local lookup · Decisions and objections");
  if (code === "local-link") return t("本机查找 · 跨篇关系", "Local lookup · Linked notes");
  if (code === "local-compare") return t("本机查找 · 项目比较", "Local lookup · Project comparison");
  if (code === "graph") return t("知识图谱 · 本机核对","Knowledge graph · On device");
  if (code === "mixed" && readingDocument) return t("原文与常识", "Document and general knowledge");
  if (code === "history-clarification") return t("等待选择原回答", "Awaiting an earlier answer");
  if (code === "app-info") return t("本机应用信息", "Application information");
  if (code === "direct-selection") return t("读取选区", "Read selection");
  if (code === "direct-document") return t("读取原文", "Read document");
  const key = labels.get(code);
  return key ? msg(key) : code;
};

const rerankMessages: Record<string, Message> = {
  applied: "已重排",
  fallback: "重排未完成，使用初步排序",
  disabled: "未启用重排",
  "not-requested": "未请求重排",
  "no-candidates": "无候选，未调用重排",
  "strict-unavailable": "严格模式下重排不可用",
};
export const rerankLabel = (status: string) =>
  rerankMessages[status] ? msg(rerankMessages[status]) : status;
