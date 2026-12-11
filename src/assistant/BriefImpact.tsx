import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, BookOpenCheck, RefreshCw, X } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { useLocale, translate as t } from "../i18n";
import type { LibraryDocument, LibraryView } from "../library";
import type { AnswerSourceLink } from "../content/answerSourceLink";
import { lineLabel, type BriefSeed } from "./briefDraft";
import type { BriefRange } from "./briefTypes";
import "./brief-workbench.css";
import "./brief-impact.css";

interface Source {
  documentId: string;
  title: string;
  folder: string;
  hash: string;
  priorLine: number;
  line: number | null;
  text: string | null;
  state: "same" | "moved" | "compare" | "missing" | "ambiguous";
  excerptId: string | null;
}
interface Impact {
  token: string;
  targetId: string;
  targetTitle: string;
  targetFolder: string;
  targetHash: string;
  paragraph: BriefRange | null;
  topic: {
    pageId: string;
    title: string;
    previous: number;
    revision: number;
    stale: boolean;
  } | null;
  sources: Source[];
  canKeep: boolean;
}
interface Props {
  projectId: string;
  note?: LibraryDocument;
  library: LibraryView;
  hash: string;
  dirty: boolean;
  suspended: boolean;
  onPrepare: (seed: BriefSeed) => void;
  onOpen?: (note: LibraryDocument) => void;
  onSource?: (source: AnswerSourceLink) => void;
  onTopic: (pageId: string) => void;
}

function prepare(projectId: string, targetId: string, item: Impact): BriefSeed {
  const topic = item.topic;
  const documents = [];
  // Pin only an unambiguous, currently available excerpt. If the original
  // no longer maps to one excerpt, the user chooses the evidence again.
  if (!topic) {
    for (const id of new Set(item.sources.map((s) => s.documentId))) {
      const group = item.sources.filter((s) => s.documentId === id);
      const first = group[0];
      if (
        first.excerptId &&
        group.every((s) => s.excerptId === first.excerptId)
      )
        documents.push({
          documentId: id,
          hash: first.hash,
          excerptId: first.excerptId,
        });
    }
  }
  return {
    projectId,
    targetId,
    initialBrief: t(
      "只更新有新依据的内容，保留尚未确认的事项。",
      "Update only supported changes. Leave unresolved points open.",
    ),
    initialSources: topic
      ? { projectId, topic: { pageId: topic.pageId, revision: topic.revision } }
      : { projectId, documentIds: documents.map((d) => d.documentId) },
    impact: {
      targetHash: item.targetHash,
      paragraphId: item.paragraph?.id,
      documents,
    },
  };
}

function SourceLine({ source, open }: { source: Source; open?: () => void }) {
  const at = source.line
    ? t("第 " + source.line + " 行", "Line " + source.line)
    : "";
  const label = {
    same: t("原句仍在", "Same wording"),
    moved: t(
      "原句从第 " + source.priorLine + " 行移到这里",
      "Same wording, moved from line " + source.priorLine,
    ),
    compare: t(
      "原位置的文字已变，请核对是否为同一件事",
      "Wording at the original position changed. Check the context.",
    ),
    missing: t(
      "未能定位原句，请重新选择节选。",
      "Original text not found. Select a new excerpt.",
    ),
    ambiguous: t(
      "无法唯一定位原句，请重新选择节选。",
      "No unique match. Select a new excerpt.",
    ),
  }[source.state];
  return (
    <div className="impact-source">
      <small>
        {[source.folder, source.title].filter(Boolean).join(" / ")}
        {at && " · " + at}
      </small>
      {source.text && <pre>{source.text}</pre>}
      <small>{label}</small>
      {open && (
        <button className="brief-link" onClick={open}>
          {source.line
            ? t("定位到原文", "View in source")
            : t("打开来源", "Open source")}
        </button>
      )}
    </div>
  );
}

export default function BriefImpact(props: Props) {
  const { note, projectId, hash, dirty, suspended, library } = props;
  if (
    !note ||
    note.projectId !== projectId ||
    note.status !== "ready" ||
    suspended ||
    dirty
  )
    return null;
  return (
    <ImpactCheck
      {...props}
      key={JSON.stringify([projectId, note.id, hash])}
      note={note}
      library={library}
    />
  );
}

