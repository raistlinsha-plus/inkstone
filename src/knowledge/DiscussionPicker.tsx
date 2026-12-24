import { useState } from "react";
import { Plus } from "lucide-react";
import { translate as t } from "../i18n";
import type { Discussion } from "./decisionDiscussion";

type Target = "reason" | "counter" | "pending";
type Props = {
  current: Discussion;
  previous?: Discussion[];
  fields: Record<Target, string>;
  labels: Record<Target, string>;
  append: (k: Target, value: string) => void;
};
export function DiscussionPicker({
  current,
  previous = [],
  fields,
  labels,
  append,
}: Props) {
  const [index, select] = useState(0);
  const [target, to] = useState<Target>("reason");
  const [visible, limit] = useState(6);
  const [expanded, expand] = useState(false);
  const active = index ? previous[index - 1] : current;
  const items = [
    {
      who: t("我的提问", "My question"),
      at: active.askedAt,
      body: active.question,
    },
    ...active.answer
      .split(/\n\s*\n/)
      .filter((s) => s.trim())
      .map((body) => ({
        who: t("模型回答", "Model answer"),
        at: active.answeredAt,
        body,
      })),
  ];
  return (
    <details
      className="ink-discussion"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>{t("从讨论中摘录", "Choose discussion excerpts")}</summary>
      {expanded && (
        <>
          <small>
            {t(
              "摘录保留发言者标记，不作为原文证据。",
              "Excerpts keep speaker labels and are separate from source evidence.",
            )}
          </small>
          {previous.length > 0 && (
            <label>
              {t("本次对话", "This conversation")}
              <select
                value={index}
                onChange={(e) => {
                  select(Number(e.target.value));
                  limit(6);
                }}
              >
                <option value={0}>{t("当前问答", "Current exchange")}</option>
                {previous.map((item, i) => (
                  <option key={i} value={i + 1}>
                    {previous.length - i} ·{" "}
                    {Array.from(item.question).slice(0, 54).join("")}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t("摘录到", "Add to")}
            <select
              value={target}
              onChange={(e) => to(e.target.value as Target)}
            >
              {Object.entries(labels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {items.slice(0, visible).map(({ who, at, body }, i) => {
            const stamp =
              who +
              (Number.isFinite(Date.parse(at))
                ? " · " + new Date(at).toLocaleString()
                : "");
            const excerpt = "【" + stamp + "】 " + body.trim();
            const text = [fields[target], excerpt].filter(Boolean).join("\n\n");
            const used = fields[target].includes(excerpt);
            return (
              <div className="ink-excerpt" key={index + "-" + i}>
                <small>{stamp}</small>
                <p>{body}</p>
                <button
                  type="button"
                  disabled={used || text.length > 4000}
                  onClick={() => append(target, text)}
                >
                  {!used && text.length <= 4000 && <Plus size={14} />}
                  {used
                    ? t("已加入", "Added")
                    : text.length > 4000
                      ? t("超过字数限制", "Too long")
                      : labels[target]}
                </button>
              </div>
            );
          })}
          {items.length > visible && (
            <button type="button" onClick={() => limit(visible + 6)}>
              {t("显示更多", "Show more")}
            </button>
          )}
        </>
      )}
    </details>
  );
}
