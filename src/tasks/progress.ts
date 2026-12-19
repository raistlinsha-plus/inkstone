import { Circle, CircleCheck, CircleDot } from "lucide-react";
import { translate as t } from "../i18n";
import type { TaskStatus } from "../content/tasks";

export const statusKeys = ["open", "active", "done"] as const;

// A shared vocabulary in the list, details, board and timeline. Resolve labels
// at render time because the language can change without a page reload.
export function statusItems() {
  return {
    open: [Circle, t("待开始", "Not started")],
    active: [CircleDot, t("进行中", "In progress")],
    done: [CircleCheck, t("已完成", "Completed")],
  } as const satisfies Record<TaskStatus, readonly [typeof Circle, string]>;
}
