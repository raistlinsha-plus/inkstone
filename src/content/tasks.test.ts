import { describe, expect, it } from "vitest";
import {
  appendTrackedTasks,
  changeTrackedTask,
  scanTrackedTasks,
  taskLine,
  taskStatus,
  withStatus,
  taskMarker,
  readTaskMarker,
  trackSourceSelection,
  taskRetrievalText,
  setTaskPlan,
} from "./tasks";
import { projectTasks, taskCalendarRows } from "../tasks/project";
import { calendarIcs } from "./calendar";
import { RichMarkdownAdapter } from "../rich/markdown";
const id = "73680145-4883-48e9-a79f-96f36e87de44";
describe("tracked Markdown tasks", () => {
  it("uses only first-line GFM checkboxes outside quoted or fenced examples and detects duplicate IDs", () => {
    const row = taskLine({
      id,
      title: "[Review](plan.md) **draft**",
      due: "2026-11-30",
    });
    const doc = [
      "- [ ] plain",
      "> " + row,
      "",
      "~~~md",
      row,
      "~~~",
      "",
      row,
      "  more",
      "  " + row,
    ].join("\r\n");
    const rows = scanTrackedTasks(doc);
    expect(rows.map((r) => [r.line, r.title, r.duplicate])).toEqual([
      [8, "[Review](plan.md) **draft**", true],
      [10, "[Review](plan.md) **draft**", true],
    ]);
    expect(() =>
      changeTrackedTask(doc, rows[0], { ...rows[0], done: true }),
    ).toThrow();
    expect(scanTrackedTasks(row + " trailing text")).toHaveLength(0);
  });
  it("retries an append once by ID, preserves CRLF and edits only one item", () => {
    const doc = "Title\r\n",
      draft = { id, title: "Fix **this**", due: "2026-11-30" };
    const after = appendTrackedTasks(doc, [draft, draft]);
    expect(after.split("\r\n")).toHaveLength(4);
    expect(appendTrackedTasks(after, [draft])).toBe(after);
    const row = scanTrackedTasks(after)[0];
    expect(changeTrackedTask(after, row, { ...row, done: true })).toBe(
      after.replace("[ ]", "[x]"),
    );
    expect(changeTrackedTask(after, row, null)).toBe(
      "Title\r\n\r\n- [ ] Fix **this**\r\n",
    );
    expect(() => appendTrackedTasks("~~~js\nunclosed", [draft])).toThrow();
  });
  it("rejects ambiguous metadata and validates timezone offsets", () => {
    expect(
      readTaskMarker(
        '<!--inkstone-task:v1 {"id":"' + id + '","id":"' + id + '"}-->',
      ),
    ).toBeNull();
    expect(
      readTaskMarker('<!--inkstone-task:v1 {"id":"' + id + '","due":null}-->'),
    ).toBeNull();
    expect(() => taskMarker({ id, due: "2026-02-30" })).toThrow();
    expect(() =>
      taskMarker({
        id,
        slot: {
          start: "2026-03-08T02:15:00-05:00",
          end: "2026-03-08T07:00:00-04:00",
          zone: "America/New_York",
        },
      }),
    ).toThrow();
  });
  it("projects three independent dates and hides follow-up when done", () => {
    const draft = {
      id,
      title: "Plan",
      due: "2026-11-30",
      waiting: true,
      followOn: "2026-11-26",
      slot: {
        zone: "UTC",
        start: "2026-11-24T10:00:00Z",
        end: "2026-11-24T11:00:00Z",
      },
    };
    const task = scanTrackedTasks(taskLine(draft))[0],
      document = {
        documentId: "A",
        title: "A.md",
        path: "A.md",
        content: "",
        hash: "h",
      },
      labels = { due: "D", follow: "F", slot: "S" };
    const rows = taskCalendarRows([{ task, document }], "UTC", labels);
    expect(rows.map((r) => [r.event.title, r.event.allDay])).toEqual([
      ["D · Plan", true],
      ["F · Plan", true],
      ["S · Plan", false],
    ]);
    expect(
      taskCalendarRows(
        [{ document, task: { ...task, done: true } }],
        "UTC",
        labels,
      ),
    ).toHaveLength(2);
  });
});

it("promotes an existing source checkbox without changing nested content or sending its ID to search", () => {
  const source = "- [X] 计划 🖋\r\n  - [ ] 子项\r\n";
  const ch = trackSourceSelection(source, 7, 7, "New task");
  const result = source.slice(0, ch.from) + ch.insert + source.slice(ch.to);
  expect(scanTrackedTasks(result)).toMatchObject([
    { title: "计划 🖋", done: true },
  ]);
  expect(taskRetrievalText(result)).toBe(source);
  expect(() =>
    trackSourceSelection("~~~md\n- [ ] example\n~~~", 10, 10, "New"),
  ).toThrow();
});

