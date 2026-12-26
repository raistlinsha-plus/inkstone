import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronUp,
  ChevronDown,
  Plus,
  Copy,
  Trash2,
  Download,
  Film,
  Save,
  Undo2,
  ImagePlus,
  RefreshCw,
} from "lucide-react";
import { translate as t, systemMessage } from "../i18n";
import type {
  ClipOptions,
  ClipDraft,
  ImageRecord,
  VideoRun,
} from "./creationFlow";
import { runStatus } from "./creationFlow";
import { VideoOptions } from "./CreationDesk";
import "./storyboard.css";
type Shot = ClipOptions & { prompt: string; frame: string | null };
type Reel = { revision: number; title: string; shots: Shot[] };
const blank = (): Shot => ({
  size: "1280x720",
  duration: 4,
  prompt: "",
  frame: null,
});
export function moveShot<T>(shots: T[], index: number, to: number) {
  if (to < 0 || to >= shots.length || index < 0 || index >= shots.length)
    return shots;
  const rows = shots.slice();
  rows.splice(to, 0, ...rows.splice(index, 1));
  return rows;
}
export default function Storyboard({
  projectId,
  dirty,
  busy,
  setBusy,
  start,
  inspect,
  clip,
}: {
  projectId: string;
  dirty: { current: boolean };
  busy: boolean;
  setBusy: (b: boolean) => void;
  start: (d: ClipDraft) => void;
  inspect: (r: VideoRun) => void;
  clip: ClipDraft;
}) {
  const [draft, set] = useState<Reel>(),
    [images, frames] = useState<ImageRecord[]>([]),
    [jobs, runs] = useState<VideoRun[]>([]);
  const [index, select] = useState(0),
    [error, fail] = useState(""),
    [message, say] = useState(""),
    [retry, reload] = useState(0);
  const [undo, remember] = useState<{ reel: Reel; index: number }>();
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    fail("");
    dirty.current = false;
    Promise.all([
      invoke<Reel>("studio_reel", { projectId, change: null }),
      invoke<ImageRecord[]>("creation_list", { projectId }),
      invoke<VideoRun[]>("video_list", { projectId }),
    ])
      .then(([d, i, j]) => {
        if (!live) return;
        set(d);
        frames(i);
        runs(j);
      })
      .catch((e) => live && fail(systemMessage(String(e))));
    return () => {
      live = false;
      dirty.current = false;
    };
  }, [projectId, retry, dirty]);
  if (!draft)
    return error ? (
      <div role="alert">
        {error}{" "}
        <button onClick={() => reload(retry + 1)}>{t("重试", "Retry")}</button>
      </div>
    ) : (
      <p>{t("读取本地分镜…", "Loading shots…")}</p>
    );
  const { shots } = draft,
    s = shots[index],
    duration = shots.reduce((a, b) => a + b.duration, 0);
  const frame = images.find((i) => i.id === s?.frame);
  const matches = (s: Shot | undefined) => s?.prompt.trim()
    ? jobs
        .filter(
          (j) =>
            j.prompt === s.prompt.trim() &&
            j.size === s.size &&
            j.duration === s.duration &&
            (j.parentRequest ?? null) === s.frame &&
            (!j.hasImage || !!j.parentRequest),
        )
        .sort((a, b) => b.createdAt - a.createdAt)
    : [];
  const existing = matches(s);
  const pending = existing.find((job) =>
    ["queued", "in_progress", "unknown", "completed"].includes(job.status),
  );
  const previous = pending ?? existing[0];
  function edit(next: Reel, structural = false, to = index) {
    if (structural && draft) remember({ reel: draft, index });
    else if (undo && undo.reel.shots.length <= next.shots.length) remember(undefined);
    set(next);
    select(Math.max(0, Math.min(to, next.shots.length - 1)));
    fail("");
    say("");
    dirty.current = true;
  }
  const patch = (v: Partial<Shot>) =>
    edit({
      ...draft,
      shots: shots.map((x, i) => (i === index ? { ...x, ...v } : x)),
    });
  const add = (v: Shot) =>
    edit({ ...draft, shots: [...shots, v] }, true, shots.length);
  const move = (d: number) =>
    edit(
      { ...draft, shots: moveShot(shots, index, index + d) },
      true,
      index + d,
    );
  async function action(which: "save" | "export" | "start" | "inspect") {
    if (!draft || busy || lock.current) return;
    lock.current = true;
    setBusy(true);
    fail("");
    say("");
    try {
      let saved = draft;
      if (dirty.current) {
        saved = await invoke<Reel>("studio_reel", { projectId, change: draft });
        dirty.current = false;
        set(saved);
        remember(undefined);
        say(t("已保存到本空间", "Saved in this space"));
      }
      if (
        which === "export" &&
        (await invoke<boolean>("studio_reel_export", {
          projectId,
          revision: saved.revision,
        }))
      )
        say(t("已导出分镜包", "Storyboard exported"));
      if (which === "inspect" && previous) inspect(previous);
      if (which === "start" && s && !pending) {
        const ref = s.frame
          ? await invoke<{ url: string }>("creation_get", {
              projectId,
              id: s.frame,
            })
          : null;
        if (s.frame && !ref?.url?.startsWith("data:image/"))
          throw Error(
            t("首帧已移除，请重新选择。", "Choose another first frame."),
          );
        start({
          prompt: s.prompt,
          size: s.size,
          duration: s.duration,
          useImage: !!ref,
          image: ref
            ? {
                url: ref.url,
                name: frame?.prompt || "Frame",
                parentRequest: s.frame!,
              }
            : null,
        });
      }
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const full = shots.length >= 48;
  return (
    <>
      <fieldset className="reel" disabled={busy}>
        <div className="reel-title">
          <input
            aria-label={t("分镜名称", "Storyboard title")}
            value={draft.title}
            maxLength={100}
            placeholder={t("未命名分镜", "Untitled storyboard")}
            onChange={(e) => edit({ ...draft, title: e.target.value })}
          />
          <small>
            {shots.length} / 48 · {duration} s
          </small>
          <button disabled={full} onClick={() => add(blank())}>
            <Plus size={15} />
            {t("镜头", "Shot")}
          </button>
        </div>
        {clip.prompt.trim() && clip.prompt.length <= 4000 && (
          <button
            className="text-button"
            disabled={full}
            onClick={() =>
              add({
                prompt: clip.prompt,
                size: clip.size,
                duration: clip.duration,
                frame: clip.useImage
                  ? (clip.image?.parentRequest ?? null)
                  : null,
              })
            }
          >
            <ImagePlus size={15} />
            {t("从当前视频草稿添加", "Add from video draft")}
            {clip.useImage &&
              !clip.image?.parentRequest &&
              t("（不含外部图片）", " (without external image)")}
          </button>
        )}
        {s ? (
          <div className="reel-layout">
            <div
              className="reel-list"
              role="group"
              aria-label={t("镜头顺序", "Shot order")}
            >
              {shots.map((x, i) => {
                const runs = matches(x);
                const state = runs.some(r => r.status === "downloaded") ? t("本机成片","On device")
                  : runs.some(r => r.status === "completed") ? t("待下载","Download")
                  : runs[0] ? runStatus(runs[0]) : t("未生成","Not generated");
                const thumb = images.find((f) => f.id === x.frame)?.thumb;
                return (
                  <button
                    key={i}
                    aria-pressed={i === index}
                    onClick={() => select(i)}
                  >
                    {thumb ? <img alt="" src={thumb} /> : <Film size={19} />}
                    <span>
                      <small>
                        #{String(i + 1).padStart(2, "0")} · {x.duration}s · {state}
                      </small>
                      <b>{x.prompt || t("新镜头", "New shot")}</b>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="reel-edit">
              <div className="reel-tools">
                <strong>
                  {t("镜头", "Shot")} {index + 1}
                </strong>
                {(
                  [
                    [ChevronUp, t("前移", "Move up"), () => move(-1), !index],
                    [
                      ChevronDown,
                      t("后移", "Move down"),
                      () => move(1),
                      index === shots.length - 1,
                    ],
                    [
                      Copy,
                      t("复制镜头", "Duplicate shot"),
                      () => add({ ...s }),
                      full,
                    ],
                    [
                      Trash2,
                      t("移除此镜头", "Remove shot"),
                      () =>
                        edit(
                          {
                            ...draft,
                            shots: shots.filter((_, i) => i !== index),
                          },
                          true,
                        ),
                      false,
                    ],
                  ] as const
                ).map(([Icon, label, act, disabled]) => (
                  <button
                    key={label}
                    className="icon-button"
                    title={label}
                    aria-label={label}
                    onClick={act}
                    disabled={disabled}
                  >
                    <Icon size={15} />
                  </button>
                ))}
              </div>
              <textarea
                aria-label={t("镜头描述", "Shot description")}
                maxLength={4000}
                rows={4}
                value={s.prompt}
                placeholder={t(
                  "镜头从书页移向窗外，树影轻晃…",
                  "Pan from an open book to the trees outside…",
                )}
                onChange={(e) => patch({ prompt: e.target.value })}
              />
              <label>
                {t("首帧 · 本空间创作", "First frame · this space")}
                <select
                  value={s.frame ?? ""}
                  onChange={(e) => patch({ frame: e.target.value || null })}
                >
                  <option value="">{t("仅用文字", "Text only")}</option>
                  {s.frame && !frame && (
                    <option disabled value={s.frame}>
                      {t("图片已移除", "Image removed")}
                    </option>
                  )}
                  {images.map((v, i) => (
                    <option key={v.id} value={v.id}>
                      {i + 1} · {v.prompt.slice(0, 60)}
                    </option>
                  ))}
                </select>
              </label>
              <VideoOptions value={s} change={patch} disabled={busy} />
              {existing.length > 0 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void action("inspect")}
                >
                  <RefreshCw size={14} />
                  {t("查看同参数记录", "Check matching job")} ·{" "}
                  {runStatus(previous)}
                </button>
              )}
              {pending ? (
                <small>
                  {t(
                    "请先核对之前的任务。未自动重新提交。",
                    "Inspect the previous job first. Nothing has been resubmitted.",
                  )}
                </small>
              ) : (
                <button
                  className="primary"
                  disabled={!s.prompt.trim() || (!!s.frame && !frame)}
                  onClick={() => void action("start")}
                >
                  {existing.length
                    ? t("再做一版，先核对", "Review another version")
                    : t("前往视频核对", "Review in Video")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="reel-empty">
            <Film size={30} />
            <h3>
              {t(
                "先排镜头，再决定拍哪一段",
                "Plan your story before generating",
              )}
            </h3>
            <p>
              {t(
                "写下每个镜头的画面和时长，随时调整顺序。",
                "Describe each shot, set its duration and arrange the sequence.",
              )}
            </p>
            <button className="primary" onClick={() => add(blank())}>
              {t("添加第一个镜头", "Add the first shot")}
            </button>
          </div>
        )}
        <small>
          {t(
            "分镜单独保存在本机。ZIP 为分镜资料包，含描述和所选首帧，不含成片。只有在视频页确认后才发送。",
            "Saved locally. ZIP includes prompts and selected frames, without rendered clips. Only Video confirmation sends a request.",
          )}
        </small>
      </fieldset>
      {error ? (
        <div role="alert">{error}</div>
      ) : (
        message && <small role="status">{message}</small>
      )}
      <footer>
        {undo && (
          <button
            disabled={busy}
            onClick={() => {
              if (undo.reel.shots.length === shots.length + 1) {
                const restored = [...shots];
                restored.splice(undo.index, 0, undo.reel.shots[undo.index]);
                edit({...draft, shots:restored}, false, undo.index);
              } else edit(undo.reel, false, undo.index);
              remember(undefined);
            }}
          >
            <Undo2 size={14} />
            {t("撤销", "Undo")}
          </button>
        )}
        <span style={{ flex: 1 }}>
          {dirty.current ? t("未保存", "Unsaved") : ""}
        </span>
        <button
          disabled={busy || !shots.length}
          onClick={() => void action("export")}
        >
          <Download size={15} />
          {t("导出分镜资料包", "Export storyboard ZIP")}
        </button>
        <button
          className="primary"
          disabled={busy || !dirty.current}
          onClick={() => void action("save")}
        >
          <Save size={15} />
          {t("保存分镜", "Save shots")}
        </button>
      </footer>
    </>
  );
}
