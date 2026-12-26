// @vitest-environment jsdom
import { afterEach, test, expect, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { setLanguagePreference } from "../i18n";
import Workbench, { money } from "./Workbench";
const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));
afterEach(() => {
  cleanup();
  ipc.mockReset();
  setLanguagePreference("zh-CN");
});
const docs = ["a", "b", "c"].map((id, i) => ({
  id,
  title: id + ".md",
  projectId: i === 2 ? "other" : "s",
  source: "",
  updated: 0,
  opened: 0,
  path: id + ".md",
  status: "ready" as const,
}));
test("sub-cent precision is never silently introduced or rounded via a float", () => {
  expect(money(120050n, "de-DE")).toBe("1.200,50");
  expect(money(-900719925474099199n, "en")).toBe("−9,007,199,254,740,991.99");
});
test("reads the chosen space, tracks selected evidence, previews exact edits and requires a separate create and undo", async () => {
  setLanguagePreference("en");
  const refresh = vi.fn();
  ipc
    .mockResolvedValueOnce({
      sources: docs.slice(0, 2),
      token: "R",
      rows: [
        {
          doc: "a",
          quote: "Budget: CNY 100",
          kind: "budget",
          fen: "10000",
          line: 1,
        },
        {
          doc: "b",
          quote: "Budget: CNY 145",
          kind: "budget",
          fen: "14500",
          line: 1,
        },
        { doc: "a", quote: "Risk: rain", kind: "against", line: 2, fen: null },
        { doc: "b", quote: "Task: rent", kind: "task", line: 3, fen: null },
      ],
    })
    .mockResolvedValueOnce({ body: "Rendered", receipt: "ticket" })
    .mockResolvedValueOnce({
      created: true,
      receipt: "ticket",
      title: "review.md",
      indexed: true,
    })
    .mockResolvedValueOnce({ indexed: true });
  render(
    <Workbench
      project="s"
      documents={docs}
      initial={["a", "b", "c"]}
      busy={false}
      refresh={refresh}
    />,
  );
  const button = (name: string | RegExp) =>
    screen.getAllByRole("button", { name })[0];
  expect(screen.queryByText("c.md")).toBeNull();
  fireEvent.click(button(/Read & compare/));
  await screen.findByText("+¥45");
  expect(ipc.mock.calls[0][1].request.ids).toEqual(["a", "b"]);
  fireEvent.click(screen.getByRole("checkbox", { name: "Risk: rain" }));
  fireEvent.click(button("Add task"));
  fireEvent.click(button("Preview work note"));
  await screen.findByText("Rendered");
  expect(refresh).not.toHaveBeenCalled();
  const req = ipc.mock.calls[1][1].request;
  expect(req.picked).toEqual([0, 1, 3]);
  expect(req.summary).not.toContain("rain");
  expect(req.tasks).toEqual([{ title: "rent", due: "", source: 3 }]);
  fireEvent.click(button("Create note"));
  await screen.findByText("review.md");
  expect(ipc.mock.calls[2][1].request.receipt).toBe("ticket");
  expect(refresh).toHaveBeenCalledOnce();
  fireEvent.click(button("Undo note"));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(ipc.mock.calls[3][1].request).toEqual({
    project: "s",
    action: "undo",
    receipt: "ticket",
  });
});

test("inspect sources in place and preserve edited tasks until explicitly removed", async () => {
  setLanguagePreference("en");
  const open = vi.fn();
  ipc.mockResolvedValueOnce({
    sources: docs.slice(0, 1),
    token: "R",
    rows: [
      {
        doc: "a",
        quote: "Task: rent",
        kind: "task",
        line: 2,
        fen: null,
        before: "Booking",
        after: "By Friday",
      },
    ],
  });
  const { container } = render(
    <Workbench
      project="s"
      documents={docs}
      initial={["a"]}
      busy={false}
      open={open}
      refresh={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Read & compare/ }));
  const marker = await screen.findByText(/a.md · L2/);
  fireEvent.click(marker);
  expect(marker.closest("details")?.open).toBe(true);
  expect(screen.getByText("By Friday")).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add task" }));
  const title = container.querySelector<HTMLInputElement>(".wk-task input")!;
  fireEvent.change(title, { target: { value: "Call library" } });
  const selected = container.querySelector<HTMLInputElement>(".wk-line input")!;
  expect(selected.checked && selected.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Open source" }));
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(title.value).toBe("Call library");
  fireEvent.click(screen.getByRole("button", { name: "Remove 1" }));
  expect(selected.disabled).toBe(false);
  fireEvent.click(selected);
  expect(selected.checked).toBe(false);
  expect(ipc).toHaveBeenCalledTimes(1);
});

test("decision preserves distinct passages and opposing evidence from one source", async () => {
  setLanguagePreference("en");
  ipc.mockResolvedValueOnce({
    sources: [{ ...docs[0], hash: "hash" }],
    token: "R",
    rows: [
      { doc: "a", quote: "Budget: CNY 100", kind: "budget", fen: "10000", line: 2 },
      { doc: "a", quote: "Risk: rain", kind: "against", fen: null, line: 4 },
      { doc: "a", quote: "Support: indoors", kind: "support", fen: null, line: 5 },
    ],
  }).mockResolvedValueOnce({references: []});
  render(<Workbench project="s" documents={docs} initial={["a"]} busy={false} refresh={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name:/Read & compare/}));
  fireEvent.click(await screen.findByRole("button", {name:"Record decision"}));
  await waitFor(() => expect(ipc).toHaveBeenCalledTimes(2));
  expect(ipc.mock.calls[1][1].draft.anchors.map((a: any) => [a.documentId, a.startLine, a.role]))
    .toEqual([["a",2,"context"],["a",4,"against"],["a",5,"support"]]);
});

test("reordering source chips changes the submitted order and same-note budgets require review",async()=>{
  setLanguagePreference("en");
  ipc.mockResolvedValueOnce({sources:docs.slice(0,2),token:"R",rows:[1,2].map(line=>({
    doc:"b",quote:"CNY "+line,kind:"budget",fen:String(line*100),line
  }))});
  render(<Workbench project="s" documents={docs} initial={["a","b"]} busy={false} refresh={vi.fn()} />);
  fireEvent.click(screen.getByRole("button",{name:"Move up b.md"}));
  fireEvent.click(screen.getByRole("button",{name:/Read & compare/}));
  const check=await screen.findByRole("checkbox",{name:/Both amounts are from the same note/});
  expect(ipc.mock.calls[0][1].request.ids).toEqual(["b","a"]);
  const preview=screen.getAllByRole("button",{name:"Preview work note"})[0] as HTMLButtonElement;
  expect(preview.disabled).toBe(true);
  fireEvent.click(check);
  expect(preview.disabled).toBe(false);
});
