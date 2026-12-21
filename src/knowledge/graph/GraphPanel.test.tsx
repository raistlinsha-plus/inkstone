// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { setLanguagePreference } from "../../i18n";
import type { LibraryDocument } from "../../library";
import GraphPanel from "./GraphPanel";
import { normalizeValue } from "./Manual";
import {
  combine,
  merge,
  review,
  conflicts,
  removeSource,
  type Graph,
  type Fact,
  type Proposal,
  type Entity,
} from "./model";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const note: LibraryDocument = {
  id: "doc1",
  projectId: "A",
  status: "ready",
  title: "试验.md",
  path: "试验.md",
  updated: 1,
  opened: 1,
  source: "managed",
};
const input = {
  doc: note.id,
  title: note.title,
  hash: "sha",
  target: "target",
  text: "# 项目：砚台\n负责人：许青\n进度：试用",
  partial: false,
  model: "fake-model",
  host: "https://example.invalid",
};
const subject: Entity = {
  name: "砚台",
  id: "project",
  kind: "项目",
  aliases: [],
};
const person: Entity = {
  name: "许青",
  id: "person",
  kind: "人物",
  aliases: [],
};
const edge: Fact = {
  id: "relation",
  subject: subject.id,
  object: person.id,
  predicate: "owner",
  value: "",
  date: "",
  doc: note.id,
  hash: input.hash,
  line: 2,
  quote: "负责人：许青",
  status: "pending",
  method: "local",
};
const scalar: Fact = {
  ...edge,
  id: "progress",
  predicate: "stage",
  object: "",
  value: "试用",
  line: 3,
  quote: "进度：试用",
};
const p: Proposal = {
  entities: [subject, person],
  facts: [edge, scalar],
  partial: false,
};
const empty: Graph = {
  enabled: false,
  sources: [],
  entities: [],
  facts: [],
  schema: {
    types: ["项目", "人物"],
    fields: [
      {
        id: "owner",
        name: "负责人",
        kind: "relation",
        from: "项目",
        to: "人物",
        many: false,
        unit: "",
        inverse: "负责",
        hint: "",
      },
      {
        id: "stage",
        name: "进度",
        kind: "text",
        from: "项目",
        to: "",
        many: false,
        unit: "",
        inverse: "",
        hint: "",
      },
    ],
  },
};
function mock(graph: Graph = empty) {
  const state = { value: graph, revision: "1", stale: [] as string[] };
  vi.mocked(invoke).mockImplementation(async (name, args: any) => {
    if (args.projectId !== "A") throw Error("wrong project");
    if (name === "graph_sheet") {
      if (args.value) {
        if (args.expected !== state.revision) throw Error("stale write");
        state.revision = String(+state.revision + 1);
        state.value = args.value;
      }
      return { ...state };
    }
    if (name === "graph_source") return input;
    if (name === "graph_extract") {
      expect(args.hash).toBe(input.hash);
      expect(args.target).toBe(input.target);
      return args.local ? p : { ...p, facts: [{ ...scalar, method: "ai" }] };
    }
    if (name === "graph_ask") {
      expect(args.expected).toBe(state.revision);
      return { text: "负责人为许青。", ids: ["relation"] };
    }
    if (name === "attribute_sheet") {
      const cell = {
        locked: true,
        accepted: "试用",
        origin: "local",
        hash: input.hash,
        hits: [{ value: "试用", field: "k", line: 3 }],
      };
      return {
        revision: "1",
        value: {
          fields: [{ id: "k", name: "阶段" }],
          rows: {
            doc1: { hash: input.hash, partial: false, cells: { k: cell } },
          },
        },
      };
    }
    throw Error("Unexpected command " + name);
  });
  return state;
}
function setup(initial: string[] = [], docs: LibraryDocument[] = [note]) {
  const onClose = vi.fn(),
    onOpen = vi.fn();
  const view = render(
    <GraphPanel
      docs={docs}
      title="Demo"
      projectId="A"
      initial={initial}
      onClose={onClose}
      onOpen={onOpen}
    />,
  );
  return { onClose, onOpen, ...view };
}
const button = (name: string | RegExp) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const click = (name: string | RegExp) => fireEvent.click(button(name));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
beforeEach(() => {
  setLanguagePreference("zh-CN");
  vi.mocked(invoke).mockReset();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});
