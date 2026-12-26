// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { test, expect, vi, afterEach } from "vitest";
import ReplaceReview from "./ReplaceReview";
afterEach(cleanup);
test("review every Markdown match and skip the final URL without expanding replacement tokens", () => {
  const original = "a ".repeat(30) + "https://a";
  const onApply = vi.fn();
  render(
    <ReplaceReview
      original={original}
      current={original}
      term="a"
      replacement="$&"
      onApply={onApply}
      close={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /下一页|Next page/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /31/ }));
  fireEvent.click(
    screen.getByRole("button", { name: /替换已选|Replace selected/ }),
  );
  expect(onApply).toHaveBeenCalledWith("$& ".repeat(30) + "https://a");
});
test("changed source cannot commit an old review", () => {
  const f = vi.fn();
  render(
    <ReplaceReview
      original="a"
      current="a2"
      term="a"
      replacement="b"
      onApply={f}
      close={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /全部替换|Replace all/ }));
  expect(f).not.toHaveBeenCalled();
});