describe("independent day plans", () => {
  const plan = { start: "2028-02-28", end: "2028-03-02" };
  const row =
    '- [ ] 春游 <!--inkstone-task:v1 {"id":"' +
    id +
    '", "due":"2028-03-10","waiting":true,"followOn":"2028-02-25","slot":{"zone":"UTC","start":"2028-03-05T09:00:00Z","end":"2028-03-05T10:00:00Z"}}-->';
  it("retains strict v1 markers byte-for-byte on move and rollback, including CRLF", () => {
    for (const original of [
      row,
      row + "\n",
      "# 测试\r\n\r\n" + row + "\r\n后记\r\n",
    ]) {
      const marked = setTaskPlan(original, id, plan);
      expect(marked.startsWith(original)).toBe(true);
      expect(
        readTaskMarker(
          marked
            .split("\n")
            .find((l) => l.startsWith("- ["))!
            .trim()
            .slice(row.indexOf("<!--")),
        ),
      ).toMatchObject({ id, due: "2028-03-10", waiting: true });
      const moved = setTaskPlan(marked, id, { ...plan, end: "2028-03-05" });
      expect(setTaskPlan(moved, id)).toEqual(original);
      const oldEdit = moved.replace("[ ]", "[x]").replace("春游", "游园");
      const task = scanTrackedTasks(oldEdit)[0];
      expect(task).toMatchObject({
        id,
        done: true,
        title: "游园",
        plan: { start: plan.start, end: "2028-03-05" },
      });
      expect(changeTrackedTask(oldEdit, task, null)).not.toContain(id);
    }
  });
  it("roundtrips the rich adapter, keeps task/plan dates separate in search and iCalendar", () => {
    const content = setTaskPlan(row, id, plan);
    const adapter = new RichMarkdownAdapter(content);
    expect(adapter.serialize(adapter.prepare(content))).toBe(content);
    expect(taskRetrievalText(content)).toContain("plan 2028-02-28–2028-03-02");
    expect(taskRetrievalText(content)).not.toContain(id);
    const rows = projectTasks([
      {
        documentId: "a",
        title: "A.md",
        hash: "h",
        path: "A.md",
        content,
        taskRows: scanTrackedTasks(row),
        taskHash: "h",
      },
    ]);
    const events = taskCalendarRows(rows, "Asia/Shanghai", {
      plan: "p",
      slot: "s",
      follow: "f",
      due: "d",
    });
    expect(events).toHaveLength(4);
    const ics = calendarIcs(
      events.map(({ event, key }) => ({ ...event, id, uid: key })),
    );
    expect(ics).toContain("DTSTART;VALUE=DATE:20280228");
    expect(ics).toContain("DTEND;VALUE=DATE:20280303");
    expect(ics).toContain("DTSTART;VALUE=DATE:20280310");
    expect(ics).toContain("DTSTART:20280305T090000Z");
  });
  it("refuses ambiguous tasks, ambiguous records, invalid dates, open fences and ignores quoted examples", () => {
    const marked = setTaskPlan(row, id, plan),
      note = marked.split("\n")[1];
    const example = row + "\n\n> " + note + "\n\n~~~md\n" + note + "\n~~~";
    expect(scanTrackedTasks(example)[0].plan).toBeUndefined();
    expect(scanTrackedTasks(setTaskPlan(example, id, plan))[0].plan).toEqual(
      plan,
    );
    expect(() =>
      setTaskPlan(row, id, { start: plan.end, end: plan.start }),
    ).toThrow();
    expect(() =>
      setTaskPlan(row, id, { ...plan, start: "2028-02-30" }),
    ).toThrow();
    expect(() => setTaskPlan(marked + "\n" + note, id)).toThrow();
    expect(() => setTaskPlan(marked + "\n" + row, id)).toThrow();
    expect(() => setTaskPlan(row + "\n\n~~~md", id, plan)).toThrow();
    expect(() =>
      setTaskPlan(marked.replace("2028-02-28", "2028-02-30"), id, plan),
    ).toThrow();
  });
});

