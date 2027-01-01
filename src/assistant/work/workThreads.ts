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
  if (run.outcome !== "unverified" || run.external || run.items.length)
    return false;
  if (
    run.error.includes("旧版没有读取磁盘") ||
    run.log.includes("未能读取本机容量")
  )
    return true;
  const text = run.goal;
  return (
    text.length <= 110 &&
    !/(移动|删除|文件|清理|写入|复制|打开|命令|脚本|报告|保存|导出|上传|发送|整理|move|delete|write|file|clean|report|script|copy)/i.test(
      text,
    ) &&
    /(磁盘|硬盘|硬碟|存储空间|本机|电脑|disk|volume|storage)/i.test(text) &&
    /(容量|空间|多大|剩余|还剩|可用|space|capacity|usage|free|storage)/i.test(
      text,
    )
  );
}
