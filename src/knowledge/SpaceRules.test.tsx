// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  act,
} from "@testing-library/react";
import { vi, test, expect, afterEach } from "vitest";
import {
  defaults,
  ReadingBar,
  SpaceRulesPanel,
  useSpaceRules,
  type RuleSnapshot,
} from "./SpaceRules";
import type { Workspace } from "../types";
const call = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: call }));
afterEach(() => {
  cleanup();
  call.mockReset();
});
const snapshot: RuleSnapshot = { rules: defaults, revision: 0, previous: null };
const props = {
  workspace: { root: "/one", name: "A" } as Workspace,
  settings: null,
  snapshot,
  onSaved: vi.fn(),
  onPreferences: vi.fn(),
  onTest: vi.fn(),
  onOpen: vi.fn(),
};
test("sources A → B → no source discard late results and restore global defaults", async () => {
  let sendA!: (s: RuleSnapshot) => void;
  call
    .mockReturnValueOnce(
      new Promise((r) => {
        sendA = r;
      }),
    )
    .mockResolvedValueOnce({
      ...snapshot,
      rules: { ...defaults, prompt: "B" },
    });
  const { result, rerender } = renderHook(
    ({ id }) => useSpaceRules(!!id, undefined, id),
    { initialProps: { id: "A" } },
  );
  rerender({ id: "B" });
  await waitFor(() => expect(result.current.snapshot.rules.prompt).toBe("B"));
  await act(async () =>
    sendA({ ...snapshot, rules: { ...defaults, prompt: "A" } }),
  );
  expect(result.current.snapshot.rules.prompt).toBe("B");
  rerender({ id: "" });
  expect(result.current.snapshot.rules.prompt).toBe("");
  expect(call).toHaveBeenCalledTimes(2);
});
test("a rule edit is explicit, revision checked and does not start an index job", async () => {
  const saved = {
    rules: { ...defaults, model: "test-2" },
    revision: 1,
    previous: defaults,
  };
  call.mockResolvedValueOnce(saved);
  render(<SpaceRulesPanel {...props} section="answers" />);
  fireEvent.change(screen.getByLabelText("问答模型 ID"), {
    target: { value: "test-2" },
  });
  expect(document.querySelector("[data-rules-dirty]")).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("保存规则"));
  await screen.findByText("载入上一版");
  expect(call).toHaveBeenCalledWith("save_space_answer_rules", {
    root: "/one",
    rules: saved.rules,
    revision: 0,
  });
  fireEvent.click(screen.getByText("载入上一版"));
  expect((screen.getByLabelText("问答模型 ID") as HTMLInputElement).value).toBe(
    "",
  );
  expect(call).toHaveBeenCalledTimes(1);
});
test("compare local retrieval with no implicit generation, keep the expected quote out of query text", async () => {
  call.mockResolvedValue({
    results: [
      {
        path: "a.md",
        startLine: 1,
        endLine: 2,
        text: "验收日为周五",
        evidence: true,
      },
    ],
    candidateCount: 2,
    evidenceCount: 1,
    retrievalMode: "bm25",
    rerankStatus: "disabled",
  });
  render(<SpaceRulesPanel {...props} section="retrieval" />);
  fireEvent.change(screen.getByLabelText(/本库测试题/), {
    target: { value: "哪天验收｜周五" },
  });
  fireEvent.click(screen.getByText("哪天验收"));
  fireEvent.click(screen.getByText("测试检索"));
  await waitFor(() =>
    expect(screen.getAllByText(/命中预期原句/)).toHaveLength(2),
  );
  expect(call).toHaveBeenCalledTimes(2);
  for (const [cmd, req] of call.mock.calls) {
    expect(cmd).toBe("preview_space_retrieval");
    expect(req.remote).toBe(false);
    expect(req.query).toBe("哪天验收");
  }
  expect(props.onTest).not.toHaveBeenCalled();
});
test("an attached selection cannot be silently turned into an unrelated chat", () => {
  const noop = () => {};
  render(
    <ReadingBar
      reading="auto"
      setReading={noop}
      rules={defaults}
      settings={null}
      mode="keyword"
      setMode={noop}
      model=""
      setModel={noop}
      disabled={false}
      showRetrieval={false}
      excerpt={{
        hash: "1",
        startLine: 12,
        endLine: 13,
        startColumn: 3,
        endColumn: 7,
      }}
      clearExcerpt={noop}
      onPrompt={noop}
      withSources
      lockedSource={false}
      vision={false}
    />,
  );
  expect(screen.getByText("L12–13")).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "回答方式" })).toBeNull();
  expect(call).not.toHaveBeenCalled();
});

