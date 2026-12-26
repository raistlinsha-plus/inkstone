// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import DeskGroups from "./shell/DeskGroups";
import {
  enableDesk,
  type DeskGroup,
  type DeskState,
  type DeskRef,
} from "./space/deskGroups";
import { setLanguagePreference } from "./i18n";

const native = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: native }));
const doc = (id: string, projectId = "a") => ({
  id,
  projectId,
  title: id + ".md",
  path: "docs/" + id + ".md",
  source: "",
  updated: 1,
  opened: 0,
  status: "ready" as const,
});
const library = {
  projects: [{ id: "a", title: "练习" }],
  documents: [doc("plan"), doc("route.board"), doc("outside", "b")],
  pendingImports: [],
};
const note: DeskRef = { kind: "document", id: "plan" };
const chat: DeskRef = { kind: "conversation", id: "chat" };
const group: DeskGroup = {
  id: "first",
  name: "行程",
  items: [note, chat],
  active: note,
};
const entries = [
  { item: note, title: "plan.md", path: "docs/plan.md" },
  { item: chat, title: "讨论", path: null },
];
const state = (): DeskState => ({
  revision: 1,
  entries,
  groups: [group],
  readOnly: false,
  choices: [entries[1]],
});
const mount = (onOpen = vi.fn().mockResolvedValue(true)) => {
  const onClose = vi.fn();
  render(
    <DeskGroups
      project="a"
      library={library}
      onBack={vi.fn()}
      onClose={onClose}
      onOpen={onOpen}
    />,
  );
  return { onOpen, onClose };
};
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
beforeEach(() => {
  setLanguagePreference("zh-CN");
  let data = state();
  native.mockReset().mockImplementation(async (cmd, args) => {
    if (cmd === "desk_update") {
      data = { ...data, groups: args.groups, revision: data.revision + 1 };
      return data;
    }
    if (cmd === "desk_groups") return data;
    throw Error(cmd);
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});
test("disabled experiments keep saved groups readable without writes; chat opens the live branch", async () => {
  const { onOpen, onClose } = mount();
  await click("讨论");
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onOpen).toHaveBeenCalledWith(
    { kind: "history", general: false, id: "chat" },
    "a",
  );
  expect(native.mock.calls.every(([cmd]) => cmd === "desk_groups")).toBe(true);
  expect(screen.queryByText("新建案头")).toBeNull();
});
test("explicit opt-in stores only ordered IDs and an active reference", async () => {
  mount();
  fireEvent.click(await screen.findByLabelText("启用案头实验"));
  await click("新建案头");
  expect(screen.queryByText("outside.md")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "plan.md" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "route.board.md" }));
  await click("上移 route.board.md");
  await click("已存会话");
  fireEvent.click(await screen.findByRole("checkbox", { name: "讨论" }));
  await click("保存案头");
  await screen.findByText("案头已保存");
  const sent = native.mock.calls.find(([cmd]) => cmd === "desk_update")?.[1];
  expect(sent).toEqual({
    projectId: "a",
    revision: 1,
    groups: [
      {
        id: expect.any(String),
        name: "route.board.md",
        items: [{ kind: "document", id: "route.board" }, note, chat],
        active: note,
      },
      group,
    ],
  });
});
test("dissolving removes only the group and offers undo with the new revision", async () => {
  enableDesk(true);
  mount();
  await click("解散");
  await click("确认解散");
  await click("撤销");
  await screen.findByRole("button", { name: "讨论" });
  expect(
    native.mock.calls
      .filter(([cmd]) => cmd === "desk_update")
      .map(([, args]) => args),
  ).toEqual([
    { projectId: "a", revision: 1, groups: [] },
    { projectId: "a", revision: 2, groups: [group] },
  ]);
});
test("a deleted item is never opened via a stale cached path", async () => {
  const { onOpen } = mount();
  await screen.findByRole("button", { name: "plan.md" });
  native.mockResolvedValueOnce({ ...state(), entries: entries.slice(1) });
  await click("plan.md");
  await screen.findByText("上次的活动项不可用，请选择其他资料。");
  expect(onOpen).not.toHaveBeenCalled();
});
test("cancelled navigation does not change the active member", async () => {
  enableDesk(true);
  const { onClose } = mount(vi.fn().mockResolvedValue(false));
  await click("讨论");
  await screen.findByText("未打开资料，当前项未变。");
  expect(onClose).not.toHaveBeenCalled();
  expect(native.mock.calls.some(([cmd]) => cmd === "desk_update")).toBe(false);
});
test("conflicting edits retain the draft and a copy uses the newly loaded revision", async () => {
  enableDesk(true);
  mount();
  await click("添加与整理");
  fireEvent.change(screen.getByLabelText("案头名称"), {
    target: { value: "副本" },
  });
  native.mockRejectedValueOnce("revision changed");
  await click("保存案头");
  await screen.findByText("revision changed");
  expect(screen.getByDisplayValue("副本")).toBeTruthy();
  const other = { ...group, name: "别处修改" };
  native.mockResolvedValueOnce({ ...state(), revision: 3, groups: [other] });
  await click("另存副本");
  await screen.findByText("案头已保存");
  expect(native).toHaveBeenLastCalledWith("desk_update", {
    projectId: "a",
    revision: 3,
    groups: [{ ...group, name: "副本", id: expect.any(String) }, other],
  });
});
test("a verified document target carries both its path and stable ID", async () => {
  const { onOpen, onClose } = mount();
  await click("plan.md");
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onOpen).toHaveBeenCalledWith(
    { kind: "file", path: "docs/plan.md", documentId: "plan" },
    "a",
  );
});
test("a newly archived space immediately becomes read only", async () => {
  native.mockResolvedValue({ ...state(), readOnly: true });
  enableDesk(true);
  mount();
  await screen.findByText("空间已归档，仅可查看。");
  expect(screen.queryByRole("button", { name: "添加与整理" })).toBeNull();
  expect(
    (screen.getByRole("button", { name: "讨论" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});
