// @vitest-environment jsdom
import { createElement } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Fact, Job } from "../../space/organizeApi";
import { workApi, type Run, type WorkAttachment } from "./api";
import { blankDraft, type WorkController, type WorkDraft } from "./useWork";
import { mergePassages } from "./research";
import { effectiveGoal, skills, withSkill } from "./skills";
import catalogue from "./skills.json";
import { selectable } from "./WorkKnowledge";
import WorkComposer from "./WorkComposer";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const source: WorkAttachment = {
  label: "纪要",
  text: "周五交付。",
  documentId: "doc",
  root: "/library",
  path: "minutes.md",
  line: 7,
  version: "v1",
};
const draft = (patch: Partial<WorkDraft> = {}): WorkDraft => ({
  ...blankDraft(),
  goal: "  只列出截止时间  ",
  references: [{ attachment: source, checked: true }],
  ...patch,
});

test("desktop and the external read-only projection use unique stable IDs", () => {
  const list = skills();
  expect(list.map((s) => s.id)).toEqual(catalogue.map((s) => s.id));
  expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
  expect(
    list
      .filter((s) => s.local)
      .map((s) => s.id)
      .sort(),
  ).toEqual(["knowledge", "refresh"]);
  // Rust shared() consumes the non-null external prompts from this same JSON.
  const exposed = catalogue.filter((s) => s.external !== null);
  expect(exposed.map((s) => s.id).sort()).toEqual([
    "check",
    "compare",
    "minutes",
  ]);
  for (const skill of exposed) {
    expect(skill.external?.trim()).toBeTruthy();
    expect(skill.external).not.toBe(skill.goal);
    expect(skill.external).not.toMatch(/创建任务|写入|发送|执行命令|TextEdit/);
  }
  for (const s of list) {
    expect(s.title.trim()).toBeTruthy();
    if (!s.local) {
      expect(s.prompt.trim()).toBeTruthy();
      expect(s.goalEn.trim()).toBeTruthy();
    }
  }
});

test("merging and switching preserve the user's exact text, sources and permissions", () => {
  const original = draft({
    files: [{ id: "ticket", name: "memo.txt", size: 9 }],
    context: "引用的回答",
    web: false,
    readOnly: true,
  });
  const compare = withSkill(original, "compare");
  const report = withSkill(compare, "report");
  expect(report).toMatchObject(original);
  expect(report).not.toHaveProperty("computerFull");
  expect(report).not.toHaveProperty("auto");
  expect(original.skillId).toBeUndefined();
  expect(effectiveGoal(report)).toBe(
    report.skillPrompt + "\n\n" + original.goal.trim(),
  );
  expect(effectiveGoal(report)).not.toContain(compare.skillPrompt);
  expect(withSkill(blankDraft(), "check").readOnly).toBe(true);
  for (const id of ["unknown", "knowledge", "refresh"])
    expect(withSkill(original, id)).toBe(original);
});

test("slash and untouched skill prompts are replaced, edited prompts survive", () => {
  const first = withSkill(draft({ goal: "/" }), "compare");
  expect(effectiveGoal(first)).toBe(first.skillPrompt);
  const switched = withSkill(first, "minutes");
  expect(effectiveGoal(switched)).toBe(switched.skillPrompt);
  const edited = first.goal + " 补充数字";
  const retained = withSkill({ ...first, goal: edited }, "minutes");
  expect(retained.goal).toBe(edited);
  expect(effectiveGoal(retained)).toBe(retained.skillPrompt + "\n\n" + edited);
});

test("merge references by location and version, not by quoted words", () => {
  const initial = [{ attachment: source, checked: false }];
  const merged = mergePassages(
    initial,
    [source, { ...source, line: 9 }, { ...source, version: "v2" }].map(
      (attachment) => ({ attachment, checked: true }),
    ),
  );
  expect(merged).toHaveLength(3);
  expect(merged.every((x) => x.checked)).toBe(true);
  expect(initial[0].checked).toBe(false);
});

