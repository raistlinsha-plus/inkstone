import { useState } from "react";
import {
  clearEditorSessions,
  positionsEnabled,
  setPositionsEnabled,
  positionSummary,
} from "../document/editorSession";
import { translate as t } from "../i18n";

export default function PositionPrivacy({onChange}:{onChange?:()=>void}) {
  const [remember, setRemember] = useState(positionsEnabled);
  const [notice, say] = useState("");
  const [confirm, ask] = useState<ReturnType<typeof positionSummary>>(null);
  const failed = t(
    "无法更新阅读位置，请检查本机存储。",
    "Check local storage and try again.",
  );
  function change(next: boolean) {
    ask(null);
    const ok = setPositionsEnabled(next);
    setRemember(positionsEnabled());
    onChange?.();
    say(
      !ok
        ? failed
        : next
          ? t("已开启位置记录。", "Saving positions is on.")
          : t(
              "已暂停记录，原有位置已保留。",
              "Paused. Existing positions are retained.",
            ),
    );
  }
  function clear() {
    const current = positionSummary();
    if (!current) return say(failed);
    if (
      confirm?.spaces !== current.spaces ||
      confirm?.count !== current.count
    ) {
      ask(current);
      say("");
      return;
    }
    say(
      clearEditorSessions()
        ? t("所有空间的阅读位置已清除。", "All reading positions cleared.")
        : failed,
    );
    ask(null);
  }
  return (
    <details
      className="quick-search-privacy"
      onToggle={(e) => {
        if (!e.currentTarget.open) ask(null);
      }}
    >
      <summary>{t("阅读位置与隐私", "Reading positions and privacy")}</summary>
      <p>
        {t(
          "每个空间在本机保存最近 20 篇的位置。暂停会停止记录和自动续读，已有位置保留。最近列表可单独隐藏。",
          "Up to 20 notes per space on this device. Pausing stops tracking and automatic resume without clearing saved positions. Hide recent items separately.",
        )}
      </p>
      <label>
        <input
          type="checkbox"
          checked={remember}
          onChange={(e) => change(e.target.checked)}
        />
        {t("记住阅读位置", "Remember reading positions")}
      </label>
      {!confirm ? (
        <button type="button" className="text-button" onClick={clear}>
          {t("清除所有阅读位置", "Clear all reading positions")}
        </button>
      ) : (
        <div role="group" className="panel-warning">
          <p role="status">
            {t(
              "将清除 " +
                confirm.spaces +
                " 个空间的 " +
                confirm.count +
                " 条位置。文档和最近列表不变，清除后无法撤销。",
              "Clear " +
                confirm.count +
                " positions across " +
                confirm.spaces +
                " spaces? This cannot be undone. Notes and recent items are unaffected.",
            )}
          </p>
          <button type="button" className="button" onClick={() => ask(null)}>
            {t("取消", "Cancel")}
          </button>
          <button type="button" className="button danger" onClick={clear}>
            {t("确认清除位置", "Confirm clear positions")}
          </button>
        </div>
      )}
      <div role="status">{notice}</div>
    </details>
  );
}