test("from a selected note to reviewed facts, saved graph, query and source", async () => {
  const saved = mock();
  const { onOpen } = setup(["doc1"]);
  await screen.findByText("选择本空间的笔记");
  click(/本地提取/);
  await screen.findByText(/逐条核对原文/);
  expect(saved.value.facts).toEqual([]);
  click(/确认这些本地属性/);
  expect(screen.getByText("负责人：许青")).toBeTruthy();
  click("确认");
  fireEvent.click(screen.getByLabelText("用于空间问答"));
  expect(screen.getByText(/发送给所选模型服务/)).toBeTruthy();
  click("问图谱");
  change("图谱问题", "砚台的负责人是谁？");
  expect(button("查询图谱").disabled).toBe(true);
  click("保存图谱");
  await screen.findByText("已保存到当前空间");
  expect(saved.value.enabled).toBe(true);
  expect(saved.value.facts.map((f) => f.status)).toEqual([
    "accepted",
    "accepted",
  ]);
  click("查询图谱");
  await screen.findByText("负责人为许青。");
  click(/试验.md · 行 2/);
  expect(onOpen).toHaveBeenCalledWith(note);
});
test("remote extraction requires a single-source preview and explicit consent; no model bulk approval", async () => {
  mock();
  const { onClose } = setup(["doc1"]);
  await screen.findByText("选择本空间的笔记");
  click("预览模型提取");
  await screen.findByText(/fake-model/);
  expect(
    vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "graph_extract"),
  ).toBe(false);
  click("确认发送本篇");
  await screen.findByText(/逐条核对原文/);
  expect(vi.mocked(invoke)).toHaveBeenCalledWith(
    "graph_extract",
    expect.objectContaining({
      id: note.id,
      local: false,
      target: input.target,
    }),
  );
  expect(screen.queryByText(/确认这些本地属性/)).toBeNull();
  click("关闭图谱");
  expect(onClose).not.toHaveBeenCalled();
  click("返回编辑");
  click("撤销");
  click("关闭图谱");
  expect(onClose).toHaveBeenCalledOnce();
});
test("failed multi-note scans keep successful items in a draft and select only failures", async () => {
  mock();
  const fn = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((cmd, args: any) =>
    args.id === "excluded"
      ? Promise.reject(Error("blocked note"))
      : fn(cmd, args),
  );
  setup(
    ["doc1", "excluded"],
    [note, { ...note, id: "excluded", title: "hidden.md" }],
  );
  await screen.findByText("选择本空间的笔记");
  click(/本地提取/);
  await screen.findByText(/blocked note/);
  expect(button("保存图谱").disabled).toBe(false);
  expect(button(/本地提取 · 1/)).toBeTruthy();
  const calls = vi.mocked(invoke).mock.calls.length;
  click(/仅重试失败项/);
  await screen.findByText(/blocked note/);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.slice(calls)
      .filter(([cmd]) => cmd === "graph_source")
      .map(([, a]) => a),
  ).toEqual([expect.objectContaining({ id: "excluded" })]);
});
test("closing a pending remote preview does not initiate an extraction", async () => {
  mock();
  setLanguagePreference("en");
  const view = setup(["doc1"]);
  await screen.findByText("Choose notes in this space");
  click("Preview model extraction");
  await screen.findByText(/fake-model/);
  click("Cancel");
  click("Close graph");
  expect(view.onClose).toHaveBeenCalledOnce();
  expect(vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)).toEqual([
    "graph_sheet",
    "graph_source",
  ]);
});
test("adding a custom type, field and entity stores a single reviewed revision", async () => {
  const saved = mock();
  setup();
  await screen.findByText("选择本空间的笔记");
  click("本体定义");
  change("类型名称", "企业");
  click("新建类型");
  click("添加字段");
  change("字段名称", "人数");
  change("值类型", "number");
  change("单位", "人");
  click("应用定义");
  click("主体与关系");
  click("新建主体");
  change("主体类型", "企业");
  change("主体名称", "公司甲");
  click("创建主体");
  click("保存图谱");
  await screen.findByText("已保存到当前空间");
  expect(saved.value.entities[0]).toMatchObject({
    name: "公司甲",
    kind: "企业",
  });
  expect(saved.value.schema.fields.at(-1)).toMatchObject({
    from: "企业",
    kind: "number",
    unit: "人",
    name: "人数",
  });
});
test("a manually mapped property needs an anchored value with the same hash", async () => {
  const saved = mock({ ...empty, entities: [subject] });
  setup();
  await screen.findByText("事实与出处", { exact: false });
  click("添加事实");
  change("字段", "stage");
  change("选择已保存的来源", note.id);
  await screen.findByText("从属性表中映射已核对的值");
  click("从属性表中映射已核对的值");
  await screen.findByText(/阶段 · 试用/);
  click(/阶段 · 试用/);
  click("添加候选");
  click("保存图谱");
  await screen.findByText("已保存到当前空间");
  expect(saved.value.facts[0]).toMatchObject({
    method: "sheet",
    status: "pending",
    line: 3,
    quote: scalar.quote,
  });
  expect(saved.value.sources[0].partial).toBe(true);
});
test("a concurrent modification cannot silently replace saved data", async () => {
  const saved = mock();
  setup();
  await screen.findByText("选择本空间的笔记");
  saved.revision = "external";
  fireEvent.click(screen.getByLabelText("用于空间问答"));
  click("保存图谱");
  await screen.findByText(/stale write/);
  expect(saved.value.enabled).toBe(false);
  expect(button("保存图谱").disabled).toBe(false);
});
test("stop does not commit an incomplete batch", async () => {
  mock();
  let resume!: (value: typeof input) => void;
  const fn = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((cmd, args) =>
    cmd === "graph_source"
      ? new Promise((resolve) => {
          resume = resolve;
        })
      : fn(cmd, args),
  );
  setup(["doc1"]);
  await screen.findByText("选择本空间的笔记");
  click(/本地提取/);
  click("停止提取");
  await act(async () => resume(input));
  await waitFor(() => expect(screen.getByText(/本批次未写入/)).toBeTruthy());
  expect(button("保存图谱").disabled).toBe(true);
});
test("stable identities survive a merge and a repeated scan does not undo decisions", () => {
  const a = combine(empty, input, p);
  const graph = review(
    {
      ...a,
      entities: [...a.entities, { ...person, id: "other", name: "许老师" }],
    },
    new Set(["relation", "progress"]),
    "accepted",
  );
  const joined = merge(graph, "person", "other");
  expect(joined.entities.at(-1)?.aliases).toEqual(["许青"]);
  expect(joined.facts[0].status).toBe("pending");
  expect(joined.facts[0].object).toBe("other");
  const checked = review(joined, new Set(["relation"]), "accepted");
  expect(combine(checked, input, p)).toEqual(checked);
  expect(graph.facts[0].object).toBe("person");
  expect(removeSource(joined, input.doc)).toEqual(empty);
});
test("correction affects only a matching single-valued predicate and date", () => {
  const a = review(combine(empty, input, p), new Set(["progress"]), "accepted");
  const changed = { ...scalar, id: "change", value: "定稿" };
  const g = {
    ...a,
    facts: [
      ...a.facts,
      changed,
      { ...changed, id: "later", date: "2027-05-05" },
    ],
  };
  expect([...conflicts(g)]).toEqual(["progress", "change"]);
  const next = review(g, new Set(["change"]), "accepted", true);
  expect(next.facts.map((f) => f.status)).toEqual([
    "pending",
    "history",
    "accepted",
    "pending",
  ]);
  expect(conflicts(next).size).toBe(0);
});

