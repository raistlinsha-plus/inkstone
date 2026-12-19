// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import StudioWorks from "./StudioWorks";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
const alpha = { id: "a", model: "ink", createdAt: 1, prompt: "Alpha" };
const beta = {
  id: "b",
  model: "ink",
  createdAt: 2,
  prompt: "Beta",
  parentRequest: "a",
};
const work = {
  id: "work",
  name: "海边",
  assets: ["a", "b"],
  adopted: "b",
  revision: 1,
  updatedAt: 10,
};
const inventory = {
  works: 1,
  images: 2,
  videos: 1,
  loose: 1,
  pending: 1,
  local: 0,
  issues: [],
  blocked: [],
};
const props = {
  projectId: "test",
  space: "Local",
  focus: "",
  add: "",
  select: vi.fn(),
  onImage: vi.fn(),
  onVideo: vi.fn(),
  busy: false,
  setBusy: vi.fn(),
  unsaved: { current: false },
};
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => {
  let list: (typeof work)[] = [];
  vi.mocked(invoke).mockImplementation(async (command, data) => {
    const args = data as { action: string; work: typeof work; id: string };
    if (command === "creation_list") return [alpha, beta];
    if (command === "creation_get") return { key: args.id };
    if (command === "video_list")
      return [{ id: "processing", status: "queued", prompt: "remote" }];
    if (command === "studio_work") {
      if (args.action === "list") return list;
      if (args.action === "coverage") return inventory;
      if (args.action === "save") return { ...args.work, revision: 1 };
      if (args.action === "export") return true;
      if (args.action === "import") {
        list = [work];
        return work;
      }
    }
    throw Error(command);
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("saves an adopted edit, shows its parent and reopens comparisons without resending prompts", async () => {
  render(<StudioWorks {...props} />);
  fireEvent.change(await screen.findByLabelText(/作品名称/), {
    target: { value: "海边" },
  });
  expect(screen.queryByText("remote")).toBeNull();
  click(/Alpha/);
  click(/Beta/);
  fireEvent.click(screen.getAllByText("采用")[1]);
  expect(props.unsaved.current).toBe(true);
  click("保存作品");
  await screen.findByText("作品已保存");
  expect(screen.getByText(/源自 #1/)).toBeTruthy();
  expect(props.unsaved.current).toBe(false);
  expect(invoke).toHaveBeenCalledWith(
    "studio_work",
    expect.objectContaining({
      projectId: "test",
      action: "save",
      work: expect.objectContaining({
        name: "海边",
        assets: ["a", "b"],
        adopted: "b",
      }),
    }),
  );
  for (const button of screen.getAllByText("对照")) fireEvent.click(button);
  click(/并排查看/);
  await waitFor(() =>
    expect(props.onImage).toHaveBeenCalledWith(
      expect.objectContaining(beta),
      { key: "b" },
      false,
      { item: expect.objectContaining(alpha), version: { key: "a" } },
    ),
  );
  expect(vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)).not.toContain(
    "image_generation_preview",
  );
});
it("keeps unsaved picks when the user declines; imports a fresh copy, branches and exports locally", async () => {
  render(<StudioWorks {...props} add="a" />);
  await screen.findByText("Alpha");
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  click("导入作品包");
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(props.unsaved.current).toBe(true);
  click("导入作品包");
  await screen.findByText(/已导入为独立副本/);
  expect(props.unsaved.current).toBe(false);
  expect(screen.getByText("已采用")).toBeTruthy();
  click("导出作品包");
  await screen.findByText("已导出作品包");
  fireEvent.click(screen.getAllByText("分支改图")[0]);
  await waitFor(() =>
    expect(props.onImage).toHaveBeenCalledWith(
      expect.objectContaining(alpha),
      { key: "a" },
      true,
      undefined,
    ),
  );
});

it.each([
  ["studio_work", "作品"],
  ["creation_list", "图片"],
  ["video_list", "视频"],
])(
  "keeps recovery reachable on %s failure and reloads the list",
  async (source, label) => {
    const prior = vi.mocked(invoke).getMockImplementation()!;
    let fail = true;
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      const list =
        cmd === "studio_work" && (args as { action: string }).action === "list";
      if (fail && cmd === source && (cmd !== "studio_work" || list))
        throw Error("offline");
      if (list) return [work];
      return prior(cmd, args);
    });
    render(<StudioWorks {...props} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "未能读取" + label,
    );
    for (const name of ["导入作品包", "导出作品包", "重新读取"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    if (source === "video_list") {
      click("导出作品包");
      await screen.findByText("已导出作品包");
      fireEvent.click(screen.getAllByText("打开")[0]);
      await waitFor(() => expect(props.onImage).toHaveBeenCalled());
    }
    if (source === "creation_list") {
      expect(
        (screen.getByLabelText(/作品名称/) as HTMLInputElement).disabled,
      ).toBe(true);
      expect(
        (screen.getByRole("button", { name: "删除作品" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      expect(screen.getByText(/已保留原有分组/)).toBeTruthy();
    }
    fail = false;
    click("重新读取");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText("已采用")).toBeTruthy();
    expect(
      (screen.getByLabelText(/作品名称/) as HTMLInputElement).disabled,
    ).toBe(false);
  },
);

it("exports a verified split folder with loose assets and restores independent copies", async () => {
  const prior = vi.mocked(invoke).getMockImplementation()!;
  const result = {
    parts: 2,
    works: 1,
    assets: 3,
    issues: [],
    digest: "1234567890abcdef",
  };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "studio_work") {
      switch ((args as { action: string }).action) {
        case "list":
          return [work];
        case "backup":
          return { ...result, folder: "Inkstone-Studio-test" };
        case "recover":
          return { ...result, focus: work.id };
      }
    }
    return prior(cmd, args);
  });
  render(<StudioWorks {...props} />);
  await screen.findByText(/1 个作品 · 3 份素材 · 1 个待取回/);
  fireEvent.click(screen.getByText("创作迁移"));
  click("导出本空间创作");
  await screen.findByText("Inkstone-Studio-test");
  expect(invoke).toHaveBeenCalledWith("studio_work", {
    action: "backup",
    projectId: "test",
    work: null,
  });
  click("分卷导出当前作品");
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("studio_work", {
      action: "backup",
      projectId: "test",
      work,
    }),
  );
  click("恢复分卷副本");
  await screen.findByText(/已校验并恢复副本.*2 卷，1 个作品，3 份素材/);
  expect(invoke).toHaveBeenCalledWith("studio_work", {
    action: "recover",
    projectId: "test",
    work: null,
  });
});
