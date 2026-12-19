import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";

export async function pasteNoteImagePath(documentId: string, file: File) {
  const error = t(
    "请粘贴不超过 8 MB 的静态图片。",
    "Paste a still image up to 8 MB.",
  );
  if (file.size > 8 * 1024 * 1024) throw Error(error);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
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
    return await invoke<string>("note_paste_image", { documentId, png });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function pasteNoteImage(documentId: string, file: File) {
  const path = await pasteNoteImagePath(documentId, file);
  return `![${t("粘贴的图片", "Pasted image")}](${path})`;
}