test("graph source jumps preserve both original revision and line", async () => {
  mock(combine(empty, input, p));
  const open = vi.fn(),
    close = vi.fn(),
    fallback = vi.fn();
  render(
    <GraphPanel
      docs={[note]}
      title="A"
      projectId="A"
      initial={[]}
      onClose={close}
      onOpen={fallback}
      onGraphSource={open}
    />,
  );
  await screen.findByText("负责人：许青");
  click(/试验.md · 行 2/);
  expect(open).toHaveBeenCalledWith({
    documentId: "doc1",
    hash: "sha",
    startLine: 2,
    endLine: 2,
  });
  expect(close).toHaveBeenCalledOnce();
  expect(fallback).not.toHaveBeenCalled();
});
test("template preview does not transfer data or override existing fields", async () => {
  const g = combine(empty, input, p),
    saved = mock(g);
  setup();
  await screen.findByText("负责人：许青");
  click("本体定义");
  fireEvent.click(screen.getByText("复用本体模板"));
  const copy = screen.getByLabelText(
    "当前定义（选中后复制）",
  ) as HTMLTextAreaElement;
  expect(JSON.parse(copy.value)).toEqual(g.schema);
  expect(copy.value).not.toContain("许青");
  change(
    "粘贴模板",
    JSON.stringify({
      types: ["公司"],
      fields: [
        { ...g.schema.fields[1], name: "伪装" },
        {
          ...g.schema.fields[1],
          name: "股本",
          from: "公司",
          id: "capital",
          kind: "number",
          unit: "万元",
        },
      ],
      entities: [{ name: "not included" }],
    }),
  );
  click("预览新增定义");
  expect(button("保存图谱").disabled).toBe(true);
  click("添加到当前本体");
  click("保存图谱");
  await screen.findByText("已保存到当前空间");
  expect(saved.value.schema.fields.map((f) => f.name)).toEqual([
    "负责人",
    "进度",
    "股本",
  ]);
  expect(saved.value.entities).toEqual(g.entities);
  expect(saved.value.facts).toEqual(g.facts);
});
test("manual input enforces declared numeric units and real calendar dates", () => {
  const amount = { id: "registered", kind: "number", unit: "人" },
    day = { id: "day", kind: "date", unit: "" };
  for (const v of ["33", "33人", "33人次"]) {
    expect(normalizeValue(v, amount, "登记人数：" + v)).toBe("33");
  }
  for (const bad of ["133人", "33.3人", "33万人", "33万元", "-33", "33,000"]) {
    expect(normalizeValue("33", amount, bad)).toBe("");
  }
  const money = { id: "budget", kind: "number", unit: "元" };
  expect(normalizeValue("30", money, "预算：30万元")).toBe("");
  expect(normalizeValue("30万元", money, "预算：30万元")).toBe("");
  expect(normalizeValue("30.75 元", money, "预算为 30.75 元。")).toBe("30.75");
  for (const bad of ["130元", "-30元", "30元/天", "1,030元", "30万元"]) {
    expect(normalizeValue("30元", money, bad)).toBe("");
  }
  for (const v of ["-1", "33.3", "abc", "1e10", ""]) {
    expect(normalizeValue(v, amount)).toBe("");
  }
  expect(normalizeValue("2028年2月29日", day)).toBe("2028-02-29");
  expect(normalizeValue("2027-02-29", day)).toBe("");
  expect(normalizeValue("4月8日", day)).toBe("");
  for (const bad of ["0000-02-01", "2028-02/01", "2026-04-31", "2026年2月1"])
    expect(normalizeValue(bad, day)).toBe("");
});
test("source removal is previewed and undoable before saving", async () => {
  const g = combine(empty, input, p),
    saved = mock(g);
  setup();
  await screen.findByText("负责人：许青");
  click("提取资料");
  click("移除来源");
  expect(button("保存图谱").disabled).toBe(true);
  click("确认移除");
  expect(saved.value).toEqual(g);
  click("撤销");
  expect(button("保存图谱").disabled).toBe(true);
  expect(screen.getByText(/图谱来源/)).toBeTruthy();
});

