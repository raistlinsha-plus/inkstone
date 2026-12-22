import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RotateCcw } from "lucide-react";
import { translate as t } from "../i18n";
import "./extraction-resume.css";

// Sources is unmounted between tabs. Retain only the presence of a
// checkpoint, never titles, text, model configuration, or extracted values.
const active = new Set<string>();
type Progress = {
  token: string;
  hidden: number;
  conflict: boolean;
  remote: boolean;
  items: { id: string; state: "ready" | "pending" | "unknown" | "changed" }[];
};
export type Continuation = {
  token: string;
  remote: boolean;
  ids: string[];
  ready: Set<string>;
};

export function resumablePart(task: Progress): Continuation {
  const ready = new Set(
    task.items.filter((i) => i.state === "ready").map((i) => i.id),
  );
  // An interrupted remote action never sends, even for notes which weren't
  // reached on the first pass. A new preview must precede every new request.
  const ids = task.items
    .filter(
      (i) => i.state === "ready" || (!task.remote && i.state === "pending"),
    )
    .map((i) => i.id);
  return {
    token: task.token,
    remote: task.remote,
    ready,
    ids: task.conflict ? [] : ids,
  };
}

export function useExtractionSession(
  projectId: string,
  tool: "properties" | "graph",
  schema: unknown,
  revision: string,
  resumable: boolean,
) {
  const key = tool + ":" + projectId;
  const [loaded, setTask] = useState<(Progress & { base: string }) | null>(
    null,
  );
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(resumable || active.has(key));
  const definition = JSON.stringify(schema);
  const call = <T,>(request: object) =>
    invoke<T>("extraction_session", { projectId, tool, request });
  const base = JSON.stringify([definition, revision]);
  const task =
    loaded && loaded.base !== base ? { ...loaded, conflict: true } : loaded;
  const review = async () => {
    const result = await call<Progress | null>({
      action: "review",
      schema: definition,
      revision,
    });
    if (!result) active.delete(key);
    return result ? { ...result, base } : null;
  };
  const refresh = async () => {
    setLoading(true);
    try {
      setTask(await review());
      setProblem("");
    } catch (e) {
      setProblem(String(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    let canceled = false;
    setTask(null);
    setProblem("");
    const check = resumable || active.has(key);
    setLoading(check);
    if (check) {
      review()
        .then((next) => {
          if (!canceled) setTask(next);
        })
        .catch((e) => {
          if (!canceled) setProblem(String(e));
        })
        .finally(() => {
          if (!canceled) setLoading(false);
        });
    }
    return () => {
      canceled = true;
    };
  }, [projectId, tool, resumable]);

  const begin = async (ids: string[], remote: boolean) => {
    if (!remote && ids.length === 1) return "";
    const token = await call<string>({
      action: "begin",
      docs: ids,
      remote,
      schema: definition,
      revision,
    });
    active.add(key);
    return token;
  };
  const step = (token: string, doc: string, hash: string, result?: unknown) =>
    token
      ? call<void>({ action: "step", token, doc, hash, result })
      : Promise.resolve();
  const reuse = <T,>(token: string, doc: string, hash: string) =>
    call<T>({ action: "reuse", token, doc, hash });
  const clear = async (token: string) => {
    if (token) await call<void>({ action: "clear", token });
    active.delete(key);
    setTask(null);
  };
  return {
    task,
    loading,
    blocked: !!task || !!problem || loading,
    problem,
    refresh,
    begin,
    step,
    reuse,
    clear,
  };
}

export default function ExtractionResume({
  session,
  onResume,
  discard,
  busy,
}: {
  session: ReturnType<typeof useExtractionSession>;
  onResume: (task: Continuation) => void;
  discard: (token: string) => void;
  busy: boolean;
}) {
  const { task, problem, loading } = session;
  const [confirm, ask] = useState(false);
  if (busy || !session.blocked) return null;
  if (problem || loading || !task)
    return (
      <div className="ink-resume" role="status">
        <span>
          {loading
            ? t("正在核对上次提取的来源…", "Checking previous sources…")
            : problem}
        </span>
        {!loading && (
          <button type="button" onClick={() => void session.refresh()}>
            {t("重试", "Retry")}
          </button>
        )}
      </div>
    );
  const next = resumablePart(task);
  const changed = task.items.filter((i) => i.state === "changed").length;
  const unknown = task.items.filter((i) => i.state === "unknown").length;
  const pending = task.items.filter((i) => i.state === "pending").length;
  return (
    <div className="ink-resume">
      <RotateCcw aria-hidden="true" />
      <div role="status">
        <strong>
          {task.remote
            ? t("上次模型提取已暂停", "Model extraction paused")
            : t("上次提取尚未完成", "Unfinished extraction")}
        </strong>
        <small>
          {task.conflict
            ? t(
                "字段或版本已变化。可恢复上次的模板后重新核对，或清除进度重新提取。",
                "Fields or version changed. Restore the previous template and check again, or clear progress and extract again.",
              )
            : [
                [next.ready.size, t("可恢复", "ready")],
                [pending, t("待处理", "remaining")],
                [changed, t("原文变化，已跳过", "changed, skipped")],
                [task.hidden, t("不可用", "unavailable")],
                [unknown, t("发送结果未知", "delivery unknown")],
              ]
                .filter(([count]) => count)
                .map(([n, s]) => t(s + " " + n, n + " " + s))
                .join(" · ")}
        </small>
        {task.remote && (
          <small>
            {t(
              "仅恢复已有结果。其余笔记需重新预览后确认发送，请先核对服务记录。",
              "Only completed results will be restored. Check provider history before previewing and sending again.",
            )}
          </small>
        )}
        {confirm && (
          <small>
            {t(
              "将丢弃本批未保存的提取结果，已保存内容不变。",
              "Discard unsaved results from this batch? Saved work will be kept.",
            )}
          </small>
        )}
      </div>
      {confirm ? (
        <>
          <button type="button" onClick={() => ask(false)}>
            {t("返回", "Back")}
          </button>
          <button
            type="button"
            onClick={() => {
              ask(false);
              discard(task.token);
            }}
          >
            {t("确认清除", "Confirm clear")}
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => ask(true)}>
            {t("清除进度", "Clear progress")}
          </button>
          {task.conflict && (
            <button type="button" onClick={() => void session.refresh()}>
              {t("重新核对进度", "Check progress again")}
            </button>
          )}
          {!!next.ids.length && (
            <button
              type="button"
              className="kg-primary attr-primary"
              onClick={() => onResume(next)}
            >
              {task.remote
                ? t("恢复已完成项", "Restore results")
                : t("继续提取", "Resume extraction")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
