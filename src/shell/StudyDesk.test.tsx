// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { recentDocuments, oldNotes, recentKey } from "./deskActivity";
import StudyDesk from "./StudyDesk";
import {
  rememberStartup,
  restoreLocation,
  rememberLocation,
  initializeFreshRail,
} from "./workLocation";
import { setAppearance, initializeAppearance } from "../platform/appearance";
import { searchHistory } from "../space/quickSearch";
vi.mock("../space/quickSearch", () => ({
  searchHistory: vi.fn(async () => []),
  searchTasks: async () => [],
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  delete document.documentElement.dataset.appearance;
  delete document.documentElement.dataset.theme;
});
const doc = {
  projectId: "p",
  id: "a",
  title: "a.md",
  status: "ready" as const,
  path: "a.md",
  updated: 1,
  opened: 2,
  source: "",
};
const library = {
  projects: [
    { id: "p", title: "Test" },
    { id: "archived", title: "old", archived: true },
  ],
  pendingImports: [],
  documents: [
    doc,
    { ...doc, id: "b", projectId: "archived" },
    { ...doc, id: "c", status: "trashed" as const },
    { ...doc, id: "m", path: "x.board.md" },
    { ...doc, id: "i", source: "original.pdf" },
    { ...doc, id: "o", projectId: "other" },
  ],
};
const props = {
  project: "p",
  library,
  libraryId: "l",
  name: "Test",
  suspended: false,
  busy: false,
  back: vi.fn(),
  write: vi.fn(),
  file: vi.fn(),
  map: vi.fn(),
  chat: vi.fn(),
  settings: vi.fn(),
  documents: vi.fn(),
  open: vi.fn(),
};
test("a fresh library starts in chat and explicit destinations do not overwrite history", () => {
  initializeFreshRail();
  expect(restoreLocation(false).destination).toBe("chat");
  expect(localStorage.getItem("inkstone:rail:ai-first")).toBe("true");
  rememberStartup("books");
  expect(restoreLocation(false).destination).toBe("books");
  rememberLocation({
    destination: "chat",
    project: "p",
    conversation: "chat1",
  });
  rememberStartup("desk");
  expect(restoreLocation(true).destination).toBe("desk");
  expect(restoreLocation(true, true)).toEqual({
    destination: "chat",
    project: "p",
    conversation: "chat1",
  });
  rememberStartup("calendar");
  expect(restoreLocation(false).destination).toBe("calendar");
});
test("revisiting only includes visible ordinary local notes in one active space", () => {
  expect(oldNotes(library, "p", [])).toEqual([doc]);
  expect(oldNotes(library, "p", ["a"])).toEqual([]);
  expect(recentDocuments(library, "archived")).toEqual([]);
  localStorage.setItem("inkstone:positions-disabled", "1");
  expect(recentDocuments(library, "p")).toEqual([]);
});
test("hidden recent items suppress history requests, current titles and rediscovery", () => {
  localStorage.setItem(recentKey, "1");
  render(<StudyDesk {...props} suspended currentTitle="do not reveal" />);
  expect(searchHistory).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("do not reveal");
  expect(document.body.textContent).not.toContain("a.md");
  fireEvent.keyDown(screen.getByRole("main"), { key: "Escape" });
  expect(props.back).toHaveBeenCalledOnce();
});
test("the recent list has four extra items and opens by stable ID", async () => {
  const documents = Array.from({ length: 10 }, (_, i) => ({
    ...doc,
    id: "n" + i,
    title: i + ".md",
    path: i + ".md",
    opened: i + 1,
  }));
  const { container } = render(
    <StudyDesk {...props} library={{ ...library, documents }} />,
  );
  expect(await screen.findByRole("heading", { name: "9.md" })).toBeTruthy();
  expect(container.querySelectorAll(".study-row")).toHaveLength(4);
  fireEvent.click(container.querySelector(".study-go")!);
  expect(props.open).toHaveBeenCalledWith({
    kind: "file",
    path: "9.md",
    documentId: "n9",
  });
});
test.each([
  ["rain", "dark"],
  ["paper", "light"],
] as const)(
  "palette %s inherits the correct preview contrast",
  (palette, mode) => {
    setAppearance(palette);
    delete document.documentElement.dataset.appearance;
    initializeAppearance();
    expect(document.documentElement.dataset.appearance).toBe(palette);
    expect(document.documentElement.dataset.theme).toBe(mode);
  },
);
