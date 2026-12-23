import { expect, test } from "vitest";
import type { LibraryView } from "../library";
import type { SearchResult } from "../types";
import { answerTopicHints } from "./answerTopic";

const hash = "a".repeat(64);
const view: LibraryView = {
  projects: [{ id: "p", title: "测试" }],
  documents: ["a", "b", "c"].map((id) => ({
    id,
    projectId: id === "c" ? "other" : "p",
    path: id + ".md",
    title: id,
    source: "markdown",
    updated: 0,
    opened: 0,
    status: "ready",
  })),
  pendingImports: [],
};

test("topics start with current space document coordinates and never forward prose", () => {
  const local = {
    path: "b.md",
    startLine: 3,
    endLine: 4,
    hash,
    text: "not forwarded",
  };
  const external = {
    kind: "document",
    projectId: "p",
    id: "a:2-3",
    label: "a",
    citation: 2,
    documentId: "a",
    contentHash: hash,
  };
  const choices = [
    { ...local, path: "c.md" },
    { ...local, hash: "truncated" },
    { ...local, startLine: 0 },
    { ...local, documentId: "removed" },
    { ...local, external: { ...external, projectId: "other" } },
    { ...local, external: { ...external, kind: "web" } },
    local,
    { ...local, startLine: 4 },
    { external },
  ] as SearchResult[];
  expect(answerTopicHints("p", view, choices)).toEqual([
    { documentId: "b", startLine: 3, endLine: 4, hash },
    { documentId: "a", startLine: 2, endLine: 3, hash },
  ]);
  const archived = {
    ...view,
    projects: [{ ...view.projects[0], archived: true }],
  };
  expect(answerTopicHints("p", archived, choices)).toEqual([]);
});
