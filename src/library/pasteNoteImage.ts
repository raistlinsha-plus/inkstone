import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";

export async function selectLocalImage(path?: string) {
  const selection =
    path ??
    (await open({
      multiple: false,
      directory: false,
      title: t("插入本地图片", "Insert local image"),
      filters: [
        {
          name: t("图片", "Images"),
          extensions: ["png", "jpg", "jpeg", "webp"],
        },
      ],
    }));
  if (!selection || typeof selection !== "string") return;
  const bytes = await invoke<ArrayBuffer>("note_selected_image", {
    path: selection,
  });
  const header = new Uint8Array(bytes);
  const type =
    header[0] === 137
      ? "image/png"
      : header[0] === 255
        ? "image/jpeg"
        : "image/webp";
  return new File([bytes], selection.split(/[\\/]/).pop() || "image", { type });
}

export async function pasteNoteImagePath(
  documentId: string | undefined,
  file: File,
  documentPath?: string,
) {
  const error = t(
    "请粘贴不超过 8 MB 的静态图片。",
    "Paste a still image up to 8 MB.",
  );
  if (file.size > 8 * 1024 * 1024) throw Error(error);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw Error(
        t(
          "无法解码图片，请选择 PNG、JPEG 或 WebP。",
          "Choose a readable PNG, JPEG or WebP image.",
        ),
      );
    });
    const width = img.naturalWidth,
      height = img.naturalHeight;
    if (
      !width ||
      !height ||
      width > 8192 ||
      height > 8192 ||
      width * height > 32e6
    )
      throw Error(error);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error(error);
    ctx.drawImage(img, 0, 0);
    const png = canvas.toDataURL("image/png");
    canvas.width = canvas.height = 1;
    if (!png.startsWith("data:image/png;") || png.length > 11200000)
      throw Error(error);
    return await invoke<string>("note_paste_image", {
      documentId,
      documentPath,
      png,
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function pasteNoteImage(
  documentId: string | undefined,
  file: File,
  documentPath?: string,
) {
  const path = await pasteNoteImagePath(documentId, file, documentPath);
  const label = file.name
    .replace(/\.(?:png|jpeg|jpg|webp)$/i, "")
    .replace(/[\[\]\\\r\n]+/g, " ")
    .trim()
    .slice(0, 90);
  const alt =
    label && !/^image$/i.test(label) ? label : t("粘贴的图片", "Pasted image");
  return `![${alt}](${path})`;
}
