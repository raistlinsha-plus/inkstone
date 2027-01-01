import {
  ArrowUpRight,
  CalendarClock,
  Check,
  FilePenLine,
  Layers,
} from "lucide-react";
import { translate as t } from "../../i18n";
import type { Run } from "./api";
import type { WorkController } from "./useWork";
import { skills } from "./skills";
import "./flow.css";

export function pendingReview(run: Run) {
  return (
    run.status === "review" ||
    run.status === "paused" ||
    run.items.some((x) => x.state === "uncertain") ||
    !!run.receipts?.some((r) => r.state === "pending" || r.state === "unknown")
  );
}
export function runTitle(run: Run) {
  const skill = run.skillId && skills().find((s) => s.id === run.skillId);
  if (!skill) return run.goal;
  const userText = [skill.goal, skill.goalEn].reduce(
    (text, prefix) =>
      prefix && text.startsWith(prefix)
        ? text.slice(prefix.length).trim()
        : text,
    run.goal,
  );
  return [skill.title, userText || run.evidence?.[0]?.label]
    .filter(Boolean)
    .join(" · ");
}

export function SkillStart({ work }: { work: WorkController }) {
  const entries = [
    {
      id: "knowledge",
      Icon: Layers,
      title: t("整理一组笔记", "Organize notes"),
      hint: t("查看 Wiki 与图谱", "Preview Wiki and graph"),
    },
    {
      id: "reschedule",
      Icon: CalendarClock,
      title: t("收到改期通知", "Plans changed"),
      hint: t("核对原任务与日程", "Check tasks and events"),
    },
    {
      id: "revise",
      Icon: FilePenLine,
      title: t("用新资料改稿", "Revise a draft"),
      hint: t("对照旧稿，逐段确认", "Review each paragraph"),
    },
  ];
  return (
    <div className="work-starters">
      {entries.map(({ id, Icon, title, hint }) => (
        <button
          key={id}
          disabled={work.starting}
          onClick={() => work.pickSkill(id)}
        >
          <Icon size={19} strokeWidth={1.7} />
          <span>
            <strong>{title}</strong>
            <small>{hint}</small>
          </span>
          <ArrowUpRight size={14} />
        </button>
      ))}
    </div>
  );
}

// Progress is derived from the native record, never from the assistant's wording.
export function SkillTrail({ run }: { run: Run }) {
  const skill = run.skillId && skills().find((s) => s.id === run.skillId);
  if (!skill) return null;
  const amend = skill.mode === "amend";
  const saved = run.items.filter((x) => x.state === "done").length;
  const open = run.items.filter((x) => x.state !== "skipped").length;
  const checked =
    run.status === "done" &&
    !run.error &&
    !["unverified", "partial"].includes(run.outcome ?? "");
  return (
    <div className="work-trail">
      <strong>{skill.title}</strong>
      {run.evidence?.length ? (
        <span>
          {run.evidence.length} {t("份依据", "sources")}
        </span>
      ) : null}
      {amend && checked ? (
        <span>{t("可核对原件", "Ready to compare")}</span>
      ) : open > 0 ? (
        <span>
          {!!saved && saved === open && <Check size={13} />}
          {t("已写入", "Applied")} {saved}/{open}
        </span>
      ) : null}
    </div>
  );
}
