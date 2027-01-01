import { useState } from "react";
import { processing, threadId, outcomeLabel } from "./workThreads";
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
  Search,
  CircleAlert,
  Clock3,
  MessageSquare,
  ShieldAlert,
  HardDrive,
  X,
  Layers,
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
  const [search, setSearch] = useState<string>();
  const query = (search ?? "").toLocaleLowerCase().trim();
  const matches = [...work.threads.values()].filter(
    (turns) =>
      !query ||
      turns.some(
        (run) =>
          run.goal.toLocaleLowerCase().includes(query) ||
          run.answer.toLocaleLowerCase().includes(query),
      ),
  );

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
      <div className="work-new-row">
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
        <button
          aria-label={t("搜索工作", "Search work")}
          title={t("搜索工作", "Search work")}
          aria-expanded={search !== undefined}
          onClick={() => setSearch(search === undefined ? "" : undefined)}
        >
          <Search size={15} />
        </button>
      </div>
      {search !== undefined && (
        <div className="work-search work-history-search">
          <input
            type="search"
            autoFocus
            aria-label={t("搜索目标或回答", "Search goals and answers")}
            placeholder={t("搜索目标或回答", "Search goals and answers")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !e.nativeEvent.isComposing)
                setSearch(undefined);
            }}
          />
          <button
            aria-label={t("关闭搜索", "Close search")}
            onClick={() => setSearch(undefined)}
          >
            <X size={15} />
          </button>
        </div>
      )}
      <div className="work-history">
        <div className="work-group-title">
          {query
            ? t("搜索结果", "Search results")
            : t("最近工作", "Recent work")}
          <button
            onClick={() => void work.refresh()}
            aria-label={t("刷新工作列表", "Refresh work history")}
            title={t("刷新工作列表", "Refresh work history")}
          >
            <RefreshCw size={14} />
          </button>
        </div>
        {matches.length === 0 && (
          <p>
            {query
              ? t("没有匹配的工作", "No matching work")
              : t("开始后可在这里查看进度", "Progress will appear here")}
          </p>
        )}
        {matches.map((turns) => {
          const last = turns.at(-1)!;
          const id = threadId(last);
          const authorized = work.access.active.includes(id);
          const active = turns.find(processing);
          const blocked =
            last.status === "failed" ||
            last.outcome === "unverified" ||
            last.outcome === "partial";
          const attention = turns.reduce(
            (n, r) => n + (tracked.get(r.id) ?? 0),
            0,
          );
          const label = authorized
            ? t("完全授权", "Full access")
            : active
              ? runLabel(active.status)
              : attention
                ? t("有更正", "Changed") + " · " + attention
                : last.external
                  ? t("外部", "External")
                  : blocked
                    ? (outcomeLabel(last) ?? runLabel(last.status))
                    : last.status !== "done"
                      ? runLabel(last.status)
                      : "";
          const Icon = authorized
            ? ShieldAlert
            : active
              ? Clock3
              : blocked
                ? CircleAlert
                : last.storage
                  ? HardDrive
                  : MessageSquare;
          const title = turns[0].goal;
          return (
            <button
              key={id}
              onClick={() => work.select(id)}
              disabled={work.starting}
              aria-current={
                work.current && threadId(work.current) === id
                  ? "page"
                  : undefined
              }
              title={title}
              className={
                authorized || blocked
                  ? "work-attention"
                  : active
                    ? "work-running"
                    : undefined
              }
            >
              <Icon size={14} />
              <span>{title}</span>
              {label && (
                <small className={attention ? "work-changed" : undefined}>
                  {label}
                </small>
              )}
            </button>
          );
        })}
      </div>
      <details className="work-templates">
        <summary>
          <ChevronRight size={13} />
          <Layers size={15} />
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
