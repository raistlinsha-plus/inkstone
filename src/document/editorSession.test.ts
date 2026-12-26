// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";
import {
  forgetEditorSession,
  readEditorSession,
  resumeEditorSession,
  saveEditorSession,
  setPositionsEnabled,
} from "./editorSession";

afterEach(() => localStorage.clear());

test("switching documents does not inherit the other document's position", () => {
  saveEditorSession("space", "a.md", "source", { selection: 88, scroll: 42 });
  saveEditorSession("space", "a.md", "split");
  expect(readEditorSession("space")).toEqual({
    path: "a.md",
    mode: "split",
    selection: 88,
    scroll: 42,
  });
  saveEditorSession("space", "b.md", "visual");
  expect(readEditorSession("space")).toEqual({
    path: "b.md",
    mode: "visual",
    selection: 0,
    scroll: 0,
  });
  expect(readEditorSession("another-space")).toBeUndefined();
});

test("malformed preferences do not block restoring a valid document path", () => {
  localStorage.setItem(
    "inkstone:session:space",
    '{"path":"old.txt","mode":"bad","selection":-3,"scroll":"4"}',
  );
  expect(readEditorSession("space")).toEqual({
    path: "old.txt",
    mode: undefined,
    selection: 0,
    scroll: 0,
  });
  localStorage.setItem("inkstone:session:space", "{");
  expect(readEditorSession("space")).toBeUndefined();
});

test("a reversed rich selection survives reopening the same mode and is dropped on mode change", () => {
  const visual = { head: 9, anchor: 14 };
  saveEditorSession("space", "a.md", "visual", {
    selection: 8,
    scroll: 120,
    visual,
  });
  saveEditorSession("space", "a.md", "visual");
  expect(readEditorSession("space")).toMatchObject({ visual, scroll: 120 });
  saveEditorSession("space", "a.md", "source");
  expect(readEditorSession("space")?.visual).toBeUndefined();
  saveEditorSession("space", "a.md", "source", { selection: 2, anchor: 6 });
  expect(readEditorSession("space")).toMatchObject({ selection: 2, anchor: 6 });
});

test("saved positions use stable identity and exact version, never document text", () => {
  const position = {
    selection: 7,
    scroll: 33,
    expectedContent: "private excerpt",
  };
  saveEditorSession("s", "old.md", "source", position, {
    documentId: "a",
    hash: "v1",
  });
  saveEditorSession(
    "s",
    "b.md",
    "source",
    { selection: 3 },
    { documentId: "b", hash: "v2" },
  );
  expect(resumeEditorSession("s", "new.md", "a", "v1")).toMatchObject({
    selection: 7,
    scroll: 33,
  });
  expect(resumeEditorSession("s", "old.md", "other", "v1")).toBeUndefined();
  expect(resumeEditorSession("s", "old.md", "a", "changed")).toBeUndefined();
  expect(resumeEditorSession("other", "old.md", "a", "v1")).toBeUndefined();
  expect(localStorage.getItem("inkstone:session:s")).not.toContain(
    "private excerpt",
  );
  forgetEditorSession("s", "new.md", "a");
  expect(resumeEditorSession("s", "old.md", "a", "v1")).toBeUndefined();
  expect(readEditorSession("s")?.documentId).toBe("b");
});

test("external folders use scoped paths, cap retention and can clear or opt out", () => {
  for (let i = 0; i < 21; i++)
    saveEditorSession(
      "s",
      i + ".md",
      "source",
      { selection: i },
      { hash: "same" },
    );
  expect(resumeEditorSession("s", "0.md", undefined, "same")).toBeUndefined();
  expect(resumeEditorSession("s", "1.md", undefined, "same")?.selection).toBe(
    1,
  );
  expect(resumeEditorSession("s", "2.md", "managed", "same")).toBeUndefined();
  localStorage.setItem("inkstone:draft", "unsaved");
  saveEditorSession("other", "secret.md", "source");
  expect(setPositionsEnabled(false)).toBe(true);
  saveEditorSession("s", "secret.md", "source");
  expect(readEditorSession("s")).toBeUndefined();
  expect(localStorage.getItem("inkstone:session:other")).toContain("secret.md");
  expect(localStorage.getItem("inkstone:draft")).toBe("unsaved");
  expect(setPositionsEnabled(true)).toBe(true);
  expect(readEditorSession("s")?.path).not.toBe("secret.md");
  expect(readEditorSession("other")?.path).toBe("secret.md");
});
