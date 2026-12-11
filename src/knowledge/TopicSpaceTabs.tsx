import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { translate as t } from "../i18n";

interface Overview {
  running: boolean;
  pending: number;
  stale: number;
  legacy: boolean;
}
export default function TopicSpaceTabs({
  projectId,
  count,
  open,
}: {
  projectId: string;
  count: number;
  open: (create: boolean) => void;
}) {
  const [overview, setOverview] = useState<Overview>();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    let live = true,
      request = 0;
    const refresh = () => {
      const current = ++request;
      void invoke<Overview>("wiki_topic_overview", { projectId }).then(
        (value) => {
          if (live && current === request) setOverview(value);
        },
        () => {
          if (live && current === request) setOverview(undefined);
        },
      );
    };
    setOverview(undefined);
    try {
      setDismissed(
        localStorage.getItem("inkstone:topics-moved:" + projectId) === "1",
      );
    } catch {
      setDismissed(false);
    }
    refresh();
    const stop = listen("wiki-change", refresh).catch(() => undefined);
    return () => {
      live = false;
      void stop.then((fn) => fn?.());
    };
  }, [projectId]);
  return (
    <>
      <nav
        className="topic-space-tabs"
        aria-label={t("空间内容", "Space content")}
      >
        <span aria-current="page">{t("文档", "Documents")}</span>
        <button onClick={() => open(false)}>
          {t("知识专题", "Knowledge topics")}
          {overview?.running && <small role="status"> · {t("整理中", "Preparing")}</small>}
          {overview && overview.pending + overview.stale > 0 && (
            <small>
              {" "}
              · {overview.pending + overview.stale} {t("项待核对", "to review")}
            </small>
          )}
        </button>
        {count > 0 && (
          <button className="primary" onClick={() => open(true)}>
            {t("整理为专题", "Create a topic")} · {count}
          </button>
        )}
      </nav>
      {overview?.legacy && !dismissed && (
        <div className="topic-location-note">
          <small>
            {t(
              "知识 Wiki 已移到本空间的「知识专题」。",
              "Knowledge Wiki is now under Knowledge topics in this space.",
            )}
          </small>{" "}
          <button
            onClick={() => {
              try {
                localStorage.setItem("inkstone:topics-moved:" + projectId, "1");
              } catch {
                /* The notice can still be dismissed for this visit. */
              }
              setDismissed(true);
            }}
          >
            {t("知道了", "Got it")}
          </button>
        </div>
      )}
    </>
  );
}
