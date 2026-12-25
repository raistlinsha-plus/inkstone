import { invoke } from "@tauri-apps/api/core";
import {
  Bell,
  ArrowUpRight,
  FilePenLine,
  ArrowRight,
  CheckCheck,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState } from "react";
import CopyTextButton from "../CopyTextButton";
import { useLocale, systemMessage } from "../i18n";
import type { LibraryDocument } from "../library";
import "./desk.css";

type Item = {
  id: string;
  hash: string;
  new: boolean;
  match: boolean;
  impact?: {
    graph: boolean;
    properties: number;
    topics: string[];
    tasks: string[];
    notes: string[];
    decisions?: string[];
  };
};
type Report = {
  enabled: boolean;
  token: string;
  rows?: Item[];
  watch?: string;
  checked?: number;
  skipped?: number;
};
type Props = {
  project: string;
  documents: LibraryDocument[];
  open?: (path: string, line: number) => void;
  review?: () => void;
  onStart?: (ids: string[]) => void;
  compact?: boolean;
  expand?: () => void;
  busy?: boolean;
};
export default function Digest({
  project,
  documents,
  open,
  review,
  onStart,
  compact,
  expand,
  busy,
}: Props) {
  const { t, region } = useLocale();
  const [report, setReport] = useState<Report>();
  const [watch, setWatch] = useState("");
  const [filter, setFilter] = useState(false);
  const [limit, setLimit] = useState(12);
  const [draft, edit] = useState<string>();
  const [working, wait] = useState(false);
  const [error, fail] = useState("");
  const [closing, close] = useState(false);
  const [version, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    wait(true);
    fail("");
    setReport(undefined);
    invoke<Report>("space_digest", { request: { project, action: "read" } })
      .then((r) => {
        if (active) {
          setReport(r);
          setWatch(r.watch ?? "");
        }
      })
      .catch((e) => {
        if (active) fail(systemMessage(String(e)));
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, [project, version]);
  async function apply(action: string, rows: Item[] = []) {
    if (working || busy || !report) return;
    wait(true);
    fail("");
    try {
      const next = await invoke<Report>("space_digest", {
        request: {
          project,
          action,
          token: report.token,
          watch,
          seen: Object.fromEntries(rows.map((r) => [r.id, r.hash])),
        },
      });
      setReport(next);
      setWatch(next.watch ?? "");
      close(false);
      setFilter(false);
      setLimit(12);
    } catch (e) {
      fail(systemMessage(String(e)));
      close(false);
    } finally {
      wait(false);
    }
  }
  const dict = new Map(
    documents
      .filter((d) => d.projectId === project && d.status === "ready")
      .map((d) => [d.id, d]),
  );
  const all = (report?.rows ?? [])
    .filter((r) => dict.has(r.id))
    .sort(
      (a, b) =>
        Number(b.match) - Number(a.match) ||
        Number(!!b.impact) - Number(!!a.impact) ||
        dict.get(b.id)!.updated - dict.get(a.id)!.updated,
    );
  const rows = filter ? all.filter((r) => r.match || r.impact) : all;
  const visible = rows.slice(0, limit);
  const title = t("自上次以来", "Since last check-in");
  if (compact)
    return report?.enabled && all.length ? (
      <button className="sm-btn desk-alert" onClick={expand}>
        <Bell size={16} />
        {title} · {all.length}
        <ArrowRight size={15} />
      </button>
    ) : null;
  const lock = working || busy;
  const summary = (r: Item) => {
    const i = r.impact;
    return [
      r.new ? t("新增", "New") : t("已更新", "Updated"),
      r.match && t("命中关注词", "Matches your watch"),
      i?.graph && t("图谱", "Graph"),
      !!i?.properties && t("属性", "Fields") + " " + i.properties,
      !!i?.tasks.length && t("任务", "Tasks") + " " + i.tasks.length,
      !!i?.notes.length && t("笔记", "Notes") + " " + i.notes.length,
      ...(i?.topics ?? []),
      ...(i?.decisions ?? []),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  function reportText() {
    return (
      "## " +
      t("周报草稿", "Weekly draft") +
      " · " +
      new Date().toLocaleDateString(region) +
      "\n\n" +
      visible
        .map((r) => "- " + dict.get(r.id)!.title + " — " + summary(r))
        .join("\n") +
      "\n\n### " +
      t("下一步", "Next steps") +
      "\n- [ ] "
    );
  }
  return (
    <section
      className="desk"
      data-rules-busy={working && !!report}
      data-rules-dirty={draft !== undefined}
    >
      <div className="dk-row">
        <h3>
          <Bell size={18} />
          {title}
        </h3>
        <button
          className="sm-btn"
          disabled={working || draft !== undefined}
          onClick={() => refresh((v) => v + 1)}
        >
          <RefreshCw size={14} />
          {t("刷新", "Refresh")}
        </button>
      </div>
      {working && <div role="status">{t("正在核对…", "Checking…")}</div>}
      {error && (
        <div className="sm-warning" role="alert">
          {error}
        </div>
      )}
      {draft !== undefined ? (
        <div className="dk-card">
          <div className="dk-row">
            <h4>{t("周报草稿", "Weekly draft")}</h4>
            <CopyTextButton label={t("复制", "Copy")} showText text={draft} />
          </div>
          <textarea
            rows={10}
            autoFocus
            aria-label={t("周报草稿", "Weekly draft")}
            value={draft}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="dk-row">
            <span>
              {t(
                "只在此处编辑，请复制后再关闭。",
                "Copy your draft before closing.",
              )}
            </span>
            <button className="sm-btn" onClick={() => edit(undefined)}>
              {t("放弃草稿", "Discard draft")}
            </button>
          </div>
        </div>
      ) : (
        report && (
          <>
            <div className="dk-card">
              <p>
                {report.enabled
                  ? t(
                      "打开概览时在本机核对，标为已读后只提示新版本。",
                      "Checked locally on Overview. Read items return only after a change.",
                    )
                  : t(
                      "从现在开始跟踪本空间可读的文本，合并显示受影响的决定、专题和任务。",
                      "Track readable text in this space from now on. See affected decisions, topics and tasks together.",
                    )}
              </p>
              <div className="dk-row">
                <input
                  aria-label={t("关注词", "Watch term")}
                  placeholder={t("关注词（可选）", "Watch term (optional)")}
                  value={watch}
                  disabled={lock}
                  onChange={(e) => setWatch(e.target.value)}
                  maxLength={80}
                />
                <button
                  className={"sm-btn" + (!report.enabled ? " sm-primary" : "")}
                  disabled={lock || (report.enabled && watch === report.watch)}
                  onClick={() => void apply("watch")}
                >
                  {report.enabled
                    ? t("保存", "Save")
                    : t("开启本机简报", "Enable local briefing")}
                </button>
                {report.enabled && (
                  <button
                    className="sm-link"
                    disabled={lock}
                    onClick={() => close(!closing)}
                  >
                    {t("关闭", "Turn off")}
                  </button>
                )}
              </div>
              {closing && (
                <div className="dk-row">
                  <span>
                    {t(
                      "清除关注词与已读记录？",
                      "Clear the watch term and read history?",
                    )}
                  </span>
                  <button className="sm-btn" onClick={() => close(false)}>
                    {t("取消", "Cancel")}
                  </button>
                  <button
                    className="sm-btn"
                    disabled={lock}
                    onClick={() => void apply("disable")}
                  >
                    {t("确认关闭", "Turn off and clear")}
                  </button>
                </div>
              )}
            </div>
            {report.enabled && (
              <>
                <div className="dk-row">
                  <strong aria-live="polite">
                    {t("未读", "Unread")} {rows.length} / {all.length}
                  </strong>
                  <small>
                    {t("已检查", "Checked")} {report.checked} ·{" "}
                    {t("已跳过", "Skipped")} {report.skipped}
                  </small>
                  <label>
                    <input
                      type="checkbox"
                      checked={filter}
                      onChange={(e) => setFilter(e.target.checked)}
                    />
                    {t("只看关注和影响", "Only matches and impacts")}
                  </label>
                </div>
                {visible.length === 0 ? (
                  <p className="dk-sub">
                    {t("暂无符合条件的新变化。", "No matching changes.")}
                  </p>
                ) : (
                  <>
                    <div className="dk-row">
                      <button
                        className="sm-btn sm-primary"
                        onClick={() => edit(reportText())}
                      >
                        <FilePenLine size={14} />
                        {t("起草周报", "Draft update")} · {visible.length}
                      </button>
                      {onStart && (
                        <button
                          className="sm-btn"
                          disabled={lock}
                          onClick={() => onStart(visible.map((r) => r.id))}
                        >
                          {t("比较资料", "Compare sources")}
                        </button>
                      )}
                      <button
                        className="sm-link"
                        disabled={lock || report.watch !== watch}
                        onClick={() => void apply("seen", visible)}
                      >
                        <CheckCheck size={15} />
                        {t("本页已读", "Mark shown as read")} · {visible.length}
                      </button>
                    </div>
                    <ul className="dk-list">
                      {visible.map((r) => {
                        const doc = dict.get(r.id)!;
                        return (
                          <li key={r.id}>
                            <div>
                              <button
                                className="sm-link"
                                disabled={lock}
                                onClick={() => open?.(doc.path, 1)}
                              >
                                {doc.title}
                                <ArrowUpRight size={14} />
                              </button>
                              <p>{summary(r)}</p>
                            </div>
                            {!!r.impact?.decisions?.length && (
                              <button
                                disabled={lock}
                                className="sm-link"
                                onClick={review}
                              >
                                {t("复核决定", "Review decisions")}
                              </button>
                            )}
                            <button
                              className="sm-btn"
                              disabled={lock || report.watch !== watch}
                              onClick={() => void apply("seen", [r])}
                            >
                              {t("已读", "Mark read")}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {visible.length < rows.length && (
                      <button
                        className="sm-btn"
                        onClick={() => setLimit((n) => n + 12)}
                      >
                        {t("显示更多", "Show more")}
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
