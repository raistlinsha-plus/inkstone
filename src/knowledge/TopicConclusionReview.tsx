import { useState } from "react";
import { translate as t } from "../i18n";
import { sourceLines, type WikiRef } from "./WikiClaimEvidence";

export interface ConclusionChange {
  key: string;
  before: WikiRef | null;
  after: WikiRef | null;
  available: boolean;
}

export function selectionKey(space: string, change: string) {
  return "inkstone:wiki:review:" + space + ":" + change;
}

export function TopicConclusionReview({
  draftKey,
  items,
  disabled,
  onPublish,
}: {
  draftKey: string;
  items: ConclusionChange[];
  disabled: boolean;
  onPublish: (keys: string[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>(() => {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(draftKey) || "[]");
      return Array.isArray(value)
        ? value.filter((k): k is string => typeof k === "string")
        : [];
    } catch {
      return [];
    }
  });
  function remember(keys: string[]) {
    setSelected(keys);
    try {
      if (keys.length) localStorage.setItem(draftKey, JSON.stringify(keys));
      else localStorage.removeItem(draftKey);
    } catch {
      /* Storage is optional while this review stays open. */
    }
  }
  const keys = selected.filter((key) =>
    items.some((row) => row.key === key && row.available),
  );
  return (
    <fieldset className="topic-conclusions" disabled={disabled}>
      <legend>
        {t("逐条核对", "Review individual statements")} · {items.length}
      </legend>
      <p>
        {t(
          "勾选本次要采用的变化。其余可稍后核对，过期原句将从专题问答中排除。",
          "Choose the changes to publish now. The rest stay in review. Outdated excerpts are excluded from topic answers.",
        )}
      </p>
      {items.map((row) => (
        <label key={row.key} className="topic-conclusion">
          <input
            type="checkbox"
            disabled={!row.available}
            checked={keys.includes(row.key)}
            onChange={(e) =>
              remember(
                e.target.checked
                  ? [...keys, row.key]
                  : keys.filter((key) => key !== row.key),
              )
            }
          />
          <span>
            <strong>
              {!row.available
                ? t(
                    "原文又有变化，请重新整理",
                    "Source changed again. Regenerate the proposal.",
                  )
                : row.before && row.after
                  ? t("更新结论", "Replace statement")
                  : row.after
                    ? t("新增结论", "Add statement")
                    : t("移除结论", "Remove statement")}
            </strong>
            {(
              [
                ["before", row.before],
                ["after", row.after],
              ] as const
            ).map(
              ([side, ref]) =>
                ref && (
                  <span className="topic-conclusion-quote" key={side}>
                    <small>
                      {side === "before"
                        ? t("上版依据", "Previous evidence")
                        : t("本次依据", "Current evidence")}{" "}
                      · {ref.title} · {sourceLines(ref)}
                    </small>
                    <span>{ref.quote}</span>
                  </span>
                ),
            )}
          </span>
        </label>
      ))}
      <small role="status">{t("本次发布 ","Publishing ")}{keys.length} · {t("保留待核 ","Still pending ")}{items.length-keys.length} · {t("原文有变化 ","Outdated ")}{items.filter(row=>!row.available).length}</small>
      <button
        type="button"
        disabled={!keys.length}
        onClick={() => onPublish(keys)}
      >
        {t("发布所选结论", "Publish selected statements")}
        {keys.length > 0 && ` · ${keys.length}`}
      </button>
    </fieldset>
  );
}
