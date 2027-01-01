// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "./i18n";
import { latestCheck, recordCheck, DataCoverage } from "./library/DataCoverage";
import BackupDialog from "./BackupDialog";
const api = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: api.open }));
const receipt = {
  createdAt: 101,
  checkedAt: 202,
  manifestHash: "a".repeat(64),
};
beforeEach(() => {
  setLanguagePreference("zh-CN");
  api.invoke.mockReset();
  api.open.mockReset();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});
test("device receipts are library-scoped and do not cache notes, file locations or content", () => {
  const result = {
    ...receipt,
    path: "/private/file.zip",
    notes: ["private text"],
  };
  recordCheck("L", result);
  expect(latestCheck("L")).toEqual(receipt);
  expect(latestCheck("another")).toBeUndefined();
  expect(JSON.stringify(localStorage)).not.toContain("private");
});
test("known missing and changed references are separate from archive integrity", () => {
  render(
    <DataCoverage
      value={{
        ...receipt,
        coverage: {
          projects: 2,
          documents: 3,
          trashed: 1,
          assets: 2,
          versions: 5,
          drafts: 2,
          personalTasks: 0,
          assistant: true,
          companion: false,
          wiki: false,
          chunkRules: true,
          desks: 1,
          deskRefs: 4,
          deskMissing: 1,
          readingLinks: 2,
          readingMissing: 0,
          readingChanged: 1,
          unreadable: 0,
        },
      }}
    />,
  );
  expect(screen.getByText(/案头引用.*3 \/ 4/)).toBeTruthy();
  expect(screen.getByText(/读书摘录.*1 \/ 2/)).toBeTruthy();
  expect(screen.getByText(/包中没有.*同伴记录库.*专题库/)).toBeTruthy();
});
test("a missing item halts snapshot creation without replacing the verified receipt", async () => {
  api.open.mockResolvedValue("/demo");
  api.invoke.mockResolvedValue({
    projects: 1,
    documents: 1,
    drafts: 0,
    files: 3,
    totalBytes: 512,
    maxTotal: 1000,
    maxFiles: 100,
    maxFile: 900,
    location: "/data",
    issues: ["缺少说明文件"],
  });
  recordCheck("L", receipt);
  render(
    <BackupDialog
      libraryId="L"
      projects={[{ id: "a", title: "练习" }]}
      documentCount={1}
      onClose={vi.fn()}
      onPrepare={async () => true}
      onBusy={vi.fn()}
    />,
  );
  expect(screen.getByRole("dialog", { name: "我的数据与备份" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "选择父目录" }));
  const create = screen.getByRole("button", {
    name: "生成并校验备份",
  }) as HTMLButtonElement;
  await waitFor(() => expect(create.disabled).toBe(false));
  fireEvent.click(create);
  await screen.findByText("缺少说明文件");
  expect(
    api.invoke.mock.calls.some(([cmd]) => cmd === "library_create_backup"),
  ).toBe(false);
  expect(latestCheck("L")).toEqual(receipt);
});
test("restore previews bind to the manifest that the user verified", async () => {
  api.open
    .mockResolvedValueOnce("/out/first.zip")
    .mockResolvedValueOnce("/out");
  api.invoke.mockImplementation(async (cmd) => {
    if (cmd === "library_validate_backup")
      return {
        ...receipt,
        path: "/out/first.zip",
        valid: true,
        files: 8,
        totalBytes: 200,
        schemaVersion: 4,
        issues: [],
        warnings: [],
      };
    throw Error("所选备份已变化，请重新校验后再预演。");
  });
  render(
    <BackupDialog
      libraryId="synthetic"
      onClose={vi.fn()}
      onPrepare={async () => true}
      onBusy={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "选择备份包" }));
  await screen.findByDisplayValue("/out/first.zip");
  fireEvent.click(screen.getByRole("button", { name: "校验清单与文件" }));
  await screen.findByText("备份校验通过");
  fireEvent.click(screen.getByRole("button", { name: "选择恢复父目录" }));
  const restore = screen.getByRole("button", {
    name: "生成恢复预演副本",
  }) as HTMLButtonElement;
  await waitFor(() => expect(restore.disabled).toBe(false));
  fireEvent.click(restore);
  await screen.findByText(/所选备份已变化/);
  expect(api.invoke).toHaveBeenLastCalledWith("library_restore_backup", {
    path: "/out/first.zip",
    target: "/out/Inkstone恢复预演",
    manifestHash: receipt.manifestHash,
  });
  expect(latestCheck("synthetic")).toEqual(receipt);
});

test("work history and personal templates are independently opt-in and estimates use the chosen scope", async () => {
  api.open.mockResolvedValue("/demo");
  api.invoke.mockImplementation(async (cmd: string) =>
    cmd === "library_backup_estimate"
      ? {
          files: 1,
          totalBytes: 512,
          maxTotal: 1000,
          maxFile: 900,
          maxFiles: 10,
          projects: 1,
          documents: 1,
          drafts: 0,
          location: "/data",
          issues: [],
        }
      : {
          ...receipt,
          mode: "backup",
          path: "/demo/history.zip",
          files: 1,
          totalBytes: 512,
          warnings: [],
        },
  );
  render(
    <BackupDialog
      onClose={vi.fn()}
      onPrepare={async () => true}
      onBusy={vi.fn()}
    />,
  );
  const history = screen.getByRole("checkbox", {
    name: "本机工作历史",
  }) as HTMLInputElement;
  const templates = screen.getByRole("checkbox", {
    name: "个人工作模板",
  }) as HTMLInputElement;
  expect(history.checked || templates.checked).toBe(false);
  fireEvent.click(history);
  fireEvent.click(screen.getByRole("button", { name: "预估备份容量" }));
  await waitFor(() => expect(history.disabled).toBe(false));
  expect(api.invoke).toHaveBeenCalledWith("library_backup_estimate", {
    work: { history: true, templates: false },
  });
  fireEvent.click(templates);
  fireEvent.click(screen.getByRole("button", { name: "选择父目录" }));
  const create = screen.getByRole("button", {
    name: "生成并校验备份",
  }) as HTMLButtonElement;
  await waitFor(() => expect(create.disabled).toBe(false));
  fireEvent.change(screen.getByLabelText("备份文件名"), {
    target: { value: "history.zip" },
  });
  fireEvent.click(create);
  await screen.findByText("备份已生成并校验");
  expect(api.invoke).toHaveBeenCalledWith("library_create_backup", {
    target: "/demo/history.zip",
    work: { history: true, templates: true },
  });
});