test("resolving a conflict rejects pending alternatives instead of certifying them as historical", () => {
  const g = combine(empty, input, {
    ...p,
    facts: [scalar, { ...scalar, id: "current", value: "定稿" }],
  });
  const current = new Set(["current"]);
  expect(review(g, current, "history")).toEqual(g);
  expect(
    review(g, current, "accepted", true).facts.map((f) => f.status),
  ).toEqual(["rejected", "accepted"]);
  const multi = {
    ...g,
    schema: {
      ...g.schema,
      fields: g.schema.fields.map((f) => ({ ...f, many: true })),
    },
  };
  expect(
    review(multi, current, "accepted", true).facts.map((f) => f.status),
  ).toEqual(["pending", "accepted"]);
});
test("source removal strips shared names and aliases and reopens history without touching unrelated facts", () => {
  const g: Graph = {
    ...empty,
    sources: [input.doc, "doc2"].map((doc) => ({
      doc,
      hash: input.hash,
      partial: false,
    })),
    entities: [
      { ...subject, name: "机密", aliases: ["私有名", "砚台"] },
      person,
      { ...subject, id: "other" },
    ],
    facts: [
      edge,
      { ...scalar, doc: "doc2", quote: "砚台进度：试用", status: "history" },
      {
        ...scalar,
        id: "unrelated",
        doc: "doc2",
        subject: "other",
        status: "accepted",
      },
    ],
  };
  const cleaned = removeSource(g, input.doc);
  expect(cleaned.entities).toEqual([subject, { ...subject, id: "other" }]);
  expect(cleaned.facts.map((f) => f.status)).toEqual(["pending", "accepted"]);
  g.facts[1].quote = scalar.quote;
  const hidden = removeSource(g, input.doc);
  expect(hidden.entities[0].name).toMatch(/^待核对主体-/);
  expect(hidden.entities[0].aliases).toEqual([]);
  expect(JSON.stringify(hidden)).not.toMatch(/机密|私有名|许青/);
});
test("merging reopens history on the source and accepted facts on the target", () => {
  const g: Graph = {
    ...empty,
    entities: [subject, { ...subject, id: "other" }],
    facts: [
      { ...scalar, status: "history" },
      { ...scalar, id: "two", status: "accepted", subject: "other" },
      { ...scalar, id: "three", status: "rejected" },
    ],
  };
  expect(merge(g, subject.id, "other").facts.map((f) => f.status)).toEqual([
    "pending",
    "pending",
    "rejected",
  ]);
});
test.each(["edit", "split"])(
  "entity %s returns all affected confirmed and historical facts to review",
  async (action) => {
    const g = combine(empty, input, p);
    g.facts[0].status = "accepted";
    g.facts[1].status = "history";
    const saved = mock(g);
    setup();
    await screen.findByText("事实与出处", { exact: false });
    if (action === "edit") {
      click("编辑主体");
      change("主体名称", "砚台新名称");
      click("应用修改");
    } else {
      click("合并或拆分");
      click("拆分事实");
      change("新主体名称", "砚台新名称");
      fireEvent.click(screen.getByRole("checkbox", { name: /进度：试用/ }));
      click("确认拆分");
    }
    click("保存图谱");
    await screen.findByText("已保存到当前空间");
    expect(saved.value.facts.map((f) => f.status)).toEqual([
      "pending",
      "pending",
    ]);
  },
);

