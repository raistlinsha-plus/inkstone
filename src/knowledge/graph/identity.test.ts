// @vitest-environment jsdom
import { expect, test } from "vitest";
import { matches } from "./identity";
import type { Entity, Fact, Field, Graph } from "./model";

function field(id: string, from = "项目"): Field {
  return {
    id,
    name: id,
    from,
    kind: "text",
    identity: true,
    to: "",
    inverse: "",
    unit: "",
    hint: "",
    many: false,
  };
}
function row(subject: string, predicate: string, value: string): Fact {
  return {
    id: [subject, predicate, value].join("-"),
    subject,
    predicate,
    value,
    object: "",
    status: "accepted",
    date: "",
    doc: subject,
    hash: "h",
    line: 1,
    quote: value,
    method: "local",
  };
}
function graph(): Graph {
  const entities: Entity[] = ["a", "b"].map((id) => ({
    id,
    name: id,
    kind: "项目",
    aliases: [],
  }));
  return {
    entities,
    schema: { types: ["项目"], fields: [field("region"), field("pid")] },
    sources: [],
    enabled: true,
    facts: [
      row("a", "region", "东岸"),
      row("b", "region", "东岸"),
      row("a", "pid", "PX-17"),
      row("b", "pid", "PX-18"),
    ],
  };
}

test("one shared component cannot suggest a merge, even for namesakes with different IDs", () => {
  const g = graph();
  expect(matches(g)).toEqual([]);
  g.entities[1].name = g.entities[0].name;
  expect(matches(g)).toEqual([]);
  g.facts.pop();
  expect(matches(g).map((m) => m.reason)).toEqual(["name"]);
  g.entities[1].name = "b";
  expect(matches(g)).toEqual([]);
});
test("the full key tolerates duplicate identical values, respects separate decisions and refuses conflicts", () => {
  const g = graph();
  g.facts[3].value = "px-17";
  g.facts[3].status = "pending";
  g.facts.push(row("a", "pid", "px-17"));
  expect(matches(g).map((m) => m.reason)).toEqual(["key"]);
  g.schema.separate = [["b", "a"]];
  expect(matches(g)).toEqual([]);
  g.schema.separate = [];
  g.facts.push(row("a", "pid", "PX-20"));
  expect(matches(g)).toEqual([]);
  g.facts.at(-1)!.status = "history";
  expect(matches(g).map((m) => m.reason)).toEqual(["key"]);
  g.facts[3].date = "2026-05-01";
  expect(matches(g)).toEqual([]);
});
test("event code suggestions respect the year and branch", () => {
  const g = graph();
  g.entities.forEach((e) => {
    e.kind = "活动";
  });
  g.schema = {
    types: ["活动"],
    fields: ["code", "year", "branch"].map((id) => ({
      ...field(id, "活动"),
      identity: false,
    })),
  };
  g.facts = ["a", "b"].flatMap((id) => [
    row(id, "code", "YH-05"),
    row(id, "branch", "东岸"),
    row(id, "year", "2026"),
  ]);
  expect(matches(g).map((m) => m.reason)).toEqual(["key"]);
  g.facts[2].value = "2027";
  expect(matches(g)).toEqual([]);
  g.facts[2].value = "2026";
  g.facts[1].value = "南岸";
  expect(matches(g)).toEqual([]);
});

test("a common region cannot fill the suggestion limit and hide the actual matching pair", () => {
  const g = graph();
  for (let i = 0; i < 100; i++) {
    const id = "extra-" + i;
    g.entities.push({ id, name: id, kind: "项目", aliases: [] });
    g.facts.push(row(id, "region", "东岸"), row(id, "pid", "Z-" + i));
  }
  g.entities.push({ id: "last", name: "last", kind: "项目", aliases: [] });
  g.facts.push(row("last", "region", "东岸"), row("last", "pid", "Z-98"));
  const found = matches(g);
  expect(found).toHaveLength(1);
  expect([found[0].left.id, found[0].right.id]).toEqual(["extra-98", "last"]);
});
