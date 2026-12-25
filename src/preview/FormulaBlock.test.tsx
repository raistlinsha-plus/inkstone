// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import FormulaBlock from "./FormulaBlock";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
test("only wide previews receive keyboard focus, without masking MathML", () => {
  let update = () => {};
  const stopped = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        update = callback;
      }
      observe() {}
      disconnect = stopped;
    },
  );
  const { container, unmount } = render(<FormulaBlock source="x^2" />);
  const span = container.firstElementChild as HTMLElement;
  expect(span.querySelector("math")).toBeTruthy();
  expect(span.getAttribute("aria-label")).toBeNull();
  Object.defineProperty(span, "scrollWidth", { value: 500 });
  update();
  expect(span.tabIndex).toBe(0);
  span.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
  );
  expect(span.scrollLeft).toBe(60);
  Object.defineProperty(span, "clientWidth", { value: 501 });
  update();
  expect(span.hasAttribute("tabindex")).toBe(false);
  expect(span.hasAttribute("role")).toBe(false);
  unmount();
  expect(stopped).toHaveBeenCalled();
});
