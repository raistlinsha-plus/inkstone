// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { afterEach, test, expect, vi } from "vitest";
import { setLanguagePreference } from "../i18n";
import NoticePractice from "./NoticePractice";
afterEach(() => {
  cleanup();
  setLanguagePreference("zh-CN");
});
test("an archived practice destination requires a new choice, preserving the user's task", async () => {
  setLanguagePreference("en");
  const save = vi.fn().mockResolvedValue(undefined);
  const one = { id: "1", title: "First" },
    two = { id: "2", title: "Second" };
  const renderPractice = (archived: boolean) => (
    <NoticePractice
      spaces={[one, { ...two, archived }]}
      initialProject="2"
      close={vi.fn()}
      save={save}
    />
  );
  const { rerender } = render(renderPractice(false));
  fireEvent.click(screen.getByRole("button", { name: /Friday/ }));
  fireEvent.click(screen.getByRole("button", { name: "Apply revision" }));
  const task = screen.getByRole<HTMLInputElement>("textbox");
  fireEvent.change(task, { target: { value: "Call Alex" } });
  const destination = screen.getByRole<HTMLSelectElement>("combobox", {
    name: "Save to space",
  });
  expect(destination.value).toBe("2");
  rerender(renderPractice(true));
  const submit = screen.getByRole<HTMLButtonElement>("button", {
    name: "Save and open new note",
  });
  expect(screen.getByRole("alert").textContent).toContain("unavailable");
  expect(destination.value).toBe("");
  expect(task.value).toBe("Call Alex");
  expect(submit.disabled).toBe(true);
  fireEvent.click(submit);
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(destination, { target: { value: "1" } });
  fireEvent.click(submit);
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      "1",
      expect.stringContaining(".md"),
      expect.stringContaining("Call Alex"),
    ),
  );
});
