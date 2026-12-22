import { useId, useState } from "react";
import { Search } from "lucide-react";
import { translate as t } from "../../i18n";
import { typeName } from "./model";
import "./choose-subject.css";

export type SubjectOption = {
  key: string;
  name: string;
  kind: string;
  title: string;
  quote: string;
  date: string;
  line: number;
  relevant: boolean;
};

export function ChooseSubject({
  choices,
  confirm,
  cancel,
  busy = false,
}: {
  choices: SubjectOption[];
  confirm: (choice: SubjectOption) => void;
  cancel: () => void;
  busy?: boolean;
}) {
  const group = useId();
  const [id, select] = useState("");
  const chosen = choices.find((c) => c.key === id);
  return (
    <fieldset className="kg-once" disabled={busy}>
      <legend>{t("这次想查哪条记录？", "Which record did you mean?")}</legend>
      <p>
        {t(
          "仅用于本次查询，不会合并同名记录。",
          "This choice applies only to this question. Records stay separate.",
        )}
      </p>
      <div className="kg-once-list">
        {choices.map((c) => (
          <label
            key={c.key}
            className="kg-once-item"
            data-selected={id === c.key}
          >
            <input
              type="radio"
              name={group}
              checked={id === c.key}
              onChange={() => select(c.key)}
            />
            <span>
              <strong>{c.name}</strong>
              <small>
                {" "}
                · {typeName(c.kind)}
                {c.date && " · " + c.date}
              </small>
              <span className="kg-once-source">
                {c.title} · {t("第 " + c.line + " 行", "Line " + c.line)}
              </span>
              <span className="kg-once-line">{c.quote}</span>
              {!c.relevant && (
                <small>
                  {t(
                    "只提到了这个对象，缺少所问字段的依据。",
                    "Mention only. No verified value for this field.",
                  )}
                </small>
              )}
            </span>
          </label>
        ))}
      </div>
      <div className="kg-once-actions">
        <button type="button" onClick={cancel}>
          {t("取消", "Cancel")}
        </button>
        <button
          type="button"
          className="kg-primary"
          disabled={!chosen}
          onClick={() => chosen && confirm(chosen)}
        >
          <Search size={15} aria-hidden />
          {t("仅用于本次查询", "Use for this question")}
        </button>
      </div>
    </fieldset>
  );
}
