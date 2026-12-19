import type { MarkdownNode } from "./blocks";
import { validDate } from "./calendar";

/** Inclusive local days. Keep this separate from the strict v1 checkbox JSON:
 *  older clients still edit that checkbox without losing the plan. */
export type TaskPlan = { start: string; end: string };
export const planPrefix = "<!--inkstone-plan:v1 ";

export function validTaskPlan(plan: TaskPlan) {
  return (
    validDate(plan.start) &&
    validDate(plan.end) &&
    plan.start <= plan.end &&
    plan.end < "9999-12-31"
  );
}

export function planRecords(tree: MarkdownNode) {
  const records = new Map<string, { nodes: MarkdownNode[]; plan?: TaskPlan }>();
  for (const node of tree.children ?? []) {
    if (
      node.type !== "html" ||
      !node.value?.startsWith(planPrefix) ||
      node.position.start.line !== node.position.end.line
    )
      continue;
    const value = node.value.trimEnd();
    const id = value.slice(planPrefix.length).split(/\s/)[0].toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(id)) continue;
    const record = records.get(id);
    if (record) {
      record.nodes.push(node);
      delete record.plan;
      continue;
    }
    const match = /^<!--inkstone-plan:v1 [0-9a-f-]{36} (\S+) (\S+)-->$/i.exec(
      value,
    );
    const plan = match ? { start: match[1], end: match[2] } : undefined;
    records.set(id, {
      nodes: [node],
      plan: plan && validTaskPlan(plan) ? plan : undefined,
    });
  }
  return records;
}
