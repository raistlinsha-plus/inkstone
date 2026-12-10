// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AnswerFollowup } from "./AnswerFollowup";
import { measureText, paragraphs, replaceRange } from "./answerRevision";
import type { AnswerRecord } from "./ConversationPanel";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const text = "各位好：\r\n\r\n服务周三恢复。\r\n\r\n服务周三恢复。";
const record: AnswerRecord = {
  question: "通知",
  text,
  sources: [],
  complete: true,
  trace: { route: "direct", steps: [], unread: [] },
  snapshot: null,
  rejectedCharts: [],
  chartWarnings: [],
  warning: "",
};
const base = {
  record,
  selection: () => "服务周三恢复。",
  provider: { model: "demo", baseUrl: "https://test.invalid/v1" },
  sources: [],
  onSave: vi.fn(),
  onInspect: vi.fn(),
  disabled: false,
};
it("preserves CRLF separators and changes only the requested duplicate", () => {
  expect(replaceRange(text, paragraphs(text)[2], "新")).toBe(
    "各位好：\r\n\r\n服务周三恢复。\r\n\r\n新",
  );
  expect(measureText("好。😀！")).toEqual({ chars: 4, sentences: 2 });
});
it("sends only the chosen passage and blocks saving an overlong suggestion until edited", async () => {
  vi.mocked(invoke).mockResolvedValue("周三恢复，敬请留意。");
  render(<AnswerFollowup {...base} />);
  fireEvent.click(screen.getByText("定向改写"));
  fireEvent.change(screen.getByLabelText("改哪一段"), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText("改写要求"), {
    target: { value: "用于供应商短信" },
  });
  fireEvent.change(screen.getByLabelText("这一段的字数上限（选填）"), {
    target: { value: "6" },
  });
  fireEvent.click(screen.getByText("生成改稿"));
  const save = (await screen.findByText("保存完整稿…")) as HTMLButtonElement;
  expect(invoke).toHaveBeenCalledWith("assistant_revise_passage", {
    passage: "服务周三恢复。",
    instruction: "用于供应商短信",
    maxChars: 6,
    ...base.provider,
  });
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("改后选段，可继续编辑"), {
    target: { value: "周三恢复。" },
  });
  fireEvent.click(save);
  expect(base.onSave).toHaveBeenCalledWith(
    "各位好：\r\n\r\n服务周三恢复。\r\n\r\n周三恢复。",
  );
});
it("allows evidence inspection locally and queues just the claim for a new scoped question", () => {
  const verify = vi.fn();
  const source = {
    id: 1,
    path: "报告.md",
    text: "周五进行验收，上线日期待定。",
    heading: "",
    startLine: 1,
    endLine: 1,
    hash: "x",
    score: 1,
  };
  const claim = "周五已上线。";
  render(
    <AnswerFollowup
      {...base}
      record={{
        ...record,
        text: claim,
        sources: [source],
        citationChecks: [
          { excerpt: claim, status: "conflict", citations: [1] },
        ],
      }}
      sources={[source]}
      selection={() => claim}
      onVerify={verify}
    />,
  );
  fireEvent.click(screen.getByText("核对这句话"));
  expect(screen.getByText("上轮核对发现与引文不一致。")).toBeTruthy();
  fireEvent.click(screen.getByText("按当前资料追问…"));
  expect(verify).toHaveBeenCalledWith(claim);
  expect(invoke).not.toHaveBeenCalled();
});
