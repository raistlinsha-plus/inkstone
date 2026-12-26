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

test("browsing exits directly, edited tasks survive Escape and only an explicit discard ends practice", async () => {
  const close = vi.fn(), save = vi.fn();
  render(<NoticePractice spaces={[{id:"a", title:"手记"}]} initialProject="a" close={close} save={save}/>);
  fireEvent.click(screen.getByLabelText("关闭练习"));
  expect(close).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button",{name:/周五/}));
  fireEvent.click(screen.getByText("应用这处修订"));
  fireEvent.change(screen.getByRole("textbox"), {target:{value:"保留的练习任务"}});
  fireEvent.keyDown(screen.getByRole("textbox"),{key:"Escape"});
  fireEvent.click(await screen.findByRole("button",{name:"继续练习"}));
  expect(screen.getByDisplayValue("保留的练习任务")).toBeTruthy();
  expect(close).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("撤销修订"));
  fireEvent.click(screen.getByLabelText("关闭练习"));
  fireEvent.click(screen.getByRole("button",{name:"放弃练习"}));
  expect(close).toHaveBeenCalledTimes(2);
  expect(save).not.toHaveBeenCalled();
});