test("review shows both sides of a conflict and archives only verified alternatives", async () => {
  const g = combine(empty, input, p);
  g.facts = [
    { ...scalar, status: "accepted" },
    { ...scalar, id: "now", value: "发布", quote: "进度：发布" },
  ];
  expect(review(g, new Set(["now"]), "accepted")).toEqual(g);
  const state = mock(g);
  setup();
  await screen.findByText("事实与出处", { exact: false });
  click(/核对 · 1/);
  expect(screen.getByText("进度：发布")).toBeTruthy();
  expect(screen.getByText("进度：试用")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "确认" })).toBeNull();
  click(/选为当前值 · 发布/);
  await screen.findByText(/1 条已确认旧值转为历史/);
  click("确认当前值");
  click("保存图谱");
  await screen.findByText("已保存到当前空间");
  expect(state.value.facts.map((f) => f.status)).toEqual([
    "history",
    "accepted",
  ]);
});
test("same-name suggestions can be deferred, suppressed and explicitly linked", async () => {
  const g = combine(empty, input, p);
  g.entities.push({ ...person, id: "same" });
  g.facts.push({
    ...edge,
    id: "other",
    object: "same",
    quote: "负责人是许青",
    status: "accepted",
  });
  const state = mock(g);
  setup();
  await screen.findByText("事实与出处", { exact: false });
  click(/核对 · 2/);
  click("稍后再看");
  click(/查看暂缓的关联/);
  click("不同主体");
  expect(screen.queryByRole("button", { name: "同一主体" })).toBeNull();
  click("保存图谱");
  await screen.findByText("已保存到当前空间");
  expect(state.value.schema.separate).toEqual([["person", "same"]]);
  fireEvent.click(screen.getByText(/已区分的主体/));
  click("重新比对");
  click("同一主体");
  click("确认关联");
  click("保存图谱");
  await waitFor(() => expect(state.value.entities).toHaveLength(2));
  expect(state.value.schema.separate).toEqual([]);
  expect(state.value.facts.at(-1)?.status).toBe("accepted");
  expect(state.value.facts[0].object).toBe(state.value.facts.at(-1)?.object);
});
test("changed notes require a preview and unresolved rows prevent full coverage", async () => {
  const g = {
    ...empty,
    sources: [{ doc: "doc1", hash: "old", partial: true }],
  };
  const state = mock(g);
  const fn = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation((cmd, args: any) => {
    if (cmd === "graph_changes")
      return Promise.resolve({ added: 2, changed: 1, kept: 3, retired: 0 });
    if (cmd === "graph_extract")
      return Promise.resolve({ ...p, issues: ["第 4 行 · 金额"] });
    return fn(cmd, args);
  });
  setup(["doc1"]);
  await screen.findByText("选择本空间的笔记");
  click(/本地提取/);
  await screen.findByText("失去依据");
  expect(button("保存图谱").disabled).toBe(true);
  click("取消更新");
  expect(state.value.sources[0].hash).toBe("old");
  click(/本地提取/);
  await screen.findByText("失去依据");
  click("将本批加入草稿");
  await screen.findByText("第 4 行 · 金额");
  click("保存图谱");
  await screen.findByText("已保存到当前空间");
  expect(state.value.sources[0]).toMatchObject({
    partial: true,
    hash: "sha",
    issues: ["第 4 行 · 金额"],
  });
});
test("manual grouped amounts preserve magnitude and reject malformed thousands", () => {
  const f = { id: "budget", kind: "number", unit: "元" };
  expect(normalizeValue("1,200 元", f, "预算：1,200 元")).toBe("1200");
  expect(normalizeValue("1,2 元", f)).toBe("");
  expect(normalizeValue("1.2万元", f)).toBe("");
});
test("linking a correction keeps the prior decision for an explicit conflict choice", async () => {
  const { matches } = await import("./identity");
  const g: Graph = {
    ...empty,
    entities: [
      { ...subject, kind: "活动", name: "春季导览" },
      { ...subject, id: "change", kind: "活动", name: "枫桥分馆207室的导览" },
      { ...person, kind: "场地", name: "枫桥分馆207室" },
    ],
    schema: {
      types: ["活动", "场地"],
      fields: [
        {
          ...empty.schema.fields[1],
          id: "registered",
          from: "活动",
          kind: "number",
        },
      ],
    },
    facts: [
      {
        ...scalar,
        id: "old",
        predicate: "registered",
        value: "33",
        quote: "登记人数33人",
        status: "accepted",
      },
      { ...edge, predicate: "venue", status: "accepted" },
      {
        ...scalar,
        id: "new",
        subject: "change",
        predicate: "registered",
        value: "29",
        quote:
          "4 月 8 日，枫桥分馆 207 室的导览，登记人数由 33 人更正为 29 人。",
      },
    ],
  };
  const [m] = matches(g);
  expect(m.reason).toBe("correction");
  const joined = merge(g, m.right.id, m.left.id, true);
  expect(joined.facts[0].status).toBe("accepted");
  expect(
    review(joined, new Set(["new"]), "accepted", true).facts.map(
      (f) => f.status,
    ),
  ).toEqual(["history", "accepted", "accepted"]);
});
test("domain preview adds definitions only, includes key and effective dates, and keeps identity decisions private", async () => {
  const g = {
    ...empty,
    schema: {
      ...empty.schema,
      fields: [empty.schema.fields[0]],
      separate: [["secret-left", "secret-right"]],
    },
  };
  const saved = mock(g);
  setup();
  await screen.findByText("本体定义");
  click("本体定义");
  click(/项目与决策/);
  expect(screen.getByText(/PX-17 的预算/)).toBeTruthy();
  click("添加到本体");
  click("保存图谱");
  await waitFor(() =>
    expect(saved.value.schema.fields.some((f) => f.identity)).toBe(true),
  );
  expect(saved.value.schema.fields.some((f) => f.temporal)).toBe(true);
  expect(saved.value.schema.separate).toEqual(g.schema.separate);
  expect(saved.value.entities.length).toBe(0);
  fireEvent.click(screen.getByText("复用本体模板"));
  expect(
    screen
      .getAllByRole("textbox")
      .every((el) => !(el as HTMLInputElement).value.includes("secret-left")),
  ).toBe(true);
});

