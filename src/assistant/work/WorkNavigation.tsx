import { runTitle, pendingReview } from "./SkillFlow";
import { skills } from "./skills";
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
  const [onlyAttention, setOnlyAttention] = useState(false);
  const reviewIds = new Set(
    [...work.threads]
      .filter(([, runs]) =>
        runs.some((r) => pendingReview(r) || tracked.get(r.id)),
      )
      .map(([id]) => id),
  );
  const query = (search ?? "").toLocaleLowerCase().trim();
  const matches = [...work.threads.values()].filter(
    (turns) =>
      (!onlyAttention || reviewIds.has(threadId(turns[0]))) &&
      (!query ||
        turns.some(
          (run) =>
            runTitle(run).toLocaleLowerCase().includes(query) ||
            run.goal.toLocaleLowerCase().includes(query) ||
            run.answer.toLocaleLowerCase().includes(query),
        )),
  );

  const templates = skills().filter((s) => !s.local);
  const skillIcons: Record<string, typeof FileText> = {
    compare: FolderSearch,
    minutes: ClipboardList,
    report: FileText,
    actions: ListChecks,
    textedit: TextCursorInput,
    check: CheckCheck,
  };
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
        {(reviewIds.size > 0 || onlyAttention) && (
          <button
            className="work-review-filter"
            aria-pressed={onlyAttention}
            onClick={() => setOnlyAttention(!onlyAttention)}
          >
            <ClipboardList size={14} />
            <span>{t("待我处理", "Needs attention")}</span>
            <small>{reviewIds.size}</small>
            {onlyAttention && <X size={12} />}
          </button>
        )}
        {matches.length === 0 && (
          <p>
            {onlyAttention && !reviewIds.size
              ? t("已处理完毕", "All caught up")
              : query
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
          const title = runTitle(turns[0]);
          return (
            <button
              key={id}
              onClick={() => {
                work.select(id);
                const target =
                  onlyAttention &&
                  turns.find((r) => pendingReview(r) || tracked.get(r.id));
                if (target)
                  requestAnimationFrame(() =>
                    document
                      .getElementById("work-turn-" + target.id)
                      ?.scrollIntoView?.({ block: "start" }),
                  );
              }}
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
      <button
        className="work-knowledge-launch"
        disabled={work.starting}
        onClick={() => work.openKnowledge()}
      >
        <Layers size={16} />
        <span>{t("整理知识库", "Organize knowledge")}</span>
      </button>
      <details className="work-templates">
        <summary>
          <ChevronRight size={13} />
          <Layers size={15} />
          {t("工作模板", "Templates")}
        </summary>
        <Recipes work={work} />
        {templates.map(({ id, title }) => {
          const Icon = skillIcons[id] ?? FileText;
          return (
            <button
              key={title}
              disabled={work.starting}
              onClick={() => work.pickSkill(id)}
            >
              <Icon size={15} />
              <span>{title}</span>
            </button>
          );
        })}
      </details>
    </div>
  );
}