describe("independent task progress", () => {
  const waiting = {
    id,
    title: "准备资料",
    waiting: true,
    followOn: "2027-06-09",
    due: "2027-06-12",
    slot: {
      start: "2027-06-12T01:00:00Z",
      end: "2027-06-12T02:00:00Z",
      zone: "UTC",
    },
  };
  const marker = "<!--inkstone-progress:v1 " + id + "-->";
  const plan = { start: "2027-06-07", end: "2027-06-11" };
  it("retains strict v1 task metadata, plan, follow-up and surrounding CRLF text through all three states", () => {
    const raw =
      "前文\r\n" + taskLine(waiting).replace('"due":', '"due" : ') + "\r\n后记";
    const original = setTaskPlan(raw, id, plan);
    const row = scanTrackedTasks(original)[0];
    expect(taskStatus(row)).toBe("open");
    const active = changeTrackedTask(original, row, withStatus(row, "active"));
    expect(active).toBe(original + "\r\n" + marker);
    const inProgress = scanTrackedTasks(active)[0];
    expect(inProgress).toMatchObject({ ...waiting, inProgress: true, plan });
    const complete = changeTrackedTask(
      active,
      inProgress,
      withStatus(inProgress, "done"),
    );
    expect(complete).toBe(original.replace("[ ]", "[x]"));
    const done = scanTrackedTasks(complete)[0];
    expect(taskStatus(done)).toBe("done");
    expect(changeTrackedTask(complete, done, withStatus(done, "open"))).toBe(
      original,
    );
    const rich = new RichMarkdownAdapter(active);
    expect(rich.serialize(rich.prepare(active))).toBe(active);
    expect(taskRetrievalText(active)).toContain(
      "准备资料 · 进行中 · plan 2027-06-07–2027-06-11",
    );
    expect(taskRetrievalText(active)).not.toContain(id);
    expect(changeTrackedTask(active, inProgress, null)).toBe(
      "前文\r\n- [ ] 准备资料\r\n后记",
    );
  });
  it("applies progress for new tasks, never mistakes quoted or fenced markers and prioritizes a manual checkbox", () => {
    const original = taskLine(waiting);
    for (const literal of ["> " + marker, "~~~\n" + marker + "\n~~~"]) {
      const content = original + "\n" + literal;
      expect(taskStatus(scanTrackedTasks(content)[0])).toBe("open");
      expect(taskRetrievalText(content)).toContain(literal);
    }
    const next = appendTrackedTasks("a\r\n", [
      { ...waiting, inProgress: true },
      { id: crypto.randomUUID(), title: "另一个" },
    ]);
    expect(next.split("\r\n")).toContain(marker);
    expect(scanTrackedTasks(next).map(taskStatus)).toEqual(["active", "open"]);
    expect(taskStatus(scanTrackedTasks(next.replace("[ ]", "[x]"))[0])).toBe(
      "done",
    );
    expect(
      taskStatus(
        scanTrackedTasks(taskLine({ ...waiting, inProgress: true }))[0],
      ),
    ).toBe("active");
    const changed = marker + "\r\n" + original + "\r\n" + marker;
    const row = scanTrackedTasks(changed)[0];
    expect(changeTrackedTask(changed, row, withStatus(row, "open"))).toBe(
      original,
    );
    expect(changeTrackedTask(changed, row, null)).toBe("- [ ] 准备资料");
    const unclosed = original + "\n~~~";
    const task = scanTrackedTasks(unclosed)[0];
    expect(() =>
      changeTrackedTask(unclosed, task, withStatus(task, "active")),
    ).toThrow();
  });
  it("rebuilds a stale cached task projection when a progress annotation exists", () => {
    const raw = taskLine(waiting),
      content = raw + "\n" + marker;
    const rows = projectTasks([
      {
        documentId: "a",
        title: "a",
        path: "a.md",
        hash: "h",
        content,
        taskRows: scanTrackedTasks(raw),
        taskHash: "h",
      },
    ]);
    expect(rows[0].task).toMatchObject({ ...waiting, inProgress: true });
  });
});

it("reuses only unchanged task projections across list and calendar visits", () => {
  const source = taskLine({ id, title: "查笔记" });
  const document = {
    documentId: "a",
    title: "a.md",
    path: "a.md",
    hash: "h",
    content: source,
    taskHash: "h",
    taskRows: scanTrackedTasks(source),
  };
  const personal = {
    documentId: "personal:" + id,
    personal: true,
    title: "个人任务",
    path: "",
    content: taskLine({ id, title: "快递", inProgress: true }),
    hash: "h",
  };
  const first = projectTasks([document, personal]);
  const second = projectTasks([personal, document]);
  expect(second[0]).toBe(first[1]);
  expect(second[1]).toBe(first[0]);
  const changed = {
    ...personal,
    content: taskLine({ id, title: "寄快递", done: true }),
    hash: "v2",
  };
  const after = projectTasks([document, changed]);
  expect(after[0]).toBe(first[0]);
  expect(after[1]).not.toBe(first[1]);
  expect(after[1].task).toMatchObject({ title: "寄快递", done: true });
  document.content = source.replace("查笔记", "更新笔记");
  expect(projectTasks([document])[0].task.title).toBe("更新笔记");
  document.hash = "v3";
  document.content = source.replace("查笔记", "重读笔记");
  expect(projectTasks([document])[0].task.title).toBe("重读笔记");
});
