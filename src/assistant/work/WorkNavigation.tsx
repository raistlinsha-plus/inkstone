import { Recipes } from "./Recipes";
import {
  BriefcaseBusiness,
  CheckCheck,
  ChevronRight,
  ClipboardList,
  FolderSearch,
  FileText,
  ListChecks,
  RefreshCw,
  Sparkles,
  SquarePen,
  TextCursorInput,
} from "lucide-react";
import { translate as t } from "../../i18n";
import { useTracked } from "./WorkChanges";
import { hasDraft, runLabel, type WorkController } from "./useWork";

export function ModeSwitch({
  work,
  onSwitch,
  disabled = false,
}: {
  work: boolean;
  onSwitch: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className="work-mode"
      role="group"
      aria-label={t("助手模式", "Assistant mode")}
    >
      <button
        aria-pressed={!work}
        disabled={disabled}
        onClick={() => onSwitch(false)}
      >
        <Sparkles size={15} />
        {t("问答", "Chat")}
      </button>
      <button
        aria-pressed={work}
        disabled={disabled}
        onClick={() => onSwitch(true)}
      >
        <BriefcaseBusiness size={15} />
        {t("工作", "Work")}
      </button>
    </div>
  );
}

export function WorkSidebar({ work }: { work: WorkController }) {
  const tracked = useTracked(work.runs);
  const templates = [
    {
      icon: FolderSearch,
      title: t("比较资料", "Compare sources"),
      goal: t(
        "比较所附资料中的异同，注明依据，整理成一份 Markdown 报告。",
        "Compare the attached sources and create a Markdown report with references.",
      ),
    },
    {
      icon: ClipboardList,
      title: t("整理会议纪要", "Process meeting notes"),
      goal: t(
        "根据会议纪要整理结论，创建已明确的任务和日程。时间或负责人不确定的事项请列出让我核对。",
        "Summarize the meeting and create confirmed tasks and calendar events. Flag missing dates or owners for me.",
      ),
    },
    {
      icon: FileText,
      title: t("撰写报告", "Write a report"),
      goal: t(
        "根据所选材料起草一份 Markdown 报告，按现状、依据、分歧和建议组织。每条核心判断列出可核对的出处，说明未覆盖的范围。",
        "Draft a Markdown report covering findings, evidence, disagreements and recommendations. Cite each key point and identify coverage gaps.",
      ),
    },
    {
      icon: ListChecks,
      title: t("帮我做", "Take action"),
      goal: t(
        "从材料中找出我需要跟进的事项，排除已取消、已完成和重复项。把时间或责任人不清楚的单列出来，其余拟为可确认的任务或日程。",
        "Identify my follow-ups. Exclude cancelled, completed and duplicate items. Flag unclear dates and owners separately. Draft tasks and events for review.",
      ),
    },
    {
      icon: TextCursorInput,
      title: t("在文本编辑中起草", "Draft in TextEdit"),
      goal: t(
        "根据所附资料写一则简短通知，填入「文本编辑」的空白文稿，不发送。",
        "Draft a brief notice from the attached sources and fill a blank TextEdit document. Do not send it.",
      ),
    },
    {
      icon: CheckCheck,
      title: t("只读核对", "Read-only review"),
      readOnly: true,
      goal: t(
        "核对资料的日期、版本和结论，标出冲突和缺失的依据。",
        "Check dates, versions and conclusions. Identify conflicts and missing evidence.",
      ),
    },
  ];
  return (
    <div className="work-sidebar">
      <button
        className="work-new"
        disabled={work.starting}
        onClick={() => (work.current ? work.select("") : work.compose({}))}
      >
        <SquarePen size={16} />
        {work.current && hasDraft(work.draft.current)
          ? t("继续草稿", "Resume draft")
          : t("新工作", "New work")}
      </button>
      <div className="work-history">
        <div className="work-group-title">
          {t("最近工作", "Recent work")}
          <button
            onClick={() => void work.refresh()}
            aria-label={t("刷新工作列表", "Refresh work history")}
            title={t("刷新工作列表", "Refresh work history")}
          >
            <RefreshCw size={14} />
          </button>
        </div>
        {work.runs.length === 0 && (
          <p>{t("开始后可在这里查看进度", "Progress will appear here")}</p>
        )}
        {work.runs.map((run) => (
          <button
            key={run.id}
            onClick={() => work.select(run.id)}
            disabled={work.starting}
            aria-current={run.id === work.current?.id ? "page" : undefined}
            title={run.goal}
          >
            <span>{run.goal}</span>
            <small className={tracked.has(run.id) ? "work-changed" : undefined}>
              {tracked.has(run.id)
                ? t("有更正", "Changed") + " · " + tracked.get(run.id)
                : run.external
                  ? t("外部", "External")
                  : runLabel(run.status)}
            </small>
          </button>
        ))}
      </div>
      <details className="work-templates" open>
        <summary>
          <ChevronRight size={13} />
          {t("工作模板", "Templates")}
        </summary>
        <Recipes work={work} />
        {templates.map(({ icon: Icon, title, goal, readOnly }) => (
          <button
            key={title}
            disabled={work.starting}
            onClick={() => work.compose({ goal, readOnly: !!readOnly })}
          >
            <Icon size={15} />
            <span>{title}</span>
          </button>
        ))}
      </details>
    </div>
  );
}
