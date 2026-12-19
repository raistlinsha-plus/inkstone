import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import type { LibraryView } from "../library";
import { imageName } from "../library/mediaTypes";
import { layout } from "../library/Organization";
import { parseMarkdown, type MarkdownNode } from "../content/blocks";
import type { SearchResult } from "../types";
import type { AssistantSourcePlan } from "./types";

export type SourceReuse = {
  current?: AssistantSourcePlan;
  apply: (sources: AssistantSourcePlan, view: LibraryView) => void;
  choose: () => void;
  refine?: (project: string, documents: string[], question: string) => void;
};

type Page = { id: string; title: string; revision: number; stale: boolean };
type Review = {
  view: LibraryView;
  locations: Record<string, string>;
  page?: Page;
  active: boolean;
  name?: string;
};

export function topicVersion(revision: number) {
  return t("已发布专题", "Published topic") + " · v" + revision;
}

// Match Markdown's visible citation links. Multiple passages can cite one note.
function visibleCitations(text: string) {
  const markers = new Set<number>();
  function visit(node: MarkdownNode) {
    if (node.type === "link" || node.type === "linkReference") return;
    if (node.type === "text") {
      for (const match of (node.value || "").matchAll(/\[([1-9]\d*)\]/g)) {
        markers.add(Number(match[1]) - 1);
      }
    }
    node.children?.forEach(visit);
  }
  if (text.includes("[")) visit(parseMarkdown(text));
  return markers;
}