test("entity action previews a question, keyboard navigation and explicit follow-up always run a fresh query", async () => {
  mock({
    ...empty,
    entities: p.entities,
    facts: p.facts.map((f) => ({ ...f, status: "accepted" })),
    sources: [input],
  });
  setup();
  const launch = await screen.findByRole("button", { name: "问这个主体" });
  fireEvent.click(launch);
  expect(
    (screen.getByLabelText("图谱问题") as HTMLInputElement).value,
  ).toContain("砚台的负责人");
  vi.mocked(invoke).mockResolvedValueOnce({
    text: "负责人为许青。",
    status: "full",
    subject: "project",
    anchor: "砚台",
    ids: ["relation"],
  });
  click("查询图谱");
  await screen.findByText("负责人为许青。");
  click("继续追问");
  expect(document.activeElement).toBe(screen.getByLabelText("图谱问题"));
  change("图谱问题", "那另一个呢？");
  expect(button("查询图谱").disabled).toBe(true);
  change("图谱问题", "那进度呢？");
  expect(screen.getByText("砚台 的进度是什么？")).toBeTruthy();
  expect(invoke).toHaveBeenCalledTimes(2);
  vi.mocked(invoke).mockResolvedValueOnce({
    text: "进度为试用。",
    status: "full",
    subject: "project",
    anchor: "砚台",
    ids: ["progress"],
  });
  click("查询图谱");
  await screen.findByText("进度为试用。");
  expect(invoke).toHaveBeenLastCalledWith("graph_ask", {
    projectId: "A",
    question: "砚台 的进度是什么？",
    expected: "1",
  });
  click("上一问");
  expect(screen.getByText("负责人为许青。")).toBeTruthy();
  fireEvent.keyDown(button("问图谱"), { key: "Home" });
  expect(screen.getByRole("button", { name: "问这个主体" })).toBeTruthy();
  fireEvent.keyDown(button("主体与关系"), { key: "End" });
  expect(screen.queryByText("负责人为许青。")).toBeNull();
  expect((screen.getByLabelText("图谱问题") as HTMLInputElement).value).toBe(
    "",
  );
});
test("ambiguous rows are visible for comparison and cannot start a follow-up", async () => {
  mock({
    ...empty,
    entities: p.entities,
    facts: p.facts.map((f) => ({ ...f, status: "accepted" })),
    sources: [input],
  });
  setup();
  await screen.findByRole("button", { name: "问图谱" });
  click("问图谱");
  change("图谱问题", "砚台的负责人是谁？");
  vi.mocked(invoke).mockResolvedValueOnce({
    text: "请补充完整名称",
    status: "ambiguous",
    ids: [],
    candidates: ["relation"],
  });
  click("查询图谱");
  await screen.findByText("请补充完整名称");
  expect(screen.getByText(/待区分的原句/)).toBeTruthy();
  expect(screen.queryByText("继续追问")).toBeNull();
  expect(screen.queryByText(/核对依据/)).toBeNull();
  click("前往核对");
  expect(button("核对").getAttribute("aria-pressed")).toBe("true");
});

