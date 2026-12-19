import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t, systemMessage } from "../i18n";
import { strategyLabel } from "./state";
type Rule = { revision: number; strategy: string; maxChars: number };

export function NewDocumentRule({
  root,
  strategy,
  limit,
  busy,
  valid,
}: {
  root: string;
  strategy: string;
  limit: number;
  busy: boolean;
  valid: boolean;
}) {
  const [current, setCurrent] = useState<Rule>();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  async function load(choice?: Rule) {
    setLoading(true);
    setMessage("");
    try {
      setCurrent(
        await invoke<Rule>("chunk_defaults", { root, choice: choice ?? null }),
      );
      if (choice)
        setMessage(
          t(
            "已保存，新文档首次建立索引时生效。",
            "Saved. Applies to new documents when first indexed.",
          ),
        );
    } catch (err) {
      setMessage(systemMessage(String(err)));
    } finally {
      setLoading(false);
    }
  }
  return (
    <details
      className="sm-inherit"
      onToggle={(event) => {
        if (event.currentTarget.open && !loading) void load();
      }}
    >
      <summary>{t("新文档默认切片", "Defaults for new documents")}</summary>
      {current && !loading && (
        <p>
          {t("当前", "Current")} ·{" "}
          {current.strategy === "keep"
            ? t("由应用决定", "App default")
            : strategyLabel(current.strategy) +
              " · " +
              current.maxChars +
              " " +
              t("字符", "chars")}{" "}
          · v{current.revision}
        </p>
      )}
      <p>
        {t(
          "只影响本空间首次建立索引的文档。已有文档继续使用自己的切片与排除设置。",
          "Applies only on first indexing in this space. Existing rules and exclusions stay in place.",
        )}
      </p>
      <div className="sm-row">
        <button
          className="sm-btn"
          disabled={
            !current || loading || busy || !valid || strategy === "keep"
          }
          onClick={() =>
            current &&
            void load({ revision: current.revision, strategy, maxChars: limit })
          }
        >
          {t("将上方方案设为默认", "Use the strategy above")}
        </button>
        <button
          className="sm-btn"
          disabled={!current || current.strategy === "keep" || loading || busy}
          onClick={() =>
            current &&
            void load({
              revision: current.revision,
              strategy: "keep",
              maxChars: 1600,
            })
          }
        >
          {t("恢复应用默认", "Use app default")}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </details>
  );
}
