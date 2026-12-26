// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { GraphContext } from "./context";
import BatchMapping from "./BatchMapping";
import {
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
import { webcrypto } from "node:crypto";
import {
  classify,
  stage,
  suggest,
  withAliases,
  remember,
  restored,
  type Preview,
} from "./batchModel";
import type { Graph, Field, Fact } from "./model";
import GraphPanel from "./GraphPanel";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const source = {
  id: "spend",
  name: "预算",
  kind: "number" as const,
  hint: "",
  options: "",
};
const target: Field = {
  id: "amount",
  from: "项目",
  name: "预算",
  kind: "number",
  unit: "元",
  to: "",
  inverse: "",
  hint: "",
  many: false,
};
const demo: Graph = {
  enabled: false,
  sources: [],
  facts: [],
  entities: [],
  schema: { types: ["项目"], fields: [target] },
};
function row(id: string): Preview {
  const doc = id,
    subject = { id: "p" + id, kind: "项目", name: "北岸阅读计划", aliases: [] };
  const fact: Fact = {
    id: "f" + id,
    subject: subject.id,
    predicate: "amount",
    value: "1200",
    object: "",
    line: 2,
    quote: "预算：1200元",
    doc,
    hash: "h",
    method: "sheet",
    status: "pending",
    date: "",
  };
  return {
    doc,
    field: "spend",
    reason: "",
    line: 2,
    quote: fact.quote,
    value: "1200元",
    local: true,
    fact,
    subject,
    object: null,
  };
}
beforeEach(() => {
  localStorage.clear();
  setLanguagePreference("zh-CN");
  vi.stubGlobal("crypto", webcrypto);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
test("batch keeps namesakes and per-note citations separate, excludes stale, manual changes and duplicate decisions", () => {
  const data = Array.from({ length: 20 }, (_, i) => row(String(i)));
  data[4].local = false;
  data[5].reason = "edited";
  const unchanged = structuredClone(demo);
  const first = stage(demo, data, demo.schema, "props");
  expect(demo).toEqual(unchanged);
  expect(first.facts).toHaveLength(19);
  expect(first.entities).toHaveLength(19);
  expect(first.mappedLocal).toHaveLength(18);
  expect(
    first.facts.every((f) => f.method === "sheet" && f.status === "pending"),
  ).toBe(true);
  expect(first.sources.every((s) => s.partial)).toBe(true);
  first.facts[0].status = "rejected";
  expect(stage(first, data, demo.schema, "props")).toBe(first);
  expect(
    stage(first, [row("extra")], demo.schema, "props").facts[0].status,
  ).toBe("rejected");
  expect(() => stage(first, data, demo.schema, "changed")).toThrow();
  expect(classify(demo, new Set(["0"]), data)[0].reason).toBe("source");
});
test("conflicts are excluded for old and incoming single values without mutating locked facts", () => {
  const a = row("a"),
    b = row("b");
  b.fact!.value = "1300";
  b.fact!.subject = a.fact!.subject;
  b.subject = a.subject;
  expect(classify(demo, new Set(), [a, b]).map((r) => r.reason)).toEqual([
    "conflict",
    "conflict",
  ]);
  const old = stage(demo, [a], demo.schema, "v");
  old.facts[0].status = "accepted";
  expect(classify(old, new Set(), [b])[0].reason).toBe("conflict");
  expect(stage(old, [b], demo.schema, "v")).toBe(old);
  expect(old.facts[0].status).toBe("accepted");
});
test("aliases are explicit, suggestions are unique and saved rules are space- and definition-specific", async () => {
  const col = { ...source, name: "预算支出" };
  expect(suggest([col], demo.schema).size).toBe(0);
  const rules = new Map([[col.id, target.id]]);
  const schema = withAliases(demo.schema, [col], rules);
  expect(schema.fields[0].aliases).toEqual([col.name]);
  expect(target.aliases).toBeUndefined();
  expect(suggest([col], schema)).toEqual(rules);
  expect(
    suggest([col], {
      ...schema,
      fields: [
        ...schema.fields,
        { ...schema.fields[0], id: "other", from: "会议" },
      ],
    }).size,
  ).toBe(0);
  await remember("A", [col], demo.schema, rules);
  expect(await restored("A", [col], demo.schema)).toEqual(rules);
  expect((await restored("B", [col], demo.schema)).size).toBe(0);
  expect(
    (
      await restored("A", [col], {
        ...demo.schema,
        fields: [{ ...target, unit: "万元" }],
      })
    ).size,
  ).toBe(0);
  expect(
    (await restored("A", [{ ...col, name: "预算" }], demo.schema)).size,
  ).toBe(0);
  expect(localStorage.getItem("inkstone:graph:map:v1:A")).not.toContain(
    col.name,
  );
});
function setup(changeOnSecond = false, linkable = false) {
  const docs: LibraryDocument[] = ["a", "b"].map((id) => ({
    id,
    title: id + ".md",
    path: id + ".md",
    status: "ready",
    projectId: "A",
    source: "managed",
    opened: 1,
    updated: 1,
  }));
  const calls: string[][] = [];
  const sheet = {
    fields: [source],
    rows: Object.fromEntries(
      docs.map(({ id }) => [id, { cells: { spend: { accepted: "1200元" } } }]),
    ),
  };
  let saved: any;
  vi.mocked(invoke).mockImplementation(async (cmd, args: any) => {
    if (cmd === "graph_sheet") {
      if (args.value) saved = args;
      return { value: args.value || demo, stale: [], revision: "rev" };
    }
    if (cmd === "attribute_sheet") return { value: sheet, revision: "props" };
    if (cmd === "graph_mapping") {
      calls.push(args.docs);
      if (changeOnSecond && calls.length === 2) throw Error("属性表已更新");
      return args.docs.map((id: string) => ({
        ...row(id),
        ...(linkable
          ? {
              binding: { field: "spend", target: "amount", digest: "key" },
              reusable: true,
            }
          : {}),
      }));
    }
    throw Error("Unexpected " + cmd);
  });
  render(
    <GraphPanel
      docs={docs}
      title="Space"
      projectId="A"
      initial={["a"]}
      startMapping
      onClose={vi.fn()}
      onOpen={vi.fn()}
    />,
  );
  return { calls, saved: () => saved };
}
test("selected notes only, recheck before queue, review and save with both revisions, never write Properties", async () => {
  const { calls, saved } = setup();
  const queue = await screen.findByRole("button", { name: /加入待核对/ });
  expect(calls).toEqual([["a"]]);
  expect(screen.queryByText("b.md")).toBeNull();
  fireEvent.click(queue);
  const save = await screen.findByRole("button", { name: /确认这些本地属性/ });
  expect(screen.getByText(/本次映射 1.*待核对 1.*保存后可答 0/)).toBeTruthy();
  expect(saved()).toBeUndefined();
  fireEvent.click(save);
  expect(screen.getByText(/本次映射 1.*已确认 1.*保存后可答 1/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "保存图谱" }));
  await waitFor(() => expect(saved()).toBeTruthy());
  expect(calls).toEqual([["a"], ["a"]]);
  expect(saved()).toMatchObject({
    expected: "rev",
    mappedRevision: "props",
    value: { facts: [{ status: "accepted", method: "sheet", doc: "a" }] },
  });
  expect(saved().value.mappedRevision).toBeUndefined();
  expect(saved().value.mappedLocal).toBeUndefined();
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "attribute_sheet"),
  ).toEqual([["attribute_sheet", { projectId: "A" }]]);
});
test("changed property sheet invalidates the preview without touching the graph", async () => {
  const { saved } = setup(true);
  fireEvent.click(await screen.findByRole("button", { name: /加入待核对/ }));
  await screen.findByText("属性表已更新");
  expect(
    (screen.getByRole("button", { name: "保存图谱" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(saved()).toBeUndefined();
});

test("a delayed result for a previous selection cannot replace a new preview, even while staging", async () => {
  const a = { id: "a", title: "A.md" } as LibraryDocument;
  const b = { id: "b", title: "B.md" } as LibraryDocument;
  const docs = new Map([
    ["a", a],
    ["b", b],
  ]);
  const stageBatch = vi.fn();
  const context = {
    g: demo,
    docs,
    projectId: "A",
    revision: "1",
    entities: new Map(),
    fields: new Map([[target.id, target]]),
    dirty: false,
    stale: new Set<string>(),
    conflicts: new Set<string>(),
    change: stageBatch,
    notify: vi.fn(),
    askNow: vi.fn(),
    askAbout: vi.fn(),
    jump: vi.fn(),
    open: vi.fn(),
    go: vi.fn(),
    run: (task: () => Promise<void>) => {
      void task();
    },
    alive: () => true,
  };
  const view = (id: string, g: Graph = demo) => (
    <GraphContext.Provider value={{ ...context, g }}>
      <BatchMapping selection={new Set([id])} />
    </GraphContext.Provider>
  );
  const shown: string[][] = [];
  const pending: Array<(data: Preview[]) => void> = [];
  vi.mocked(invoke).mockImplementation(async (cmd, args: any) => {
    if (cmd === "attribute_sheet")
      return {
        value: {
          fields: [source],
          rows: {
            a: { cells: { spend: { accepted: "1200元" } } },
            b: { cells: { spend: { accepted: "1200元" } } },
          },
        },
        revision: "props",
      };
    if (cmd === "graph_mapping") {
      shown.push(args.docs);
      return new Promise<Preview[]>((resolve) => pending.push(resolve));
    }
    throw Error("Unexpected " + cmd);
  });
  const ui = render(view("a"));
  await waitFor(() => expect(shown).toEqual([["a"]]));
  ui.rerender(view("b"));
  await waitFor(() => expect(shown).toHaveLength(2));
  await act(async () => pending[1]([row("b")]));
  await act(async () => pending[0]([row("a")]));
  expect(screen.queryByText("A.md")).toBeNull();
  const queue = await screen.findByRole("button", { name: /加入待核对/ });
  fireEvent.click(queue);
  await waitFor(() => expect(shown).toHaveLength(3));
  ui.rerender(
    view("b", {
      ...demo,
      schema: { ...demo.schema, fields: [{ ...target, name: "总经费" }] },
    }),
  );
  await screen.findByText(/按名称匹配/);
  await act(async () => pending[2]([row("b")]));
  expect(stageBatch).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /加入待核对/ })).toBeNull();
});

test("an approved local single value is queued once with native reuse verification", async () => {
  const { saved } = setup(false, true);
  fireEvent.click(await screen.findByRole("button", { name: "允许复用此列" }));
  expect(saved()).toBeUndefined();
  fireEvent.click(await screen.findByRole("button", { name: /沿用已核对值/ }));
  await screen.findByText(/沿用 1 条/);
  fireEvent.click(screen.getByRole("button", { name: "保存图谱" }));
  await waitFor(() => expect(saved()).toBeTruthy());
  expect(saved().reused).toEqual(["fa"]);
  expect(saved().mappedRevision).toBe("props");
  expect(saved().value.facts[0].status).toBe("accepted");
  expect(saved().value.schema.bindings).toEqual([
    { field: "spend", target: "amount", digest: "key" },
  ]);
  expect(saved().value.reused).toBeUndefined();
});

test("revoked, AI and changed definitions keep the existing review path", () => {
  const binding = { field: "spend", target: "amount", digest: "key" };
  const schema = { ...demo.schema, bindings: [binding] };
  for (const candidate of [
    { ...row("a"), reusable: false, binding },
    { ...row("a"), reusable: true, local: false, binding },
    { ...row("a"), reusable: true, binding: { ...binding, digest: "other" } },
    { ...row("a"), reusable: true, binding, object: row("a").subject },
  ]) {
    expect(stage(demo, [candidate], schema, "r").facts[0].status).toBe(
      "pending",
    );
  }
  expect(
    stage(demo, [{ ...row("a"), reusable: true, binding }], demo.schema, "r")
      .facts[0].status,
  ).toBe("pending");
});
