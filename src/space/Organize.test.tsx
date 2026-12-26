// @vitest-environment jsdom
import {
  render,
  fireEvent,
  screen,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { afterEach, test, vi, expect } from "vitest";
import Organize from "./Organize";
import {
  defaults,
  refreshedSelection,
  toggle,
  type Job,
  type Fact,
} from "./organizeApi";
import type { LibraryDocument } from "../library";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const doc = {
  id: "a",
  projectId: "s",
  status: "ready",
  title: "往来记录",
  path: "a.md",
} as LibraryDocument;
const docs = [
  doc,
  { ...doc, id: "b", title: "第二份", path: "b.md" },
  { ...doc, id: "c", title: "禁止跨空间", projectId: "t" },
];
const a = {
  id: "name",
  subject: "北岸",
  field: "负责人",
  doc: "a",
  risk: "",
  method: "local",
  line: 1,
  value: "许青",
  quote: "负责人许青",
} as Fact;
const facts = [
  a,
  {
    ...a,
    id: "money",
    field: "预算",
    risk: "money",
    value: "1200元",
    quote: "预算1200元",
  },
  { ...a, id: "maybe", risk: "uncertain", value: "或许" },
  { ...a, id: "model", method: "model", risk: "model", value: "李四" },
];
const status = {
  model: "model-1",
  host: "https://example.test",
  watching: false,
  paused: false,
  token: "current",
  busy: false,
  applied: false,
  docs: [],
  goals: ["fields", "graph", "wiki"],
} as unknown as Job;
const preview = {
  ...status,
  token: "consent",
  docs: [{ ...doc, text: "秘密摘录", hash: "hash", partial: true }],
};
const job = {
  ...preview,
  token: "draft",
  result: {
    facts,
    topics: [{ id: "wiki1", title: "计划", summary: "摘要", sections: [] }],
    warnings: [],
  },
};
const renderPanel = (initial?: string[]) =>
  render(
    <Organize
      project="s"
      documents={docs}
      initial={initial}
      busy={false}
      open={vi.fn()}
      ask={vi.fn()}
    />,
  );
const click = async (name: RegExp | string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
test("preview freezes a scoped payload, model requests require a second decision", async () => {
  invoke
    .mockResolvedValueOnce(status)
    .mockResolvedValueOnce({ ...preview, remote: true, limit: 1 })
    .mockResolvedValueOnce({ ...job, remote: true, limit: 1 });
  renderPanel(["a"]);
  await click("模型辅助");
  expect(screen.queryByText("禁止跨空间")).toBeNull();
  await click("预览整理范围");
  await screen.findByText(/秘密摘录/);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke.mock.calls[1][1].request).toMatchObject({
    ids: ["a"],
    project: "s",
    watch: false,
    remote: true,
    action: "preview",
    limit: 1,
  });
  await click("确认发送并整理");
  await screen.findByText("核对金额");
  expect(invoke.mock.calls[2][1].request).toEqual({
    ...invoke.mock.calls[1][1].request,
    action: "run",
    token: "consent",
  });
});
test("low-risk defaults, manual money confirmation, undo and skip ambiguous claims", async () => {
  invoke
    .mockResolvedValueOnce(job)
    .mockResolvedValueOnce({
      ...job,
      token: "applied",
      applied: true,
      canUndo: true,
      selected: ["name", "money", "wiki1"],
    })
    .mockResolvedValueOnce(job);
  renderPanel();
  const money = (await screen.findByRole("checkbox", {
    name: /预算/,
  })) as HTMLInputElement;
  expect(money.checked).toBe(false);
  expect(
    (screen.getByRole("checkbox", { name: /或许/ }) as HTMLInputElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(money);
  await click(/确认保存/);
  await click("撤销本批保存");
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke.mock.calls[1][1].request).toEqual({
    project: "s",
    action: "apply",
    token: "draft",
    selected: ["name", "wiki1", "money"],
  });
  await click("确认撤销");
  await waitFor(() =>
    expect(invoke.mock.calls[2][1].request).toEqual({
      project: "s",
      action: "undo",
      token: "applied",
    }),
  );
});
test("allows only one value per field per note, never preselects model proposals", () => {
  expect(defaults(job)).toEqual(["name", "wiki1"]);
  expect(toggle(job, defaults(job), "model")).toEqual(["wiki1", "model"]);
  expect(defaults({ ...job, stale: true })).toEqual([]);
});
test("continuous drafts never enable model requests, and changing scope discards consent", async () => {
  invoke.mockResolvedValueOnce(status).mockResolvedValueOnce(preview);
  renderPanel(["a"]);
  fireEvent.click(await screen.findByLabelText("改稿时更新本机草稿"));
  await click("预览整理范围");
  expect(invoke.mock.calls[1][1].request).toMatchObject({
    watch: true,
    remote: false,
  });
  await click("调整范围");
  expect(screen.queryByText("秘密摘录")).toBeNull();
  await click("模型辅助");
  await click("仅本机");
  expect(
    (screen.getByLabelText("改稿时更新本机草稿") as HTMLInputElement).checked,
  ).toBe(false);
});

test("merge aliases with existing columns, recheck collisions, preserve graph labels", async () => {
  const extra = { ...a, id: "extra", field: "联系人", value: "周红" };
  const batch = {
    ...job,
    columns: ["姓名"],
    result: { ...job.result, facts: [a, extra] },
  };
  invoke.mockResolvedValueOnce(batch).mockResolvedValueOnce({
    ...batch,
    applied: true,
    selected: ["extra", "wiki1"],
    aliases: { 联系人: "姓名", 负责人: "姓名" },
  });
  renderPanel();
  fireEvent.click(await screen.findByText(/调整属性表列名/));
  const input = screen.getByLabelText("联系人") as HTMLInputElement;
  expect(input.list?.options[0].value).toBe("姓名");
  fireEvent.change(input, { target: { value: "<姓名>" } });
  expect(
    (screen.getByRole("button", { name: "确认保存" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await click("恢复原名 联系人");
  expect(input.value).toBe("联系人");
  fireEvent.change(input, { target: { value: "  姓名 " } });
  fireEvent.change(screen.getByLabelText("负责人"), {
    target: { value: "姓名" },
  });
  const box = screen.getByRole("checkbox", {
    name: /周红/,
  }) as HTMLInputElement;
  expect(box.checked).toBe(false);
  fireEvent.click(box);
  await click(/知识图谱/);
  expect(screen.getByText("联系人")).toBeDefined();
  await click("确认保存");
  await screen.findByText("已保存到本空间");
  expect(invoke.mock.calls[1][1].request).toMatchObject({
    action: "apply",
    selected: ["wiki1", "extra"],
    aliases: { 联系人: "姓名", 负责人: "姓名" },
  });
});
test("refresh keeps previously declined and previously saved results unselected", async () => {
  const updated = {
    ...job,
    carry: ["name"],
    prior: ["wiki1"],
    changed: ["a"],
    notes: ["changed", "graphSkipped"],
  };
  expect(defaults(updated)).toEqual([]);
  invoke.mockResolvedValueOnce(updated);
  renderPanel();
  await screen.findByText("原文有变，草稿已更新，请重新核对。");
  expect(screen.getByText(/变动的笔记/)).toBeDefined();
  expect(screen.getByText(/上次已选/)).toBeDefined();
  expect(
    (screen.getByRole("button", { name: "确认保存" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /许青/ }));
  expect(
    (screen.getByRole("button", { name: "确认保存" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});
test("field names match case-insensitively within the same source only", () => {
  const b = { ...a, id: "second", field: "owner" };
  const withCase = {
    ...job,
    result: {
      ...job.result,
      facts: [{ ...a, field: "Owner" }, b, { ...b, doc: "b", id: "other" }],
    },
  };
  expect(defaults(withCase)).toEqual(["other", "wiki1"]);
  expect(toggle(withCase, ["name", "other"], b.id)).toEqual([
    "other",
    "second",
  ]);
});

test("new imports require explicit local opt-in at preview, run and review", async () => {
  const local = {
    ...job,
    watching: true,
    includeImports: true,
    notes: ["importLimit"],
  };
  invoke
    .mockResolvedValueOnce(status)
    .mockResolvedValueOnce({ ...preview, watching: true, includeImports: true })
    .mockResolvedValueOnce(local);
  renderPanel(["a"]);
  const watch = await screen.findByLabelText("改稿时更新本机草稿");
  expect(screen.queryByLabelText(/也接收/)).toBeNull();
  fireEvent.click(watch);
  const include = screen.getByLabelText(/也接收/) as HTMLInputElement;
  expect(include.checked).toBe(false);
  fireEvent.click(include);
  await click("预览整理范围");
  await screen.findByText(/也接收此空间/);
  await click("开始整理");
  await screen.findByText(/本批已达/);
  expect(screen.getByText(/也接收此空间/)).toBeDefined();
  for (const i of [1, 2])
    expect(invoke.mock.calls[i][1].request).toMatchObject({
      watch: true,
      includeImports: true,
      remote: false,
    });
});
test("switching to a model revokes permission to include new imports", async () => {
  invoke
    .mockResolvedValueOnce(status)
    .mockResolvedValueOnce({ ...preview, remote: true });
  renderPanel(["a"]);
  fireEvent.click(await screen.findByLabelText("改稿时更新本机草稿"));
  fireEvent.click(screen.getByLabelText(/也接收/));
  await click("模型辅助");
  expect(screen.queryByLabelText(/也接收/)).toBeNull();
  await click("预览整理范围");
  expect(invoke.mock.calls[1][1].request).toMatchObject({
    watch: false,
    includeImports: false,
    remote: true,
  });
});

test("the final preview distinguishes matching titles by local path", async () => {
  const same = [doc, { ...doc, id: "b", path: "other/a.md" }];
  invoke.mockResolvedValueOnce(status).mockResolvedValueOnce({
    ...preview,
    docs: same.map((d) => ({ ...d, text: "内容", hash: d.id, partial: false })),
  });
  render(
    <Organize
      project="s"
      documents={same}
      initial={["a", "b"]}
      busy={false}
      open={vi.fn()}
    />,
  );
  await click("预览整理范围");
  await screen.findByText(/原文预览/);
  const rows = document.querySelectorAll(".org-source summary");
  expect(rows[0].textContent).toContain("a.md");
  expect(rows[1].textContent).toContain("other/a.md");
});
test("a background refresh keeps explicit choices but never escalates new risks", () => {
  const prev = { ...job, watching: true };
  const next = {
    ...prev,
    result: {
      ...prev.result,
      facts: [...facts, { ...a, id: "new", doc: "b" }],
    },
  };
  const retained = refreshedSelection(prev, next, ["money"], { 预算: "经费" });
  expect(retained.sort()).toEqual(["money", "new"]);
  const updated = {
    ...next,
    result: {
      ...next.result,
      facts: next.result.facts.map((f) =>
        f.id === "money" ? { ...f, risk: "ambiguous" } : f,
      ),
    },
  };
  expect(refreshedSelection(prev, updated, retained, {})).toEqual(["new"]);
});
test("space queue confirms the full estimate, keeps control of each batch and displays per-source review", async () => {
  const queue = {
    size: 22,
    scanned: 22,
    total: 22,
    pending: 22,
    reviewed: 0,
    paused: false,
    scanning: false,
    failed: [],
    active: false,
    used: 0,
    budget: 2,
    price: 0.25,
  };
  invoke
    .mockResolvedValueOnce(status)
    .mockResolvedValueOnce({
      token: "check",
      size: 22,
      sample: 20,
      facts: 5,
      relations: 3,
      topics: 4,
      review: 1,
    })
    .mockResolvedValueOnce({ ...status, token: "queue", queue })
    .mockResolvedValueOnce({
      ...status,
      token: "paused",
      queue: { ...queue, paused: true },
    })
    .mockResolvedValueOnce({ ...status, token: "resume", queue })
    .mockResolvedValueOnce({
      ...job,
      token: "first",
      queue: { ...queue, active: true },
      result: { ...job.result, facts: [{ ...a, risk: "separate" }] },
    });
  const files = Array.from({ length: 22 }, (_, i) => ({
    ...doc,
    id: String(i),
    title: String(i),
    path: i + ".md",
  }));
  render(
    <Organize
      project="s"
      documents={[...files, docs[2]]}
      busy={false}
      open={vi.fn()}
    />,
  );
  await click(/整个空间/);
  fireEvent.change(screen.getByLabelText(/全程模型请求上限/), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText(/单次费用估值/), {
    target: { value: "0.25" },
  });
  await click("预估工作量");
  await screen.findByText(/建议优先整理/);
  const req = invoke.mock.calls[1][1].request;
  expect(req).toMatchObject({
    action: "queueEstimate",
    remote: false,
    limit: 2,
    price: 0.25,
  });
  expect(req.ids).toEqual(files.map((f) => f.id));
  await click("启动队列");
  expect(invoke.mock.calls[2][1].request).toEqual({
    ...req,
    token: "check",
    action: "queueStart",
  });
  await click("暂停队列");
  await click("继续队列");
  await click(/核对下一批/);
  const box = (await screen.findByRole("checkbox", {
    name: /许青/,
  })) as HTMLInputElement;
  expect(box.checked).toBe(false);
  expect(box.disabled).toBe(false);
  expect(screen.getByText(/按来源分开保存/)).toBeDefined();
  expect(invoke.mock.calls[5][1].request).toMatchObject({
    action: "queueNext",
    token: "resume",
  });
});

test("queue separates unread, skipped and saved, and keeps undo when next batch is cancelled",async()=>{
  const {QueuePanel}=await import("./OrganizeQueue");
  const run=vi.fn();
  render(<QueuePanel job={{...job,canUndo:true,queue:{
    size:21,scanned:21,total:21,pending:1,reviewed:19,skipped:2,paused:false,scanning:false,failed:["bad"],active:false,used:0,budget:0,price:0,watch:true,imports:false
  }}} busy={false} title={id=>id} run={run} model={vi.fn()} />);
  expect(screen.getByText(/已保存批次覆盖 17/)).toBeTruthy();
  expect(screen.getByText(/未能读取 1/)).toBeTruthy();
  await click(/核对下一批/);
  await click("取消");
  expect(run).not.toHaveBeenCalled();
  await click(/核对下一批/);
  await click("结束上批撤销并继续");
  expect(run).toHaveBeenCalledWith("queueNext");
});