export default function HistorySources({
  plan,
  question,
  citations,
  text,
  disabled,
  reuse,
}: {
  plan: AssistantSourcePlan;
  question?: string;
  citations: (SearchResult | undefined)[];
  text: string;
  disabled: boolean;
  reuse?: SourceReuse;
}) {
  const { projectId, topic } = plan;
  const ids = useMemo(
    () =>
      [...new Set(plan.documentIds)].filter(
        (id) => id !== plan.image?.documentId,
      ),
    [plan],
  );
  // The composer re-renders on every keystroke. Parse finished answers only
  // when their text changes, even when a fresh citations array is supplied.
  const markers = useMemo(
    () => visibleCitations(ids.length ? text : ""),
    [text, ids.length],
  );
  const citedIds = new Set<string>();
  for (const index of markers) {
    const source = citations[index];
    const id = source?.external?.documentId ?? source?.documentId;
    if (id && ids.includes(id)) citedIds.add(id);
  }
  const cited = citedIds.size;
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<Review>();
  const [failed, setFailed] = useState(false);
  const previous = JSON.stringify(reuse?.current);
  useEffect(() => {
    setOpen(false);
  }, [previous, disabled]);
  useEffect(() => {
    if (!open || !projectId) return;
    let live = true;
    setReview(undefined);
    setFailed(false);
    void (async () => {
      const view = await invoke<LibraryView>("library_list");
      const project = view.projects.find(
        (p) => p.id === projectId && !p.archived,
      );
      let page: Page | undefined;
      let locations: Review["locations"] = {};
      if (project) {
        if (topic)
          page = (await invoke<Page[]>("wiki_topics", { projectId })).find(
            (p) => p.id === topic.pageId,
          );
        else locations = (await layout(projectId)).locations;
      }
      if (live)
        setReview({
          view,
          locations,
          page,
          active: !!project,
          name: project?.title,
        });
    })().catch(() => {
      if (live) setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [open, projectId, topic?.pageId]);
  if (!projectId) return null;
  if (!topic && !ids.length) {
    if (plan.image || plan.attachments?.length || !question || !reuse?.refine) return null;
    // The picker accepts five notes. Keep one slot free and never copy an
    // attachment or web source into a follow-up from a whole-space query.
    const documents = [...new Set(citations.flatMap(hit => {
      if (!hit || hit.external && (hit.external.kind !== "document" || hit.external.projectId !== projectId)) return [];
      const id = hit.external?.documentId ?? hit.documentId;
      return id ? [id] : [];
    }))];
    if (!documents.length) return null;
    return (
      <div className="history-sources">
        <span>{t("命中 " + documents.length + " 篇文档", documents.length + " matching documents")}</span>
        <button
          type="button"
          disabled={disabled}
          title={t("保留原问题和前四篇命中资料，核对或补充后再发送。", "Review the question and up to four matches before sending.")}
          onClick={() => reuse.refine?.(projectId, documents.slice(0, 4), question)}
        >
          {documents.length > 4 ? t("选取前 4 篇并补充", "Refine first 4 matches") : t("补充资料再问", "Refine sources")}
        </button>
      </div>
    );
  }
  const rows = ids.map((id, i) => {
    const doc = review?.view.documents.find(
      (d) => d.projectId === projectId && d.id === id,
    );
    const known = citations.find(
      (c) => c?.external?.documentId === id || c?.documentId === id,
    );
    return {
      id,
      title:
        doc?.title ||
        known?.title ||
        t("原选择第 " + (i + 1) + " 篇", "Original document " + (i + 1)),
      valid: !!(
        review?.active &&
        doc?.status === "ready" &&
        !imageName(doc.path)
      ),
    };
  });
  const remaining = rows.filter((r) => r.valid).map((r) => r.id);
  const page = review?.page;
  const next: AssistantSourcePlan | undefined = topic
    ? page && !page.stale && page.revision >= topic.revision
      ? { projectId, topic: { pageId: page.id, revision: page.revision } }
      : undefined
    : remaining.length
      ? { projectId, documentIds: remaining }
      : undefined;
  const summary = topic
    ? topicVersion(topic.revision)
    : t(
        "当时选择 " + ids.length + " 篇 · 引用其中 " + cited + " 篇",
        cited + " of " + ids.length + " selected documents cited",
      );
  const title = t("核对下一问的资料", "Review sources for your next question");
  const close = () => setOpen(false);
  return (
    <div className="history-sources">
      <span>{summary}</span>
      {reuse && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setReview(undefined);
            setFailed(false);
            setOpen(true);
          }}
        >
          {topic
            ? t("核对专题版本", "Check published version")
            : t(
                "沿用这 " + ids.length + " 篇",
                "Reuse " +
                  ids.length +
                  (ids.length === 1 ? " document" : " documents"),
              )}
        </button>
      )}
      {open &&
        reuse &&
        !disabled &&
        createPortal(
          <ModalDialog
            label={title}
            onClose={close}
            className="history-source-review"
          >
            <h2>{title}</h2>
            {failed ? (
              <p role="alert">
                {t(
                  "暂时无法核对资料。当前选择和草稿均已保留。",
                  "Could not verify sources. Your selection and draft are unchanged.",
                )}
              </p>
            ) : !review ? (
              <p role="status">{t("正在核对资料…", "Checking sources…")}</p>
            ) : (
              <>
                <p>
                  {review.name} · {summary}
                </p>
                {!review.active ? (
                  <p role="alert">
                    {t(
                      "原空间已不可用。",
                      "The original space is unavailable.",
                    )}
                  </p>
                ) : topic ? (
                  <p>
                    {page ? page.title + " · v" + page.revision + " · " : ""}
                    {!next
                      ? t(
                          "当前没有可用的已发布版本",
                          "No current publication available",
                        )
                      : page?.revision !== topic.revision
                        ? t(
                            "新版需重新确认，历史引文保持原样。",
                            "Confirm the newer version. Past citations stay unchanged.",
                          )
                        : t("仍是当时的版本", "Same publication")}
                  </p>
                ) : (
                  <ul>
                    {rows.map((row) => (
                      <li key={row.id}>
                        <strong>{row.title}</strong>
                        <small>
                          {row.valid
                            ? review.locations[row.id] ||
                              t("空间根目录", "Space root")
                            : t("已移除或不可用", "Removed or unavailable")}
                        </small>
                      </li>
                    ))}
                  </ul>
                )}
                {next && (
                  <p>
                    {reuse.current &&
                      t(
                        "将替换输入区已选资料，保留问题草稿。",
                        "This replaces the current selection and keeps your draft. ",
                      )}
                    {t(
                      "仅使用以上可用资料，关闭网页搜索。图片和临时文件需另选。",
                      "Only available sources above will be used. Web search will be off. Select images and temporary files separately.",
                    )}
                  </p>
                )}
              </>
            )}
            <footer>
              <button type="button" data-autofocus onClick={close}>
                {t("取消", "Cancel")}
              </button>
              {(failed || review) && (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    reuse.choose();
                  }}
                >
                  {t("重新选择", "Choose again")}
                </button>
              )}
              {next && review && (
                <button
                  className="primary"
                  type="button"
                  onClick={() => {
                    close();
                    reuse.apply(next, review.view);
                  }}
                >
                  {topic
                    ? t("使用 v", "Use v") + page?.revision
                    : remaining.length < ids.length
                      ? t(
                          "仅沿用其余 " + remaining.length + " 篇",
                          "Reuse remaining " + remaining.length,
                        )
                      : t("确认沿用", "Confirm sources")}
                </button>
              )}
            </footer>
          </ModalDialog>,
          document.body,
        )}
    </div>
  );
}