test("only complete local scans can retire model-only coverage warnings", () => {
  const old = combine(empty, input, { ...p, partial: true, issues: ["候选"] });
  expect(combine(old, input, p).sources[0].partial).toBe(true);
  expect(
    combine(old, input, { ...p, partial: true }, true).sources[0].issues,
  ).toEqual(["候选"]);
  const complete = combine(old, input, p, true);
  expect(complete.sources[0].issues).toBeUndefined();
  expect(complete.sources[0].partial).toBe(false);
  expect(complete.facts).toEqual(old.facts);
});
test("sample note can be copied without modifying the ontology", async () => {
  mock();
  setup();
  await screen.findByRole("button", { name: "本体定义" });
  click("本体定义");
  click(/项目与决策/);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  try {
    click("复制示例");
    await screen.findByText("已复制示例");
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("项目编号：PX-17"),
    );
    expect(button("保存图谱").disabled).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a failed graph read can be retried without closing or writing", async () => {
  mock();
  vi.mocked(invoke).mockRejectedValueOnce("临时锁定");
  setup();
  await screen.findByText("临时锁定");
  click("重新加载");
  await screen.findByText("选择本空间的笔记");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["graph_sheet", { projectId: "A" }],
    ["graph_sheet", { projectId: "A" }],
  ]);
});
test("a slow initial graph read may be dismissed with Escape", () => {
  vi.mocked(invoke).mockImplementationOnce(() => new Promise(() => {}));
  const { onClose } = setup();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
});