test("a question opened from chat preserves its previous answer only for that question", () => {
  render(<SpaceRulesPanel {...props} section="retrieval"
    initialQuery="谁保管图纸？" originalAnswer="留待核对的旧回答" />);
  const input = screen.getByRole("textbox", {name: "试查问题"}) as HTMLInputElement;
  expect(input.value).toBe("谁保管图纸？");
  expect(screen.getByText("留待核对的旧回答")).toBeTruthy();
  fireEvent.change(input, {target:{value:"何时归还？"}});
  expect(screen.queryByText("留待核对的旧回答")).toBeNull();
  expect(call).not.toHaveBeenCalled();
});

test("inspecting a hit preserves the tested question and its exact source revision", async () => {
  const hit = {path:"manual.md", startLine:12, endLine:13, hash:"snapshot", text:"周五以后生效", evidence:true};
  call.mockResolvedValue({results:[hit], candidateCount:1, evidenceCount:1, retrievalMode:"bm25", rerankStatus:"disabled"});
  const inspect = vi.fn();
  render(<SpaceRulesPanel {...props} section="retrieval" initialQuery="哪天生效？" onInspect={inspect}/>);
  fireEvent.click(screen.getByText("测试检索"));
  fireEvent.click(await screen.findByText("检查命中切片"));
  expect(inspect).toHaveBeenCalledWith(hit,"哪天生效？");
  expect(props.onTest).not.toHaveBeenCalled();
});

test("an old scope can turn off one-time local comparisons without changing Wiki recall", async () => {
  const rules = { ...defaults, localLookup: false };
  call.mockResolvedValueOnce({ revision: 1, previous: defaults, rules });
  render(<SpaceRulesPanel {...props} section="retrieval"
    snapshot={{...snapshot,rules:{...defaults,localLookup:undefined}}} />);
  const control = screen.getByRole("checkbox",{name:"在本机查找跨篇关系和比较项目"});
  expect((control as HTMLInputElement).checked).toBe(true);
  fireEvent.click(control);
  fireEvent.click(screen.getByText("保存规则"));
  await waitFor(() => expect(call).toHaveBeenCalledWith("save_space_answer_rules",{
    root:"/one", revision:0, rules,
  }));
});

test("decision lookup needs opt-in, and switching off the parent clears it", async () => {
  render(<SpaceRulesPanel {...props} section="retrieval" />);
  const master = screen.getByRole("checkbox",{name:"在本机查找跨篇关系和比较项目"});
  const option = () => screen.queryByRole("checkbox",{name:"同时核对决定与反对意见"}) as HTMLInputElement;
  expect(option().checked).toBe(false);
  fireEvent.click(option());
  expect(option().checked).toBe(true);
  fireEvent.click(master);
  expect(option()).toBeNull();
  fireEvent.click(master);
  expect(option().checked).toBe(false);
  fireEvent.click(option());
  const rules = { ...defaults, gapLookup: true };
  call.mockResolvedValueOnce({ revision: 1, previous: defaults, rules });
  fireEvent.click(screen.getByText("保存规则"));
  await waitFor(() => expect(call).toHaveBeenCalledWith("save_space_answer_rules",{
    root:"/one", revision:0, rules,
  }));
});
test("lookup explains why a saved preference cannot run in keyword-only mode", () => {
  render(<SpaceRulesPanel {...props} section="retrieval"
    snapshot={{...snapshot,rules:{...defaults,gapLookup:true,mode:"keyword"}}} />);
  expect(screen.getByText(/当前设置会跳过补查/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox",{name:"在本机查找跨篇关系和比较项目"}));
  expect(screen.queryByText(/当前设置会跳过补查/)).toBeNull();
});

test("graph setting scope follows explicit source choices and only recognised managed roots",async()=>{
  const {managedRulesProject}=await import("./SpaceRules");
  expect(managedRulesProject("/foo/library/projects/inbox")).toBe("inbox");
  expect(managedRulesProject("/foo/library/projects/inbox","another")).toBe("another");
  expect(managedRulesProject("/foo/library/projects/inbox/nested")).toBeUndefined();
  expect(managedRulesProject("/external/inbox")).toBeUndefined();
});
