// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import FailureRecovery from "./FailureRecovery";
import type { Candidate } from "./types";

afterEach(cleanup);
const candidate: Candidate = {
  id: "4eea235b-5a2d-4e46-a225-2323514fd252",
  requestId: "private-name@example.org",
  createdAt: "",
  status: "failed",
  response: null,
  error: "private error / private file",
  modelReference: "ink:model:fixture.private",
  transport: { phase: "waiting", elapsedMs: 1500, httpStatus: 401 },
};

test("failed authentication opens the saved provider and copies only allowlisted fields", async () => {
  const onSettings = vi.fn();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  render(
    <FailureRecovery
      candidate={candidate}
      onSettings={onSettings}
      onError={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("检查本轮模型服务"));
  expect(onSettings).toHaveBeenCalledWith(candidate.modelReference);
  fireEvent.click(screen.getByText("复制诊断"));
  await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
  expect(writeText.mock.calls[0][0]).toBe(
    "阶段 · 等待模型首字\n用时 · 1.5 s\nHTTP · 401\n本地请求编号 · " +
      candidate.id,
  );
});
test("rate limits expose the provider deadline and old answers tolerate absent diagnostics", () => {
  const { rerender } = render(
    <FailureRecovery
      candidate={{
        ...candidate,
        transport: {
          phase: "waiting",
          elapsedMs: 3,
          httpStatus: 429,
          retryAt: 1900000000,
        },
      }}
      onError={vi.fn()}
    />,
  );
  expect(screen.getByText(/服务建议重试时间/)).toBeTruthy();
  expect(screen.queryByText("检查本轮模型服务")).toBeNull();
  rerender(
    <FailureRecovery
      candidate={{ ...candidate, transport: null }}
      onError={vi.fn()}
    />,
  );
  expect(screen.queryByText("请求诊断")).toBeNull();
});

test("a local credential failure before a network attempt can reopen its provider", () => {
  const onSettings = vi.fn();
  render(<FailureRecovery candidate={{...candidate, error:"本机凭据配置无法读取", transport:null}}
    onSettings={onSettings} onError={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name:"检查本轮模型服务"}));
  expect(onSettings).toHaveBeenCalledWith(candidate.modelReference);
});
