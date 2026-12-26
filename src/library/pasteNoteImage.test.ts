// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { selectLocalImage } from "./pasteNoteImage";
const { open, invoke } = vi.hoisted(() => ({ open: vi.fn(), invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

test("canceling the system picker cannot create an attachment", async () => {
  open.mockResolvedValueOnce(null);
  expect(await selectLocalImage()).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
});
test("a selected image uses scoped binary IPC and actual image type", async () => {
  open.mockResolvedValueOnce("/tmp/示例.jpg");
  invoke.mockResolvedValueOnce(new Uint8Array([137, 80, 78, 71]).buffer);
  const file = await selectLocalImage();
  expect(invoke).toHaveBeenCalledWith("note_selected_image", {
    path: "/tmp/示例.jpg",
  });
  expect([file?.name, file?.type, file?.size]).toEqual([
    "示例.jpg",
    "image/png",
    4,
  ]);
});
test("an out-of-scope drop cannot bypass the backend", async () => {
  invoke.mockRejectedValueOnce(Error("请通过系统选图窗口选择图片"));
  await expect(selectLocalImage("/unavailable")).rejects.toThrow("系统选图");
});
