import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";

interface Review {
  pageId: string;
  title: string;
  changeId?: string;
  pending: number;
}

export function TopicReviewLink({
  projectId,
  documentId,
  revision,
  onOpen,
}: {
  projectId: string;
  documentId?: string;
  revision: string;
  onOpen: (pageId: string, changeId?: string) => void;
}) {
  const [rows, setRows] = useState<Review[]>([]);
  useEffect(() => {
    let live = true;
    setRows([]);
    if (documentId)
      void invoke<Review[]>("wiki_document_reviews", { projectId, documentId })
        .then((value) => {
          if (live && Array.isArray(value)) setRows(value);
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [projectId, documentId, revision]);
  if (!rows.length) return null;
  const count = rows.reduce((n, row) => n + row.pending, 0);
  const label = count
    ? t(`${count} 条结论待核对`, `Review ${count} statement(s)`)
    : t("专题出处待更新", "Review topic sources");
  if (rows.length === 1)
    return (
      <button
        type="button"
        title={rows[0].title}
        onClick={() => onOpen(rows[0].pageId, rows[0].changeId)}
      >
        {label}
      </button>
    );
  return (
    <details className="topic-review-shortcut">
      <summary>{label}</summary>
      <div>
        {rows.map((r) => (
          <button
            type="button"
            key={r.pageId}
            onClick={(e) => {
              e.currentTarget.closest("details")?.removeAttribute("open");
              onOpen(r.pageId, r.changeId);
            }}
          >
            {r.title}
          </button>
        ))}
      </div>
    </details>
  );
}
