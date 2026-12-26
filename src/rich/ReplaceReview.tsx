import { useMemo, useState } from "react";
import { translate as t, msg } from "../i18n";
import ModalDialog from "../ModalDialog";
import { findLiteral } from "./sections";

const pageSize = 30;
export default function ReplaceReview({
  original,
  current,
  term,
  replacement,
  onApply,
  close,
}: {
  original: string;
  current: string;
  term: string;
  replacement: string;
  onApply: (value: string) => void;
  close: () => void;
}) {
  const results = useMemo(() => findLiteral(original, term), [original, term]);
  const [page, go] = useState(0);
  const [skip, exclude] = useState(new Set<number>());
  const count = results.length - skip.size,
    start = page * pageSize;
  const tooLong =
    original.length + (replacement.length - term.length) * count >
    32 * 1024 * 1024;
  const stale = original !== current;
  const label = t("替换预览", "Preview replacements");
  function confirm() {
    if (stale || !count || tooLong) return;
    const chunks: string[] = [];
    let last = 0;
    for (const at of results) {
      if (skip.has(at)) continue;
      chunks.push(original.slice(last, at), replacement);
      last = at + term.length;
    }
    onApply(chunks.join("") + original.slice(last));
  }
  return (
    <ModalDialog
      label={label}
      className="ed-move replace-review"
      onClose={close}
    >
      <h3>
        {label} · {results.length}
      </h3>
      <p>
        {term} → {replacement || t("删除", "Remove")}
      </p>
      {results.length > pageSize && (
        <nav>
          <button
            type="button"
            disabled={page === 0}
            onClick={() => go(page - 1)}
          >
            {t("上一页", "Previous page")}
          </button>
          <span role="status">
            {start + 1}–{Math.min(start + pageSize, results.length)} /{" "}
            {results.length}
          </span>
          <button
            type="button"
            disabled={start + pageSize >= results.length}
            onClick={() => go(page + 1)}
          >
            {t("下一页", "Next page")}
          </button>
        </nav>
      )}
      <div key={page}>
        {results.slice(start, start + pageSize).map((at, j) => (
          <label key={at}>
            <input
              type="checkbox"
              aria-label={t(
                "替换第 " + (start + j + 1) + " 处",
                "Replace match " + (start + j + 1),
              )}
              checked={!skip.has(at)}
              onChange={(e) => {
                const next = new Set(skip);
                if (e.target.checked) next.delete(at);
                else next.add(at);
                exclude(next);
              }}
            />
            <small>{start + j + 1}</small>
            <span>
              {original.slice(Math.max(0, at - 26), at)}
              <del>{term}</del> <mark>{replacement}</mark>
              {original.slice(at + term.length, at + term.length + 26)}
            </span>
          </label>
        ))}
      </div>
      {(stale || tooLong) && (
        <p role="alert">
          {stale
            ? t("正文已变，请重新预览。", "Text changed. Reopen the preview.")
            : t(
                "结果超过 32 MB，请减少替换数量。",
                "Result exceeds 32 MB. Select fewer matches.",
              )}
        </p>
      )}
      <footer>
        <button className="secondary" onClick={close}>
          {msg("取消")}
        </button>
        <button
          className="primary"
          disabled={!count || stale || tooLong}
          onClick={confirm}
        >
          {skip.size
            ? t("替换已选", "Replace selected")
            : t("全部替换", "Replace all")}{" "}
          · {count}
        </button>
      </footer>
    </ModalDialog>
  );
}
