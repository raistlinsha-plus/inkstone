import { invoke } from "../platform/ipc";
import { readLayoutSetting, writeLayoutSetting } from "../platform/layout";

export interface DeskRef {
  kind: "document" | "conversation";
  id: string;
}
export interface DeskGroup {
  id: string;
  name: string;
  items: DeskRef[];
  active: DeskRef | null;
}
export interface DeskEntry {
  item: DeskRef;
  title: string;
  path?: string | null;
}
export interface DeskState {
  revision: number;
  groups: DeskGroup[];
  entries: DeskEntry[];
  readOnly: boolean;
  choices: DeskEntry[];
}
export const deskKey = (item: DeskRef) => item.kind + ":" + item.id;
export const sameRef = (item: DeskRef, other?: DeskRef | null) =>
  item.kind === other?.kind && item.id === other.id;
export const loadDesks = (projectId: string, query?: string) =>
  invoke("desk_groups", { projectId, query });
export const saveDesks = (
  projectId: string,
  revision: number,
  groups: DeskGroup[],
) => invoke("desk_update", { projectId, revision, groups });
const enabledKey = "inkstone:desk-groups-experiment";
export const deskEnabled = () => readLayoutSetting(enabledKey) === "1";
export const enableDesk = (enabled: boolean) =>
  writeLayoutSetting(enabledKey, enabled ? "1" : "0");

export function toggleItem(group: DeskGroup, item: DeskRef): DeskGroup {
  const exists = group.items.some((other) => sameRef(item, other));
  const items = exists
    ? group.items.filter((other) => !sameRef(item, other))
    : [...group.items, item];
  // An intentional removal clears the active choice. An unavailable item
  // stays active until the user picks a different member.
  const active = sameRef(item, group.active)
    ? null
    : group.items.length === 0
      ? item
      : group.active;
  return { ...group, items, active };
}
export function orderItem(
  group: DeskGroup,
  from: number,
  to: number,
): DeskGroup {
  const items = group.items.slice();
  if (!items[from] || !items[to]) return group;
  items.splice(to, 0, ...items.splice(from, 1));
  return { ...group, items };
}
