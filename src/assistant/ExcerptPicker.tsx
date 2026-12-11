import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLocale } from "../i18n";
import type { BriefDocument, BriefRange, BriefInput } from "./briefTypes";
import { lineLabel, unread } from "./briefDraft";
import "./excerpt-picker.css";

type Choice = BriefInput["documents"][number];
export function ExcerptPicker({
  doc,
  choice,
  onChange,
  expanded = false,
}: {
  doc: BriefDocument;
  choice?: Choice;
  onChange: (next: Choice) => void;
  expanded?: boolean;
}) {
  const { t } = useLocale();
  const selected = choice
    ? doc.hash === choice.hash
      ? doc.excerpts.find((r) => r.id === choice.excerptId)
      : undefined
    : doc.excerpts[0];
  const options = doc.excerpts;
  const progress = doc.progress;
  const status = (r: BriefRange) =>
    progress?.cited.includes(r.id)
      ? t("已引用", "Cited")
      : progress?.sent.includes(r.id)
        ? t("已发送", "Sent")
        : progress?.unknown.includes(r.id)
          ? t("发送结果未知", "Delivery unknown")
          : t("无发送记录", "No send record");
  const pick = (key: string) =>
    onChange({ documentId: doc.documentId, hash: doc.hash, excerptId: key });
  const chapters = options.filter((r) => r.id.startsWith("h"));
  const batches = chapters.length ? chapters : options;
  const next = batches.find(
    (r) =>
      !progress?.sent.includes(r.id) &&
      !progress?.unknown.includes(r.id) &&
      r.id !== selected?.id,
  );
  if (!options.length)
    return (
      <span role="alert">
        {t(
          "没有可安全选取的完整语句，请先拆分超长段落。",
          "Split long sentences before selecting an excerpt.",
        )}
      </span>
    );
  return (
    <div className="reading-choice">
      {progress?.stale && (
        <small role="status">
          {t(
            "资料已换版，旧的阅读记录已失效。",
            "The source changed. Previous coverage is out of date.",
          )}
        </small>
      )}
      {(!selected || options.length > 1) && (
        <>
          <div
            className="reading-jumps"
            role="group"
            aria-label={t("快速定位", "Jump to excerpt") + " · " + doc.title}
          >
            <button
              type="button"
              disabled={options[0] === selected}
              onClick={() => pick(options[0].id)}
            >
              {chapters.length ? t("全文", "Full note") : t("开头", "Start")}
            </button>
            <button
              type="button"
              disabled={options.at(-1) === selected}
              onClick={() => pick(options.at(-1)!.id)}
            >
              {t("末尾", "End")}
            </button>
            {next && !!(progress?.sent.length || progress?.unknown.length) && (
              <button type="button" onClick={() => pick(next.id)}>
                {t("下一处未发送", "Next unsent")}
              </button>
            )}
          </div>
          <select
            aria-label={t("更换节选", "Change excerpt") + " · " + doc.title}
            value={selected?.id ?? ""}
            onChange={(e) => pick(e.target.value)}
          >
            {!selected && (
              <option value="" disabled>
                {t("资料已变化，请重新选择", "Source changed. Select again.")}
              </option>
            )}
            {options.map((r, i) => (
              <option key={r.id} value={r.id}>
                {[
                  lineLabel(r),
                  r.heading || t("节选 " + (i + 1), "Excerpt " + (i + 1)),
                  status(r),
                  r.text.trim().slice(0, 25),
                ].join(" · ")}
              </option>
            ))}
          </select>
        </>
      )}
      {selected && (
        <details key={selected.id} open={expanded}>
          <summary>
            {lineLabel(selected)} ·{" "}
            {unread({ ...selected, lineCount: doc.lineCount })}
          </summary>
          <pre>{selected.text}</pre>
        </details>
      )}
      {selected && progress && (
        <small className="reading-indicator" role="status">
          {t("本节选", "This excerpt")} · {status(selected)}
          {progress.unknown.includes(selected.id) &&
            t("。再次发送可能产生费用。", " Sending again may incur charges.")}
        </small>
      )}
    </div>
  );
}

// Read on demand. Dismissing the preview never drops an explicitly chosen
// range, and opening a preview cannot start a model job.
export function OfficeExcerpts({
  project,
  id,
  title,
  choice,
  onChange,
}: {
  project: string;
  id: string;
  title: string;
  choice?: Choice;
  onChange: (next: Choice) => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(!!choice);
  const [doc, setDoc] = useState<BriefDocument>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setDoc(undefined);
    setError("");
    void invoke<BriefDocument>("brief_document", {
      projectId: project,
      documentId: id,
      office: true,
    })
      .then((data) => {
        if (live && data?.documentId === id) setDoc(data);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [open, id, project, attempt]);
  return (
    <div className="meeting-excerpt">
      <button
        type="button"
        className="meeting-excerpt-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{title}</span>
        <span>
          {open
            ? t("收起节选", "Hide excerpts")
            : choice
              ? t("已选节选 · 更换", "Change selection")
              : t("选择章节或末尾", "Choose section or end")}
        </span>
      </button>
      {open &&
        (error ? (
          <div role="alert">
            {error}{" "}
            <button type="button" onClick={() => retry((x) => x + 1)}>
              {t("重新读取", "Read again")}
            </button>
          </div>
        ) : doc ? (
          <ExcerptPicker
            doc={doc}
            choice={choice}
            onChange={onChange}
            expanded
          />
        ) : (
          <small role="status">{t("正在读取节选…", "Loading excerpts…")}</small>
        ))}
    </div>
  );
}
