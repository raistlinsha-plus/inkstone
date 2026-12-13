// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setLanguagePreference, systemMessage } from "../i18n";
import { ConversationTimeline } from "./ConversationPanel";
import type { Candidate, Conversation } from "./types";

afterEach(() => {
  cleanup();
  setLanguagePreference("zh-CN");
});

function reply(overrides: Partial<Candidate>, general = true) {
  const candidate: Candidate = {
    id: "answer",
    requestId: "request",
    createdAt: "",
    status: "failed",
    error: null,
    response: null,
    transport: { phase: "waiting", elapsedMs: 900, httpStatus: 200 },
    ...overrides,
  };
  const conversation: Conversation = {
    id: "thread",
    title: "session",
    scope: general ? null : "note.md",
    scopeLabel: "session",
    archived: false,
    revision: 1,
    draft: "",
    createdAt: "",
    updatedAt: "",
    activeLeafId: "turn",
    turns: [
      {
        id: "turn",
        question: "Hello",
        parentTurnId: null,
        selectedCandidateId: candidate.id,
        createdAt: "",
        candidates: [candidate],
      },
    ],
  };
  const retry = vi.fn();
  const noop = () => {};
  render(
    <ConversationTimeline
      conversation={conversation}
      root=""
      mode="keyword"
      general={general}
      busy={false}
      live={null}
      onOpen={noop}
      onCopy={noop}
      onTransfer={noop}
      onRetry={retry}
      onEdit={noop}
      onSelect={noop}
      onBranch={noop}
      onError={noop}
    />,
  );
  expect(retry).not.toHaveBeenCalled();
}

test.each([true, false])(
  "reasoning exhaustion is visible next to retry for general=%s",
  (general) => {
    setLanguagePreference("en");
    const message =
      "模型在思考阶段用完了输出额度，尚未生成正文。请缩短问题或切换模型。";
    reply(
      general
        ? { error: message }
        : {
            response: {
              finishReason: "provider_error",
              text: "原文片段",
              sources: [],
              warning: message,
            },
          },
      general,
    );
    expect(screen.getByText(/output limit while thinking/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Regenerate$/i })).toBeTruthy();
    if (!general) expect(screen.getByText("原文片段")).toBeTruthy();
  },
);

test("an interrupted answer remains visible even without a transport receipt", () => {
  reply({
    transport: null,
    response: {
      finishReason: "interrupted",
      text: "保留部分回复",
      sources: [],
      warning: null,
    },
  });
  expect(screen.getByText("保留部分回复")).toBeTruthy();
  expect(screen.getByText(/回复中断，已保留收到的文字/)).toBeTruthy();
});

test.each([
  ["length", null, /cut short at the output limit/],
  [
    "length",
    "回答达到输出长度限制，内容已截断。请缩小问题范围后重试。",
    /cut short at the output limit/,
  ],
  ["content_filter", null, /provider filtered/],
] as const)(
  "partial responses have one visible notice for %s with %s",
  (finishReason, warning, pattern) => {
    setLanguagePreference("en");
    reply({
      status: "complete",
      response: { finishReason, text: "原文", sources: [], warning },
    });
    expect(screen.getAllByText(pattern)).toHaveLength(1);
    expect(screen.getByText("原文")).toBeTruthy();
  },
);

test("only recognized diagnostic lines are localized", () => {
  const text =
    "模型服务返回 HTTP 503\n等待模型首字时连接中断。\n日志：等待模型首字时连接中断。";
  expect(systemMessage(text)).toBe(text);
  setLanguagePreference("en");
  expect(systemMessage(text)).toBe(
    "The model provider returned HTTP 503.\nThe connection was lost before any answer text arrived.\n日志：等待模型首字时连接中断。",
  );
});