function ImpactCheck({
  projectId,
  note,
  library,
  hash,
  onPrepare,
  onOpen,
  onSource,
  onTopic,
}: Props & { note: LibraryDocument }) {
  const { t } = useLocale();
  const [rows, setRows] = useState<Impact[]>([]);
  const [open, setOpen] = useState(false);
  const [later, setLater] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef(0);
  const saving = useRef(false);
  const targetId = note.id;
  const load = useCallback(
    async (action?: {
      kind: "prepare" | "topic" | "keep" | "open";
      item: Impact;
      sourceIndex?: number;
    }) => {
      if (saving.current) return;
      const id = ++request.current;
      saving.current = !!action;
      setBusy(true);
      setMessage("");
      try {
        if (action?.kind === "keep") {
          await invoke("brief_keep_impact", {
            projectId,
            targetId: action.item.targetId,
            token: action.item.token,
          });
          if (id !== request.current) return;
        }
        const items = await invoke<Impact[]>("brief_impacts", {
          projectId,
          targetId,
        });
        if (id !== request.current) return;
        const fresh = items.filter((item) =>
          item.targetId === targetId
            ? item.targetHash === hash
            : item.sources.some(
                (s) => s.documentId === targetId && s.hash === hash,
              ),
        );
        setRows(fresh);
        if (!action) return;
        if (action.kind === "keep") {
          setMessage(
            t(
              "已保留原稿。资料再次变化时会重新提醒。",
              "Original kept. New changes will trigger another check.",
            ),
          );
          return;
        }
        const item = fresh.find((r) => r.token === action.item.token);
        if (!item) {
          setMessage(
            t(
              "资料或简报已变化，请重新核对。",
              "The sources or brief changed. Check them again.",
            ),
          );
          return;
        }
        if (action.kind === "topic" && item.topic) {
          setOpen(false);
          onTopic(item.topic.pageId);
        } else if (action.kind === "prepare" && !item.topic?.stale) {
          setOpen(false);
          onPrepare(prepare(projectId, item.targetId, item));
        } else if (action.kind === "open" && onOpen) {
          const source =
            action.sourceIndex === undefined
              ? undefined
              : item.sources[action.sourceIndex];
          const documentId = source?.documentId ?? item.targetId;
          const target = library.documents.find(
            (d) =>
              d.id === documentId &&
              d.projectId === projectId &&
              d.status === "ready",
          );
          if (target) {
            const startLine = source ? source.line : item.paragraph?.startLine;
            setOpen(false);
            if (onSource && startLine) {
              onSource({
                documentId,
                hash: source?.hash ?? item.targetHash,
                startLine,
                endLine: source
                  ? startLine
                  : (item.paragraph?.endLine ?? startLine),
              });
            } else onOpen(target);
          } else
            setMessage(
              t(
                "目标文档已移除，请刷新文档列表。",
                "The document is missing. Refresh the document list.",
              ),
            );
        }
      } catch {
        if (id === request.current) {
          setRows([]);
          setMessage(
            t(
              "未能核对当前资料。请检查笔记和来源后重试。",
              "Could not verify the current sources. Check the notes and try again.",
            ),
          );
        }
      } finally {
        if (id === request.current) {
          setBusy(false);
          saving.current = false;
        }
      }
    },
    [
      projectId,
      targetId,
      hash,
      t,
      onTopic,
      onPrepare,
      onOpen,
      onSource,
      library,
    ],
  );
  const live = useRef(load);
  live.current = load;
  useEffect(() => {
    const refresh = () => void live.current();
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      ++request.current;
      saving.current = false;
      window.removeEventListener("focus", refresh);
    };
  }, [library]);
  const signature = rows.map((r) => r.token).join("/");
  const label = t("核对简报依据", "Review changed sources");
  const deferred = later === signature;
  const reverse = rows.some((r) => r.targetId !== targetId);
  const defer = () => {
    setLater(signature);
    setOpen(false);
  };
  if (!rows.length && !open) return null;
  return (
    <>
      {rows.length > 0 && (
        <div className={"impact-strip" + (deferred ? " is-later" : "")}>
          <BookOpenCheck size={15} aria-hidden="true" />
          <span>
            {deferred
              ? t(rows.length + " 处依据待核对", rows.length + " to review")
              : reverse
                ? t(
                    rows.length + " 处简报内容待核对",
                    rows.length +
                      (rows.length === 1
                        ? " brief passage to review"
                        : " brief passages to review"),
                  )
                : t(
                    rows.length + " 处依据有更新",
                    "Sources changed for " +
                      rows.length +
                      (rows.length === 1 ? " passage" : " passages"),
                  )}
          </span>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              void load();
            }}
          >
            {t("查看变化", "Review changes")}
            <ArrowRight size={13} aria-hidden="true" />
          </button>
          {!deferred && (
            <button type="button" onClick={defer}>
              {t("稍后核对", "Later")}
            </button>
          )}
        </div>
      )}
      {open &&
        createPortal(
          <ModalDialog
            className="brief-workbench impact-review"
            label={label}
            onClose={() => setOpen(false)}
            busy={busy && saving.current}
          >
            <header className="brief-header">
              <div className="brief-heading">
                <h2>
                  <BookOpenCheck size={18} />
                  {label}
                </h2>
                <small>{note.title}</small>
              </div>
              <button
                className="brief-icon"
                aria-label={t("关闭", "Close")}
                disabled={busy && saving.current}
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="brief-body">
              <p className="impact-intro">
                {t(
                  "这里只核对有采纳记录的段落。资料变化未必影响结论。查看和保留原稿均在本机完成。",
                  "Only previously applied passages are checked. A source change may not affect the conclusion. Reviewing and keeping the original stay local.",
                )}
              </p>
              {message && (
                <p className="brief-callout" role="status">
                  {message}
                </p>
              )}
              {busy ? (
                <p role="status">
                  {t("正在核对本机记录…", "Checking local records…")}
                </p>
              ) : !rows.length && !message ? (
                <p role="status">
                  {t("暂无可核对的变化。", "No changes available to review.")}
                </p>
              ) : (
                rows.map((row) => {
                  const { topic, paragraph } = row;
                  const seed = prepare(projectId, row.targetId, row);
                  const manual =
                    !paragraph ||
                    (!topic &&
                      seed.impact!.documents.length <
                        new Set(row.sources.map((s) => s.documentId)).size);
                  return (
                    <section key={row.token} className="impact-item">
                      <h3>
                        {row.targetId !== targetId &&
                          [row.targetFolder, row.targetTitle]
                            .filter(Boolean)
                            .join(" / ") + " · "}
                        {paragraph
                          ? [paragraph.heading, lineLabel(paragraph)]
                              .filter(Boolean)
                              .join(" · ")
                          : t("请核对整篇简报", "Review the whole brief")}
                      </h3>
                      {topic && (
                        <p className="impact-topic">
                          {topic.title} · v{topic.previous}
                          {topic.previous !== topic.revision &&
                            " → v" + topic.revision}
                          {topic.stale &&
                            t(
                              " · 需核对后重新发布",
                              " · Review and republish first",
                            )}
                        </p>
                      )}
                      <div className="impact-columns">
                        <div>
                          <b>{t("简报当前内容", "In this brief")}</b>
                          <pre>
                            {paragraph?.text ||
                              t(
                                "这段已被编辑或有重复内容。请自行选段，手稿会保留。",
                                "The passage was edited or duplicated. Select it manually. Your edits are preserved.",
                              )}
                          </pre>
                        </div>
                        <div>
                          <b>{t("当前来源", "Current sources")}</b>
                          {row.sources.map((source, i) => (
                            <SourceLine
                              key={i}
                              source={source}
                              open={
                                onOpen && source.documentId !== targetId
                                  ? () =>
                                      void load({
                                        kind: "open",
                                        item: row,
                                        sourceIndex: i,
                                      })
                                  : undefined
                              }
                            />
                          ))}
                        </div>
                      </div>
                      <div className="brief-actions">
                        {row.targetId !== targetId && onOpen && (
                          <button
                            onClick={() =>
                              void load({ kind: "open", item: row })
                            }
                          >
                            {t("打开简报", "Open brief")}
                          </button>
                        )}
                        {topic && (
                          <button
                            className={topic.stale ? "primary" : ""}
                            onClick={() =>
                              void load({ kind: "topic", item: row })
                            }
                          >
                            {t("核对专题", "Review topic")}
                          </button>
                        )}
                        {!topic?.stale && (
                          <button
                            className="primary"
                            onClick={() =>
                              void load({ kind: "prepare", item: row })
                            }
                          >
                            {manual
                              ? t(
                                  "重新选段与选材",
                                  "Choose passages and sources",
                                )
                              : topic
                                ? t("用新版核对这段", "Use latest publication")
                                : t("准备更新这段", "Prepare update")}
                          </button>
                        )}
                        {row.canKeep && (
                          <button
                            onClick={() =>
                              void load({ kind: "keep", item: row })
                            }
                          >
                            {t("已核对，保留原稿", "Reviewed · Keep original")}
                          </button>
                        )}
                      </div>
                    </section>
                  );
                })
              )}
            </div>
            <footer className="brief-footer">
              <button disabled={busy} onClick={() => void load()}>
                <RefreshCw size={14} />
                {t("重新核对", "Check again")}
              </button>
              <button disabled={busy && saving.current} onClick={defer}>
                {rows.length ? t("稍后核对", "Later") : t("完成", "Done")}
              </button>
            </footer>
          </ModalDialog>,
          document.body,
        )}
    </>
  );
}
