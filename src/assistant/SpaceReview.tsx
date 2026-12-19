import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { translate as t } from "../i18n";
import type { RetrievalTrace } from "./types";
import "./space-review.css";

export default function SpaceReview({
  trace, disabled, onNext, onSummarize, onCheck,
}: {
  trace: RetrievalTrace;
  disabled: boolean;
  onNext?: () => void;
  onSummarize?: () => void;
  onCheck?: (id: string) => void;
}) {
  const [limit, setLimit] = useState(8);
  const page = trace.inventory;
  if (!page) return null;
  const local = page.matches != null;
  const preview = !page.batch;
  const more = local ? page.shown < page.matches! : page.remaining > 0;
  const issues = page.skipped + page.failed;
  const label = local
    ? t("本机精确查找", "Local exact search")
    : preview ? t("盘点预览", "Review preview") : t("空间盘点", "Space review");
  const button = local ? t("更多原句", "More matches")
    : preview ? t("准备第一批", "Prepare first batch") : t("准备下一批", "Prepare next batch");
  return (
    <section className="space-review" aria-label={label}>
      <div className="sr-progress">
        <strong>{label}</strong>
        <span>{t("已读", "Read")} {page.read}/{page.total}</span>
        {!local && page.remaining > 0 && <span>{t("待续读", "Remaining")} {page.remaining}</span>}
        {local && page.matchingDocuments != null && <span>{t("命中文档", "Matching documents")} {page.matchingDocuments}</span>}
        {local && <span>{t("已列出", "Shown")} {page.shown}/{page.matches}</span>}
        {!preview && !local && <span>{page.characters.toLocaleString()} {t("字", "characters")}</span>}
        {local && onSummarize && <button type="button" disabled={disabled} onClick={onSummarize}
          title={t("把本页原句填入问题，确认后才会发送给模型", "Prepare an editable model request from this page of matches")}>
          {t("AI 总结本页原句", "Summarize this page")}
        </button>}
        {more && onNext && <button type="button" disabled={disabled} onClick={onNext}
          title={t("恢复本轮范围并填入问题，发送前可以取消", "Restore sources and draft a question for review")}>
          {button}<ChevronRight size={14} aria-hidden />
        </button>}
      </div>
      {issues > 0 && <details>
        <summary>{t("未计入", "Not included")} {issues} · {t("跳过", "Skipped")} {page.skipped} · {t("核对失败", "Failed")} {page.failed}</summary>
        {trace.unread.slice(0, limit).map((item, i) => {
          const id = page.issueIds?.[i];
          return <div key={i} className="review-issue">{item}
            {id && onCheck && <button type="button" disabled={disabled} onClick={() => onCheck(id)}>
              {t("单独核对", "Check separately")}
            </button>}
          </div>;
        })}
        {trace.unread.length > limit && <button type="button" onClick={() => setLimit(limit + 8)}>
          {t("显示更多", "Show more")} · {trace.unread.length - limit}
        </button>}
        {issues > trace.unread.length && <div>{t("其余文档请前往空间管理核对。", "Check the other files in space settings.")}</div>}
      </details>}
    </section>
  );
}
