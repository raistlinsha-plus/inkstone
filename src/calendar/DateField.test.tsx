// @vitest-environment jsdom
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import ModalDialog from "../ModalDialog";
import { setLanguagePreference } from "../i18n";
import DateField from "./DateField";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T22:30:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setLanguagePreference("zh-CN");
});
const panel = () => within(screen.getByRole("dialog", { name: "选择日期" }));
const input = () => screen.getByLabelText<HTMLInputElement>("计划结束日");
const choose = (label: string) =>
  fireEvent.click(panel().getByRole("button", { name: label }));
const active = () => document.activeElement as HTMLElement;

test("Monday-first calendar shades the inclusive plan, accepts typed dates and protects the enclosing form", () => {
  const save = vi.fn();
  function Example() {
    const [value, setValue] = useState("2026-12-29");
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(value);
        }}
      >
        <label>
          计划结束日
          <DateField
            value={value}
            onChange={setValue}
            rangeStart="2026-12-25"
            rangeEnd={value}
          />
        </label>
        <button type="submit">保存</button>
      </form>
    );
  }
  render(<Example />);
  fireEvent.click(input());
  const days = document.querySelectorAll("[data-day]");
  expect(days).toHaveLength(42);
  expect(days[0].getAttribute("data-day")).toBe("2026-11-30");
  expect(document.querySelectorAll("[data-range]")).toHaveLength(5);
  choose("2026-12-28");
  expect(input().value).toBe("2026-12-28");
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(input(), { target: { value: "2027-02-29" } });
  expect(input().checkValidity()).toBe(false);
  fireEvent.click(screen.getByText("保存"));
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(input(), { target: { value: "2028/02/29" } });
  fireEvent.click(screen.getByText("保存"));
  expect(save).toHaveBeenCalledWith("2028-02-29");
});
test("keyboard navigation crosses months, Escape restores focus and does not close the parent dialog", () => {
  const close = vi.fn(),
    change = vi.fn();
  render(
    <StrictMode>
      <ModalDialog label="任务详情" onClose={close}>
        <DateField
          aria-label="计划结束日"
          value="2026-12-31"
          onChange={change}
        />
      </ModalDialog>
    </StrictMode>,
  );
  fireEvent.keyDown(input(), { key: "ArrowDown" });
  expect(active().dataset.day).toBe("2026-12-31");
  fireEvent.keyDown(active(), { key: "ArrowRight" });
  expect(active().dataset.day).toBe("2027-01-01");
  fireEvent.keyDown(active(), { key: "PageDown" });
  expect(active().dataset.day).toBe("2027-02-01");
  fireEvent.keyDown(active(), { key: "Escape", keyCode: 229 });
  expect(panel().getByText("2027年2月")).toBeTruthy();
  fireEvent.keyDown(active(), { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(active()).toBe(input());
  fireEvent.keyDown(active(), { key: "Escape" });
  expect(close).toHaveBeenCalledTimes(1);
});
test("timed edits keep wall-clock values and require explicit confirmation", () => {
  const change = vi.fn();
  render(
    <DateField
      aria-label="计划结束日"
      value="2026-12-31T22:45"
      type="datetime-local"
      onChange={change}
    />,
  );
  expect(input().value).toBe("2026-12-31 22:45");
  fireEvent.click(input());
  choose("下个月");
  choose("2027-01-01");
  const clock = panel().getByLabelText<HTMLInputElement>("时间");
  expect(clock.value).toBe("22:45");
  fireEvent.change(clock, { target: { value: "25:60" } });
  expect(panel().getByText("确定").matches(":disabled")).toBe(true);
  expect(change).not.toHaveBeenCalled();
  fireEvent.change(clock, { target: { value: "08:05" } });
  choose("确定");
  expect(change).toHaveBeenCalledWith("2027-01-01T08:05");
});
test("navigation respects minimum day and avoids clearing a required value", () => {
  const change = vi.fn();
  render(
    <DateField
      aria-label="计划结束日"
      value="2026-12-31"
      min="2026-12-25"
      required
      onChange={change}
    />,
  );
  fireEvent.click(input());
  expect(panel().queryByText("清除")).toBeNull();
  expect(
    panel().getByRole("button", { name: "2026-12-24" }).matches(":disabled"),
  ).toBe(true);
  expect(
    panel().getByRole("button", { name: "上个月" }).matches(":disabled"),
  ).toBe(true);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
});
test("quick dates use the supplied time zone and explicit interface language", () => {
  setLanguagePreference("en");
  const change = vi.fn();
  render(
    <DateField
      aria-label="Due"
      value="2027-01-06"
      timeZone="Asia/Shanghai"
      onChange={change}
    />,
  );
  const field = screen.getByLabelText("Due");
  fireEvent.click(field);
  expect(screen.getByText("January 2027")).toBeTruthy();
  fireEvent.click(screen.getByText("Tomorrow"));
  expect(change).toHaveBeenLastCalledWith("2026-12-18");
  fireEvent.click(field);
  fireEvent.click(screen.getByText("Clear"));
  expect(change).toHaveBeenLastCalledWith("");
});
