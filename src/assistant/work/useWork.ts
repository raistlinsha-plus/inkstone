import { useCallback, useEffect, useRef, useState } from "react";
import { systemMessage, translate as t } from "../../i18n";
import { workApi, type Run, type WorkAttachment, type WorkFile } from "./api";
import "./work.css";

export const runLabel = (status: Run["status"]) =>
  ({
    running: t("进行中", "Working"),
    review: t("待确认", "Review"),
    applying: t("写入中", "Applying"),
    done: t("已完成", "Complete"),
    paused: t("已暂停", "Paused"),
    stopped: t("已停止", "Stopped"),
    failed: t("未完成", "Failed"),
  })[status];
export function errorMessage(error: unknown) {
  return systemMessage(error instanceof Error ? error.message : String(error));
}
export function finished(run: Run) {
  return ["done", "stopped", "failed"].includes(run.status);
}

export type WorkDraft = {
  contextSource?: WorkAttachment;
  references?: { attachment: WorkAttachment; checked: boolean }[];
  goal: string;
  context: string;
  label: string;
  files: WorkFile[];
  web: boolean;
  readOnly: boolean;
};
export const blankDraft = (): WorkDraft => ({
  goal: "",
  label: "",
  context: "",
  files: [],
  web: false,
  readOnly: false,
});
export const hasDraft = (draft: WorkDraft) =>
  !!(
    draft.context ||
    draft.goal ||
    draft.files.length ||
    draft.references?.length
  );
const newestFirst = (a: Run, b: Run) => b.updated - a.updated;
export type WorkController = ReturnType<typeof useWork>;

export function useWork(available: boolean) {
  const [active, setActive] = useState(false);
  const [selected, setSelected] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [problem, setProblem] = useState("");
  const [generation, reset] = useState(0);
  const [incoming, setIncoming] = useState<WorkDraft>();
  const [starting, setStarting] = useState(false);
  const draft = useRef(blankDraft());
  const shown = available && active;
  const current = runs.find((r) => r.id === selected);
  const sequence = useRef(0);
  const accept = useCallback((run: Run) => {
    ++sequence.current;
    setRuns((prev) => {
      const last = prev.find((r) => r.id === run.id);
      if (last && (last.revision > run.revision || last.updated > run.updated))
        return prev;
      return [run, ...prev.filter((r) => r.id !== run.id)].sort(newestFirst);
    });
  }, []);
  const forget = (id: string) => {
    ++sequence.current;
    setRuns((prev) => prev.filter((r) => r.id !== id));
    setSelected((prev) => (prev === id ? "" : prev));
  };
  const collect = useCallback(async (known?: [string, number][]) => {
    const version = ++sequence.current;
    try {
      const list = known ? await workApi.poll(known) : await workApi.list();
      if (!list) return;
      if (version !== sequence.current) return;
      list.sort(newestFirst);
      setRuns((old) =>
        old.length === list.length &&
        list.every((r, i) => {
          const prev = old[i];
          return (
            prev.id === r.id &&
            prev.revision === r.revision &&
            prev.updated === r.updated &&
            prev.status === r.status &&
            prev.full === r.full &&
            prev.log.length === r.log.length
          );
        })
          ? old
          : list,
      );
      setProblem("");
    } catch (e) {
      if (version === sequence.current) setProblem(errorMessage(e));
    }
  }, []);

  const refresh = useCallback(() => collect(), [collect]);
  useEffect(() => {
    if (!shown) return;
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      ++sequence.current;
      window.removeEventListener("focus", refresh);
    };
  }, [shown, refresh]);
  const activeRuns = runs.filter(
    (r) =>
      ["running", "applying"].includes(r.status) ||
      (r.status === "review" && r.full && !r.desktopReady),
  );
  useEffect(() => {
    if (!shown || !activeRuns.length) return;
    let live = true;
    let timer = window.setTimeout(tick, 1000);
    async function tick() {
      if (!document.hidden)
        await collect(activeRuns.map((r) => [r.id, r.updated]));
      if (live) timer = window.setTimeout(tick, 1000);
    }
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [shown, runs, collect]);
  useEffect(() => {
    if (!available) setActive(false);
  }, [available]);
  const replace = (next: WorkDraft) => {
    draft.current = next;
    setIncoming(undefined);
    setSelected("");
    reset((n) => n + 1);
  };
  const compose = (data: Partial<WorkDraft>) => {
    setActive(true);
    const next = { ...blankDraft(), ...data };
    if (hasDraft(draft.current)) setIncoming(next);
    else replace(next);
  };
  return {
    shown,
    open: setActive,
    current,
    select: setSelected,
    runs,
    accept,
    forget,
    refresh,
    problem,
    draft,
    generation,
    compose,
    replace,
    incoming,
    discardIncoming: () => setIncoming(undefined),
    starting,
    setStarting,
  };
}
