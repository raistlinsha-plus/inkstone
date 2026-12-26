import { invoke } from "@tauri-apps/api/core";
import {
  Bell,
  ArrowUpRight,
  FilePenLine,
  ArrowRight,
  CheckCheck,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import ModalDialog from "../ModalDialog";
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
export type DigestPosition = { filter: boolean; limit: number; focusId?: string };
type Props = {
  initial?: DigestPosition;
  remember?: (position: DigestPosition) => void;
  onSaved?: () => void;
  project: string;
  documents: LibraryDocument[];
  open?: (path: string, line: number) => void;
  review?: (id: string) => void;
  onStart?: (ids: string[]) => void;
  compact?: boolean;
  expand?: () => void;
  busy?: boolean;
};
export default function Digest({
  project,
  initial,
  remember,
  onSaved,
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
  const [filter, setFilter] = useState(initial?.filter ?? false);
  const [limit, setLimit] = useState(initial?.limit ?? 12);
  const [choosing, select] = useState<string[]>();
  const [discard, askDiscard] = useState(false);
  const [saved, setSaved] = useState<LibraryDocument>();
  const original = useRef("");
  const focusId = useRef(initial?.focusId);
  const list = useRef<HTMLUListElement>(null);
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
  useEffect(() => {
    if (!report || !focusId.current) return;
    const row = Array.from(list.current?.querySelectorAll<HTMLLIElement>("li") ?? [])
      .find((el) => el.dataset.id === focusId.current);
    row?.querySelector("button")?.focus();
    focusId.current = undefined;
  }, [report]);
  async function saveDraft() {
    if (!draft?.trim() || working || busy) return;
    wait(true);
    fail("");
    try {
      const title = t("周报", "Weekly report") + " " + new Date().toLocaleDateString("sv-SE") + ".md";
      const row = await invoke<LibraryDocument>("library_create_document", { projectId: project, title, content: draft });
      setSaved(row);
      edit(undefined);
      onSaved?.();
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      wait(false);
    }
  }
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
  const eligible = visible.filter((r) => /\.(md|markdown|txt)$/i.test(dict.get(r.id)!.path));
  const scope = choosing?.filter((id) => eligible.some((r) => r.id === id)) ?? [];
  const cache = (id?: string) => remember?.({filter, limit, focusId: id});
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
      data-rules-dirty={draft !== undefined && draft !== original.current}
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
      {saved && <div role="status" className="dk-row">
        {t("周报已保存", "Report saved")} · {saved.title}
        {open && <button className="sm-link" onClick={() => open(saved.path, 1)}>{t("打开笔记", "Open note")}</button>}
      </div>}
      {draft !== undefined ? (
        <div className="dk-card">
          <div className="dk-row">
            <h4>{t("周报草稿", "Weekly draft")}</h4>
            <CopyTextButton label={t("复制", "Copy")} showText text={draft} />
          </div>
          <textarea
            rows={10}
            autoFocus
            disabled={lock}
            aria-label={t("周报草稿", "Weekly draft")}
            value={draft}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="dk-row">
            <span>{t("另存为当前空间中的笔记，已读状态不变。", "Save a new note in this space without marking anything read.")}</span>
            <button className="sm-btn" disabled={lock} onClick={() => draft === original.current ? edit(undefined) : askDiscard(true)}>
              {t("放弃草稿", "Discard draft")}
            </button>
            <button className="sm-btn sm-primary" disabled={lock || !draft.trim()} onClick={() => void saveDraft()}>
              {t("保存到空间", "Save to space")}
            </button>
          </div>
          {discard && createPortal(<ModalDialog label={t("放弃草稿？","Discard draft?")} className="sm-review sm-discard" backdropClassName="sm-cover sm-review-cover" onClose={() => askDiscard(false)}>
            <header className="sm-header"><h2>{t("放弃草稿？","Discard draft?")}</h2></header>
            <p className="sm-body">{t("手动修改的周报尚未保存。", "Your edits to the weekly report have not been saved.")}</p>
            <footer className="sm-footer">
              <button className="sm-btn sm-primary" data-autofocus onClick={() => askDiscard(false)}>{t("继续编辑","Keep editing")}</button>
              <button className="sm-btn sm-destructive" onClick={() => { askDiscard(false); edit(undefined); }}>{t("放弃更改","Discard changes")}</button>
            </footer>
          </ModalDialog>, document.body)}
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
                        disabled={lock}
                        onClick={() => { original.current = reportText(); setSaved(undefined); edit(original.current); }}
                      >
                        <FilePenLine size={14} />
                        {t("起草周报", "Draft update")} · {visible.length}
                      </button>
                      {onStart && (
                        <button
                          className="sm-btn"
                          disabled={lock}
                          onClick={() => {
                            if (visible.length > 12 || eligible.length !== visible.length) select([]);
                            else { cache(); onStart(visible.map((r) => r.id)); }
                          }}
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
                    {choosing && onStart && createPortal(
                      <ModalDialog label={t("选择比较资料","Choose comparison sources")} className="sm-review" backdropClassName="sm-cover sm-review-cover" onClose={() => select(undefined)}>
                        <header className="sm-header"><h2>{t("选择比较资料","Choose comparison sources")}</h2></header>
                        <div className="sm-body sm-stack">
                          <p role="status">{t("当前","Shown")} {visible.length} · {t("最多选 12 篇，按勾选顺序比较","Choose up to 12 in comparison order")} · {t("已选","Selected")} {scope.length} · {t("未纳入","Excluded")} {visible.length - scope.length}</p>
                          {visible.map(({id}) => {
                            const allowed = eligible.some((row) => row.id === id);
                            const selected = scope.includes(id);
                            return <label key={id} className="sm-row"><input type="checkbox" checked={selected} disabled={!allowed || (!selected && scope.length >= 12)}
                              onChange={() => select(selected ? scope.filter((i) => i !== id) : [...scope, id])}/>
                              {dict.get(id)!.title} {selected && " · #" + (scope.indexOf(id) + 1)}
                              {!allowed && t("仅支持 Markdown 或 TXT", "Markdown or TXT only")}
                            </label>;
                          })}
                        </div>
                        <footer className="sm-footer">
                          <button className="sm-btn" onClick={() => select(undefined)}>{t("取消","Cancel")}</button>
                          <button className="sm-btn sm-primary" disabled={!scope.length || lock} onClick={() => { cache(scope[0]); select(undefined); onStart(scope); }}>{t("比较所选","Compare selected")} · {scope.length}</button>
                        </footer>
                      </ModalDialog>, document.body)}
                    <ul className="dk-list" ref={list}>
                      {visible.map((r) => {
                        const doc = dict.get(r.id)!;
                        return (
                          <li key={r.id} data-id={r.id}>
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
                                onClick={() => {cache(r.id); review?.(r.id);}}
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
