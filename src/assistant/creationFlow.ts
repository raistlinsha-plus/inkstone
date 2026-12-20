import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import type { Reference } from "./ImageEditReference";

export const sizes = ["1280x720", "720x1280"] as const;
export const durations = [4, 8, 12] as const;
export interface ClipOptions {
  size: (typeof sizes)[number];
  duration: (typeof durations)[number];
}
export interface ClipDraft extends ClipOptions {
  prompt: string;
  useImage: boolean;
  image: Reference | null;
  modelReference?: string;
}
export const emptyClip: ClipDraft = {
  prompt: "",
  size: sizes[0],
  duration: durations[0],
  image: null,
  useImage: false,
};
export interface VideoModel {
  reference: string;
  model: string;
  baseUrl: string;
}
export interface VideoRun extends ClipOptions {
  parentRequest?: string;
  id: string;
  modelReference: string;
  model: string;
  prompt: string;
  hasImage: boolean;
  createdAt: number;
  rejectionCode?: number;
  status:
    | "rejected"
    | "unknown"
    | "cleared"
    | "queued"
    | "in_progress"
    | "completed"
    | "failed"
    | "downloaded";
  progress: number;
}
export type ImageRecord = {
  parentRequest?: string;
  thumb?: string | null;
  id: string;
  model: string;
  createdAt: number;
  prompt: string;
};
export type CreationRecord =
  (ImageRecord & { kind: "image" }) | (VideoRun & { kind: "video" });

export const runStatus = (run: VideoRun) =>
  ({
    rejected: t("提交被拒绝", "Submission rejected"),
    unknown: t("受理情况未知", "Submission uncertain"),
    cleared: t("已手动确认未受理", "Manually confirmed absent"),
    queued: t("排队中", "Queued"),
    in_progress: t("正在生成", "Generating"),
    completed: t("待下载", "Ready to download"),
    failed: t("生成失败", "Failed"),
    downloaded: t("已下载", "Downloaded"),
  })[run.status];

export const canCheck = (run: VideoRun) =>
  run.status === "queued" || run.status === "in_progress";

export const clipFromRun = (run: VideoRun): ClipDraft => ({
  prompt: run.prompt,
  size: run.size,
  duration: run.duration,
  useImage: run.hasImage,
  image: null,
  modelReference: run.modelReference,
});

export interface Recipe extends ClipOptions {
  name: string;
  edit: boolean;
  image: string;
  video: string;
}

export const defaults = (): Recipe[] => [
  {
    name: t("动态明信片", "Moving postcard"),
    image: t(
      "沿用照片中的地点和光线，画成有纸张肌理的水彩旅行明信片。保留标志性建筑，画面上不加字。",
      "Turn the photo into a watercolor travel postcard with textured paper, preserving the light and landmarks. No text.",
    ),
    edit: true,
    video: t(
      "固定镜头，让风轻轻吹动景物，保留水彩质感。",
      "Hold the camera still. Add a soft breeze and keep the watercolor texture.",
    ),
    duration: 4,
    size: "1280x720",
  },
  {
    name: t("故事分镜", "Story scene"),
    image: t(
      "夜幕降临，一只小猫从书本后面探出头。定格动画，微缩布景，暖色台灯，浅景深。",
      "A cat peeks over a book at dusk. Miniature stop-motion set, warm desk light and shallow depth of field.",
    ),
    edit: false,
    video: t(
      "镜头缓缓推近，小猫眨眨眼，爪子拨动书页。",
      "Push in slowly. The cat blinks and nudges a page with its paw.",
    ),
    duration: 4,
    size: "720x1280",
  },
  {
    name: t("文章配图", "Editorial illustration"),
    image: t(
      "为下面的段落画一幅简洁的杂志插画。两三种互补色，背景留白，画面不出现文字。\n\n",
      "Illustrate the paragraph below for a magazine. Use a few complementary colors, negative space and no text.\n\n",
    ),
    edit: false,
    video: "",
    duration: 4,
    size: "1280x720",
  },
];

// Only user-authored text and format options travel with a recipe. Never
// serialize an attachment, service selection, key or confirmation.
export function readRecipe(value: unknown): Recipe | undefined {
  if (!value || typeof value !== "object") return;
  const { name, edit, image, video, size, duration } = value as Recipe;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 64 ||
    typeof image !== "string" ||
    image.length > 12000 ||
    typeof video !== "string" ||
    video.length > 8000 ||
    !image.trim() ||
    typeof edit !== "boolean" ||
    !sizes.includes(size) ||
    !durations.includes(duration)
  )
    return;
  return { name: name.trim(), edit, image, video, size, duration };
}
const recipeKey = (projectId: string) => "inkstone.flow.v1." + projectId;
export function loadRecipes(projectId: string): Recipe[] {
  const data = JSON.parse(localStorage.getItem(recipeKey(projectId)) ?? "[]");
  if (!Array.isArray(data) || data.some((value) => !readRecipe(value)))
    throw new Error(
      t(
        "本机模板无法读取，请先检查本地数据。",
        "Local templates are unreadable. Check the saved data.",
      ),
    );
  return data.map((v) => readRecipe(v)!);
}
export function storeRecipes(projectId: string, recipes: Recipe[]) {
  const list = recipes.map(readRecipe);
  if (list.some((v) => !v))
    throw new Error(
      t(
        "请填写模板名称和图片描述。",
        "Add a template name and an image prompt.",
      ),
    );
  localStorage.setItem(recipeKey(projectId), JSON.stringify(list));
}

// Keep history rows cheap without turning thumbnail generation into a
// prerequisite for saving the full candidate.
async function thumbnail(url: string) {
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const c = document.createElement("canvas");
    const scale = Math.min(
      1,
      112 / image.naturalWidth,
      84 / image.naturalHeight,
    );
    c.width = Math.max(1, Math.round(image.naturalWidth * scale));
    c.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#faf9f5";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(image, 0, 0, c.width, c.height);
    const data = c.toDataURL("image/jpeg", 0.62);
    if (data.length <= 8192) return data;
  } catch {
    return;
  }
}

export async function saveCandidate(
  projectId: string,
  version: {
    origin: { requestId: string };
    prompt: string;
    url: string;
    reviewFullImage?: boolean;
    recipe?: Recipe;
  },
) {
  // Intentionally exclude the full input (which may be a private file),
  // masks, raw service output, API settings and save receipts.
  const { url, origin, prompt, reviewFullImage, recipe } = version;
  try {
    return (
      (await invoke<boolean>("creation_put", {
        projectId,
        id: origin.requestId,
        version: {
          url,
          thumb: await thumbnail(url),
          origin,
          prompt,
          reviewFullImage,
          recipe: readRecipe(recipe),
        },
      })) === true
    );
  } catch {
    // The caller retains the result in memory, reports the failed backup
    // and keeps the existing discard/quit guard enabled.
    return false;
  }
}
