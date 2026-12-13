// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import WritingStart, { writingActions } from "./WritingStart";
afterEach(cleanup);
it("only prepares instructions and keeps the selected audience and source boundary", () => {
  const apply = vi.fn(),
    meeting = vi.fn();
  render(
    <WritingStart
      initial="请周五带上门票"
      disabled={false}
      source="活动说明"
      onApply={apply}
      onMeeting={meeting}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "写作" }));
  fireEvent.click(screen.getByText("通知与邮件"));
  fireEvent.change(screen.getByLabelText("读者与篇幅"), {
    target: { value: "来宾，三句话" },
  });
  fireEvent.click(screen.getByLabelText("附配图建议"));
  fireEvent.click(screen.getByLabelText("提取待办"));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("放入对话"));
  const text = apply.mock.calls[0][0];
  expect(text).toContain("来宾，三句话");
  expect(text).toContain("周五带上门票");
  expect(text).toContain("出处");
  expect(writingActions(text)).toEqual({ image: true, task: true });
  expect(meeting).not.toHaveBeenCalled();
});
it("does not offer explicitly unwanted steps", () => {
  expect(writingActions("写短文，不要配图，不要提醒我")).toEqual({
    image: false,
    task: false,
  });
  expect(writingActions("改成给客户的通知，配一张插画并提醒我确认")).toEqual({
    image: true,
    task: true,
  });
});
