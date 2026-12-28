// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { useImageInsertion } from "./useImageInsertion";
import { pasteNoteImage } from "../library/pasteNoteImage";

vi.mock("../library/pasteNoteImage", () => ({ pasteNoteImage: vi.fn() }));
const save = vi.mocked(pasteNoteImage);
const file = new File(["sample"], "sample.png", { type: "image/png" });
const image = "![sample](./sample.png)";
const insert = vi.fn(),
  focus = vi.fn();
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function Fixture({
  id = "first",
  text = "abc",
  load = async () => file,
}: {
  id?: string;
  text?: string;
  load?: () => Promise<File | undefined>;
}) {
  const capture = () => ({
    content: text,
    insert: (value: string) => insert(id, text, value),
  });
  const { addImage, status } = useImageInsertion({
    documentId: id,
    path: id,
    viewKey: id,
    capture,
    current: () => text,
    focus,
    onError: vi.fn(),
  });
  return (
    <>
      <button onClick={() => void addImage(capture(), load)}>Pick</button>
      {status}
    </>
  );
}
const pick = () => fireEvent.click(screen.getByText("Pick"));
test("picker cancellation restores focus and writes nothing", async () => {
  render(<Fixture load={async () => undefined} />);
  pick();
  await waitFor(() => expect(focus).toHaveBeenCalledOnce());
  expect(save).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
test("pending insert cannot write into a different note with identical content", async () => {
  let finish!: (value: string) => void;
  save.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<Fixture />);
  pick();
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  view.rerender(<Fixture id="second" />);
  await act(async () => finish(image));
  expect(insert).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
});
test("manual cancellation masks late success", async () => {
  let finish!: (value: string) => void;
  save.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<Fixture />);
  pick();
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByText("取消"));
  await act(async () => finish(image));
  expect(insert).not.toHaveBeenCalled();
});
test("failed insert retains saved attachment for explicit retry at a new cursor", async () => {
  insert.mockImplementationOnce(() => {
    throw Error("stale");
  });
  save.mockResolvedValue(image);
  const view = render(<Fixture />);
  pick();
  await screen.findByRole("alert");
  view.rerender(<Fixture text="new" />);
  fireEvent.click(screen.getByText("在光标处重试"));
  await waitFor(() =>
    expect(insert).toHaveBeenLastCalledWith("first", "new", image),
  );
  expect(save).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
});
test("retry after an attachment error reuses the file", async () => {
  save.mockRejectedValueOnce(Error("disk full")).mockResolvedValueOnce(image);
  render(<Fixture />);
  pick();
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("在光标处重试"));
  await waitFor(() => expect(insert).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith("first", file, "first");
});
