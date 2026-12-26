import { useEffect, useState, type ComponentType } from "react";
import { useLocale } from "../i18n";
import ModalDialog from "../ModalDialog";

// One request per panel. Only its mount point waits, preserving the editor and shell.
export function deferView<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  close?: (props: P) => void,
) {
  let View: ComponentType<P> | undefined;
  let pending: Promise<void> | undefined;
  function ensure() {
    return (pending ??= load()
      .then((module) => {
        View = module.default;
      })
      .finally(() => {
        pending = undefined;
      }));
  }
  return function Deferred(props: P) {
    const { t } = useLocale();
    const [state, set] = useState(View ? "ready" : "loading");
    useEffect(() => {
      if (state !== "loading") return;
      let live = true;
      void ensure().then(
        () => {
          if (live) set("ready");
        },
        () => {
          if (live) set("failed");
        },
      );
      return () => {
        live = false;
      };
    }, [state]);
    if (View) return <View {...props} />;
    const failed = state === "failed";
    const label = failed
      ? t("未能加载此视图。", "Could not load this view.")
      : t("正在加载…", "Loading…");
    const content = (
      <div className="deferred-view">
        <span role={failed ? "alert" : "status"}>{label}</span>
        {failed && (
          <button
            type="button"
            className="button"
            onClick={() => set("loading")}
          >
            {t("重试", "Retry")}
          </button>
        )}
        {close && (
          <button type="button" className="button" onClick={() => close(props)}>
            {t("关闭", "Close")}
          </button>
        )}
      </div>
    );
    return close ? (
      <ModalDialog
        label={label}
        className="deferred-dialog"
        onClose={() => close(props)}
      >
        {content}
      </ModalDialog>
    ) : (
      content
    );
  };
}
export const TaskList = deferView(() => import("../tasks/TaskList"));
export const ProjectCalendar = deferView(
  () => import("../calendar/ProjectCalendar"),
);
export const SpaceSettings = deferView(
  () => import("../space/SpaceManager"),
  (props) => props.onClose(),
);
