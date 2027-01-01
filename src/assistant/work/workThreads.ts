import { translate as t } from "../../i18n";
import type { Run } from "./api";

export const threadId = (run: Run) => run.threadId || run.id;
export const processing = (run?: Run) =>
  run?.status === "running" || run?.status === "applying";

export function outcomeLabel(run: Run) {
  return (
    run.outcome &&
    {
      answered: t("已回答", "Answered"),
      verified: t("已核实", "Verified"),
      executed: t("已执行", "Applied"),
      partial: t("部分完成", "Partially done"),
      unverified: t("未核实", "Unverified"),
      stopped: t("已停止", "Stopped"),
    }[run.outcome]
  );
}

export function groupTurns(runs: Run[]) {
  const groups = new Map<string, Run[]>();
  for (const run of runs) {
    const id = threadId(run);
    const group = groups.get(id);
    if (group) group.push(run);
    else groups.set(id, [run]);
  }
  // An update to an earlier receipt must not make it the next parent.
  for (const group of groups.values()) {
    group.sort(
      (a, b) =>
        a.created - b.created ||
        (a.parentId === b.id ? 1 : b.parentId === a.id ? -1 : 0),
    );
  }
  return groups;
}

export type QueuedGoal = {
  after: string;
  goal: string;
  readOnly: boolean;
  destination: string;
};

// Retry only a simple measurement. A failed request to move or clean files
// must never be replayed by the one-click disk action.
export function retryStorage(run: Run) {
  return (
    !!run.canRetryStorage &&
    !run.external &&
    !run.computerAction &&
    !run.items.length
  );
}
