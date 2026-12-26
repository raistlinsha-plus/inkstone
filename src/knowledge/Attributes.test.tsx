// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { setLanguagePreference } from "../i18n";
import type { LibraryDocument } from "../library";
import Attributes from "./Attributes";
import { schema, type Field, type Sheet } from "./attributeModel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const doc: LibraryDocument = {
  id: "doc",
  title: "计划.md",
  path: "计划.md",
  status: "ready",
  projectId: "A",
  source: "managed",
  updated: 1,
  opened: 1,
};
const fields: Field[] = [
  { id: "lead", name: "负责人", kind: "entity", hint: "", options: "" },
];
function fixture() {
  const value: Sheet = {
    fields,
    rows: {
      doc: {
        hash: "new",
        schema: schema(fields),
        partial: false,
        cells: {
          lead: {
            accepted: "旧负责人",
            locked: true,
            hash: "old",
            origin: "local",
            entity: "old-person",
            hits: [{ value: "旧负责人", line: 1, field: "lead" }],
          },
        },
      },
    },
  };
  const state = { value, hash: "new", error: "", writes: 0 };
  vi.mocked(invoke).mockImplementation(async (command, args: any) => {
    if (args.projectId !== "A") throw Error("wrong space");
    if (command === "attribute_sheet") {
      if (args.value) {
        state.writes++;
        state.value = args.value;
      }
      return { revision: "1", value: state.value };
    }
    if (command === "attribute_source") {
      if (state.error) throw Error(state.error);
      return { hash: state.hash, text: "负责人：新负责人", partial: false };
    }
    throw Error(String(command));
  });
  return state;
}
const setup = (initial: string[] = []) =>
  render(
    <Attributes
      docs={[doc]}
      projectId="A"
      onOpen={vi.fn()}
      onClose={vi.fn()}
      initial={initial}
    />,
  );
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => {
  vi.mocked(invoke).mockReset();
  setLanguagePreference("zh-CN");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("failed reads offer a retry without inviting the user to populate a blank table", async () => {
  const state = fixture();
  vi.mocked(invoke).mockRejectedValueOnce("临时锁定");
  setup();
  await screen.findByText("临时锁定");
  expect(screen.queryByText("自定义属性")).toBeNull();
  const close = screen.getByRole("button", { name: "关闭" });
  const retry = screen.getByRole("button", { name: "重新加载" });
  retry.focus();
  fireEvent.click(retry);
  await screen.findByText("来源已更新");
  expect(document.activeElement).toBe(close);
  expect(screen.getByRole("button", { name: "关闭" })).toBe(close);
  expect(state.writes).toBe(0);
});
test("opening a selection bypasses saved filters for this visit only", async () => {
  const state = fixture();
  const view = { query: "其他文档", filter: "pending", sort: "lead" };
  state.value.view = { ...view };
  delete state.value.rows.doc;
  const visit = setup([doc.id]);
  const button = await screen.findByRole("button", { name: /提取 · 1/ });
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "关闭" }),
  );
  expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("");
  expect(screen.getByLabelText<HTMLSelectElement>("筛选").value).toBe("");
  fireEvent.click(button);
  expect(document.querySelector('[data-workspace-busy="true"]')).toBeTruthy();
  await waitFor(() => expect(state.writes).toBe(1));
  expect(document.querySelector('[data-workspace-busy="true"]')).toBeNull();
  expect(state.value.rows.doc.cells.lead.hits[0].value).toBe("新负责人");
  expect(state.value.view).toEqual(view);
  visit.unmount();
  setup();
  await screen.findByText("未找到符合条件的文档");
  expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe(
    view.query,
  );
  expect(screen.getByLabelText<HTMLSelectElement>("筛选").value).toBe(
    view.filter,
  );
});
test.each(["changed", "revoked"])(
  "copy removes a %s source from the table and the open cell",
  async (mode) => {
    const state = fixture();
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    state.hash = "old";
    setup();
    await screen.findByText("旧负责人");
    click(/计划 · 负责人/);
    await screen.findByLabelText("核对值");
    if (mode === "changed") state.hash = "new";
    else state.error = "不再允许读取";
    click("JSON");
    await screen.findByText(mode === "changed" ? "来源已更新" : "不可用");
    expect(screen.queryByText("旧负责人")).toBeNull();
    expect(screen.queryByLabelText("核对值")).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
    expect(state.writes).toBe(0);
  },
);
test.each(["changed", "revoked"])(
  "bulk review stops and removes a %s source without locking it",
  async (mode) => {
    const state = fixture();
    const row = state.value.rows.doc;
    row.hash = state.hash = "old";
    delete row.cells.lead.accepted;
    delete row.cells.lead.entity;
    row.cells.lead.locked = false;
    setup();
    await screen.findByText("旧负责人");
    click(/批量核对 · 1/);
    if (mode === "changed") state.hash = "new";
    else state.error = "不再允许读取";
    click("确认并锁定");
    await screen.findByText(mode === "changed" ? "来源已更新" : "不可用");
    expect(screen.queryByRole("dialog", { name: "核对本地候选" })).toBeNull();
    expect(screen.queryByText("旧负责人")).toBeNull();
    expect(screen.queryByRole("button", { name: /批量核对/ })).toBeNull();
    expect(state.writes).toBe(0);
  },
);
test("stale locked cells stay out of search, accessibility hints and the confirmation draft", async () => {
  const state = fixture();
  setup();
  const old = await screen.findByRole("button", {
    name: "计划 · 负责人 · 来源已更新",
  });
  expect(old.title).toBe("来源已更新");
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "旧负责人" } });
  expect(screen.getByText("未找到符合条件的文档")).toBeTruthy();
  fireEvent.change(search, { target: { value: "" } });
  click(/计划 · 负责人/);
  const input = (await screen.findByLabelText("核对值")) as HTMLInputElement;
  expect(input.value).toBe("");
  expect(screen.queryByText("保持原关联")).toBeNull();
  expect(
    (screen.getByRole("button", { name: "确认并锁定" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(input, { target: { value: "新负责人" } });
  click("确认并锁定");
  await waitFor(() => expect(state.writes).toBe(1));
  const c = state.value.rows.doc.cells.lead;
  expect(c.accepted).toBe("新负责人");
  expect(c.entity).toBeUndefined();
  expect(c.hits).toEqual([]);
});
test("an old lock does not bring back stale source lines when unlocked", async () => {
  const state = fixture();
  setup();
  await screen.findByText("来源已更新");
  click(/计划 · 负责人/);
  await screen.findByLabelText("核对值");
  click("解锁重提");
  await waitFor(() => expect(state.writes).toBe(1));
  expect(state.value.rows.doc.cells.lead.hits).toEqual([]);
  fireEvent.change(screen.getByLabelText("筛选"), {
    target: { value: "changed" },
  });
  click(/提取 · 1/);
  await waitFor(() => expect(state.writes).toBe(2));
  expect(state.value.rows.doc.cells.lead.hits[0].value).toBe("新负责人");
});
test("a revoked read during confirmation removes stale text and leaves the sheet unchanged", async () => {
  const state = fixture();
  state.hash = "old";
  setup();
  await screen.findByText("旧负责人");
  click(/计划 · 负责人/);
  await screen.findByLabelText("核对值");
  state.error = "不再允许读取";
  click("确认并锁定");
  await screen.findByText("不可用");
  expect(screen.queryByLabelText("核对值")).toBeNull();
  expect(screen.queryByText("旧负责人")).toBeNull();
  expect(state.writes).toBe(0);
});

test("restoring model candidates excludes uncertain sends, newly inaccessible notes and stale rows", async () => {
  const state = fixture();
  state.value.rows = {};
  const second = { ...doc, id: "second", title: "另一篇.md" };
  const previous = vi.mocked(invoke).getMockImplementation()!;
  const item = {
    hash: "new",
    schema: schema(fields),
    partial: false,
    cells: {
      lead: {
        hash: "new",
        origin: "ai",
        hits: [{ value: "新负责人", field: "lead", line: 1 }],
      },
    },
  };
  vi.mocked(invoke).mockImplementation(async (name, args: any) => {
    if (name === "extraction_session") {
      if (args.request.action === "review")
        return {
          token: "task",
          remote: true,
          hidden: 1,
          conflict: false,
          items: [
            { id: "doc", state: "ready" },
            { id: "second", state: "unknown" },
            { id: "third", state: "changed" },
          ],
        };
      if (args.request.action === "reuse") {
        expect(args.request.doc).toBe("doc");
        return item;
      }
      if (args.request.action === "clear") return null;
      throw Error("unexpected send");
    }
    if (name === "attribute_sheet" && !args.value)
      return { value: state.value, revision: "1", resumable: true };
    return previous(name, args);
  });
  render(
    <Attributes
      docs={[doc, second]}
      projectId="A"
      initial={[]}
      onOpen={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await screen.findByText(/发送结果未知 1/);
  click("恢复已完成项");
  await screen.findByText("新负责人");
  expect(state.value.rows).toEqual({ doc: item });
  expect(
    vi.mocked(invoke).mock.calls.some(([name]) => name === "attribute_extract"),
  ).toBe(false);
  expect(screen.queryByText("恢复已完成项")).toBeNull();
});
test("the map shortcut only passes the selected scope with current, confirmed evidence", async () => {
  const state = fixture();
  state.hash = "old";
  const onMap = vi.fn();
  render(
    <Attributes
      docs={[doc, { ...doc, id: "second", title: "第二篇.md" }]}
      projectId="A"
      initial={["doc"]}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onMap={onMap}
    />,
  );
  await screen.findByText("旧负责人");
  click("映射到图谱");
  expect(onMap).toHaveBeenCalledWith(["doc"]);
});

test("relation view opens an unlinked confirmed value without writing it",async()=>{
  const state=fixture();
  state.hash="old";
  delete state.value.rows.doc.cells.lead.entity;
  setup();
  await screen.findByText("旧负责人");
  click("关系");
  fireEvent.click(await screen.findByText(/已确认但未关联的值/));
  click(/补充关联/);
  await screen.findByLabelText("核对值");
  expect(state.writes).toBe(0);
});