test("a topic with even one partial source, uncertain facts and stale jobs cannot be selected by default", () => {
  const fact = (id: string, doc: string, risk = ""): Fact => ({
    id,
    doc,
    risk,
    line: 1,
    quote: "原句",
    hash: "v1",
    field: id,
    subject: "项目",
    subjectType: "主题",
    value: "时间",
    kind: "field",
    unit: "",
    targetType: "",
    method: "local",
  });
  const section = (doc: string) => ({
    doc,
    line: 1,
    quote: "原句",
    text: "摘要",
    heading: "标题",
  });
  const job: Job = {
    token: "synthetic",
    watching: false,
    paused: false,
    busy: false,
    done: 2,
    total: 2,
    calls: 0,
    limit: 2,
    canUndo: false,
    model: "",
    host: "",
    skipped: 0,
    goals: [],
    remote: false,
    notes: [],
    selected: [],
    docs: ["full", "cut"].map((id) => ({
      id,
      title: id,
      hash: "v1",
      text: "原句",
      partial: id === "cut",
    })),
    result: {
      facts: [
        fact("safe", "full"),
        fact("partial", "cut"),
        fact("unknown", "full", "uncertain"),
        fact("ambiguous", "full", "ambiguous"),
      ],
      topics: [
        { id: "ok", title: "完整", summary: "", sections: [section("full")] },
        {
          id: "mixed",
          title: "混合",
          summary: "",
          sections: [section("full"), section("cut")],
        },
      ],
      warnings: [],
    },
    stale: false,
    applied: false,
  };
  expect(selectable(job).unsafe).toEqual(
    new Set(["partial", "unknown", "ambiguous", "mixed"]),
  );
  expect(selectable(job).checked).toEqual(["safe", "ok"]);
  expect(selectable({ ...job, stale: true }).checked).toEqual([]);
  expect(
    selectable({ ...job, applied: true, selected: ["ok", "partial", "mixed"] })
      .checked,
  ).toEqual(["ok"]);
});

// Removing a chip and checking the final scalar count are composer behaviours.
// Exercise the real controls, intercepting the sole outbound Work call.
function composer(initial: WorkDraft) {
  const work = {
    draft: { current: initial },
    starting: false,
    access: { active: [] },
    setStarting: vi.fn(),
    accept: vi.fn(),
    select: vi.fn(),
  } as unknown as WorkController;
  const ui = render(
    createElement(WorkComposer, {
      work,
      configure: vi.fn(),
      sources: {
        root: "/library",
        name: "文档",
        documents: () => [],
        sameSpace: () => true,
      },
    }),
  );
  return {
    work,
    send: ui.container.querySelector<HTMLButtonElement>(".work-send")!,
    remove: () =>
      fireEvent.click(
        ui.container.querySelector<HTMLButtonElement>(".wk-chip button")!,
      ),
  };
}

test.each([true, false])(
  "remove a skill without erasing user material (edited=%s)",
  (edited) => {
    const goal = edited ? "保留这段话" : "";
    const { work, remove } = composer(withSkill(draft({ goal }), "compare"));
    remove();
    expect(work.draft.current.skillId).toBeUndefined();
    expect(work.draft.current.skillPrompt).toBeUndefined();
    expect(work.draft.current.goal).toBe(goal);
    expect(work.draft.current.references).toEqual([
      { attachment: source, checked: true },
    ]);
  },
);

test("the combined prompt and goal use the 8,000 Unicode scalar boundary", () => {
  const initial = withSkill(draft({ goal: "😀".repeat(4001) }), "report");
  const { send } = composer(initial);
  expect(send.disabled).toBe(false);
  const prefix = Array.from(initial.skillPrompt!).length + 2;
  const exact = "😀".repeat(8000 - prefix);
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: exact } });
  expect(screen.getByText("8000 / 8000")).toBeTruthy();
  expect(send.disabled).toBe(false);
  fireEvent.change(input, { target: { value: exact + "一" } });
  expect(send.disabled).toBe(true);
});

test("only selected originals leave the composer, without implicit elevated access or services", async () => {
  const create = vi
    .spyOn(workApi, "create")
    .mockResolvedValue({ id: "run" } as Run);
  const hidden = { ...source, text: "未选择的材料", line: 9, root: "/another" };
  const initial = withSkill(
    draft({
      references: [
        { attachment: source, checked: true },
        { attachment: hidden, checked: false },
      ],
    }),
    "check",
  );
  const { send } = composer(initial);
  fireEvent.click(send);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  const [input] = create.mock.calls[0];
  expect(input).toMatchObject({
    goal: effectiveGoal(initial),
    readOnly: true,
    full: false,
    auto: [],
    web: false,
    research: { attachments: [source] },
  });
  expect(input.computerFull).toBeFalsy();
  expect(input.research?.services).toBeUndefined();
  expect(input.research?.space).toBeUndefined();
  expect(JSON.stringify(input)).not.toContain(hidden.text);
});

test("a checked source from another space blocks sending", () => {
  const { send } = composer(
    withSkill(
      draft({
        references: [
          { attachment: { ...source, root: "/other" }, checked: true },
        ],
      }),
      "minutes",
    ),
  );
  expect(send.disabled).toBe(true);
});
