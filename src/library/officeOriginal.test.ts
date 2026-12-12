import { expect, test } from "vitest";
import { officeImportLink } from "./officeOriginal";

test("retained file links resolve inside their own document only", () => {
  const relative = `assets/inkstone-source-${"b".repeat(64)}.pdf`;
  expect(officeImportLink("documents/one/a.md", `documents/one/${relative}`))
    .toEqual({ documentId: "one", relative });
  expect(officeImportLink("documents/one/a.md", `documents/two/${relative}`)).toBeUndefined();
  expect(officeImportLink("documents/one/a.md", "documents/one/assets/other.pdf")).toBeUndefined();
  expect(officeImportLink("notes.md", relative)).toBeUndefined();
});
