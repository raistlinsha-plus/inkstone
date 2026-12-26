import { createPortal } from "react-dom";
import ModalDialog from "../ModalDialog";
import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import {
  ArrowRight,
  BookMarked,
  Check,
  Clapperboard,
  Film,
  History,
  ImagePlus,
  PanelsTopLeft,
  Play,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { translate as t, systemMessage } from "../i18n";
import {
  type CreationRecord,
  type Recipe,
  type VideoRun,
  type ClipOptions,
  type ImageRecord,
  defaults,
  durations,
  sizes,
  loadRecipes,
  storeRecipes,
  runStatus,
} from "./creationFlow";
import "./creation-studio.css";
import { KeepWork } from "../companion/StudyGifts";

export type StudioTab = "shots" | "image" | "video" | "flow" | "history" | "works";
export function DeskTabs({
  tab,
  change,
  disabled,
}: {
  tab: StudioTab;
  change: (v: StudioTab) => void;
  disabled: boolean;
}) {
  return (
    <div className="studio-nav" role="group" aria-label={t("创作室", "Studio")}>
      {(
        [
          ["image", ImagePlus, t("图片", "Image")],
          ["video", Clapperboard, t("视频", "Video")],
          ["shots", Film, t("分镜","Shots")],
          ["flow", PanelsTopLeft, t("创作流程", "Workflows")],
          ["history", History, t("最近创作", "Recent")],
          ["works", BookMarked, t("作品", "Works")],
        ] as const
      ).map(([key, Icon, label]) => (
        <button
          key={key}
          type="button"
          disabled={disabled}
          onClick={() => change(key)}
          aria-pressed={tab === key}
        >
          <Icon size={16} />
          {label}
        </button>
      ))}
    </div>
  );
}

export function VideoOptions({
  value,
  change,
  disabled,
}: {
  value: ClipOptions;
  change: (opts: ClipOptions) => void;
  disabled: boolean;
}) {
  return (
    <div className="studio-options">
      <label>
        {t("画幅", "Format")}
        <select
          value={value.size}
          disabled={disabled}
          onChange={(e) =>
            change({
              duration: value.duration,
              size: e.target.value as ClipOptions["size"],
            })
          }
        >
          {sizes.map((s, i) => (
            <option value={s} key={s}>
              {i === 0 ? t("横屏", "Landscape") : t("竖屏", "Portrait")} ·{" "}
              {s.replace("x", " × ")}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("时长", "Duration")}
        <select
          value={value.duration}
          disabled={disabled}
          onChange={(e) =>
            change({
              size: value.size,
              duration: Number(e.target.value) as ClipOptions["duration"],
            })
          }
        >
          {durations.map((n) => (
            <option key={n} value={n}>
              {n + t(" 秒", " s")}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function Recipes({
  projectId,
  recipe,
  setRecipe,
  apply,
}: {
  projectId: string;
  recipe: Recipe;
  setRecipe: (v: Recipe) => void;
  apply: () => void;
}) {
  const [error, setError] = useState("");
  const [prior, setPrior] = useState<Recipe>();
  const [pendingRecipe, setPendingRecipe] = useState<Recipe>();
  const [saved, setSaved] = useState<Recipe[] | undefined>();
  const [notice, setNotice] = useState("");
  useEffect(() => {
    try {
      setSaved(loadRecipes(projectId));
    } catch (e) {
      setError(String(e));
    }
  }, [projectId]);
  function patch(changes: Partial<Recipe>) {
    setRecipe({ ...recipe, ...changes });
    setNotice("");
  }
  async function persist(remove = false) {
    if (!saved) return;
    const name = recipe.name.trim();
    const found = saved.some((s) => s.name === name);
    if (
      found &&
      !(await confirm(
        remove
          ? t(
              "删除本机模板「" + name + "」？",
              "Delete local template “" + name + "”?",
            )
          : t(
              "更新同名模板「" + name + "」？",
              "Update saved template “" + name + "”?",
            ),
        {
          kind: "warning",
          okLabel: remove ? t("删除", "Delete") : t("更新", "Update"),
          cancelLabel: t("取消", "Cancel"),
        },
      ))
    )
      return;
    const next = saved.filter((s) => s.name !== name);
    if (!remove) next.unshift({ ...recipe, name });
    try {
      storeRecipes(projectId, next);
      setSaved(next);
      setNotice(
        remove
          ? t("已删除本机模板", "Local template deleted")
          : t("已保存到本机", "Saved locally"),
      );
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <>
      <div className="studio-picker">
        <label>
          {t("套用模板", "Start from")}
          <select
            value=""
            onChange={(e) => {
              const [section, n] = e.target.value.split("/");
              const value = (section === "preset" ? defaults() : saved)?.[
                Number(n)
              ];
              if (value) setPendingRecipe(value);
            }}
          >
            <option value="" disabled>
              {t("选择创作模板…", "Choose a template…")}
            </option>
            <optgroup label={t("内置", "Built in")}>
              {defaults().map((s, i) => (
                <option key={i} value={"preset/" + i}>
                  {s.name}
                </option>
              ))}
            </optgroup>
            {!!saved?.length && (
              <optgroup label={t("我的模板", "My templates")}>
                {saved.map((s, i) => (
                  <option key={i} value={"local/" + i}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {pendingRecipe && createPortal(<ModalDialog label={t("核对模板内容","Review template")} onClose={()=>setPendingRecipe(undefined)}>
          <h2>{t("核对模板内容","Review template")} · {pendingRecipe.name}</h2>
          <p>{t("确认后将替换模板名称、图片与视频描述、尺寸和时长，不会提交生成请求。","Applying replaces the name, prompts, size and duration. No generation request will be sent.")}</p>
          <p><strong>{pendingRecipe.edit ? t("需重选参考图","Reselect a reference image") : t("文字生图","Text to image")}</strong></p>
          <blockquote>{pendingRecipe.image}</blockquote>
          <p><strong>{t("视频","Video")} · {pendingRecipe.size} · {pendingRecipe.duration}s</strong></p>
          <blockquote>{pendingRecipe.video || t("仅生成图片","Image only")}</blockquote>
          <div className="modal-actions">
            <button type="button" className="button" data-autofocus onClick={()=>setPendingRecipe(undefined)}>{t("保留当前描述","Keep current prompts")}</button>
            <button type="button" className="button primary" onClick={() => {setPrior(recipe);patch(pendingRecipe);setPendingRecipe(undefined);}}>{t("确认套用","Apply template")}</button>
          </div>
        </ModalDialog>,document.body)}
        <label>
          {t("模板名称", "Template name")}
          <input
            maxLength={64}
            value={recipe.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
      </div>
      <div className="studio-steps">
        <section>
          <h3>
            <span>1</span>
            {t("准备画面", "Prepare the image")}
          </h3>
          <div className="image-gen-mode">
            <button
              type="button"
              aria-pressed={!recipe.edit}
              onClick={() => patch({ edit: false })}
            >
              {t("文字生图", "From text")}
            </button>
            <button
              type="button"
              aria-pressed={recipe.edit}
              onClick={() => patch({ edit: true })}
            >
              {t("参考图改图", "Edit an image")}
            </button>
          </div>
          <textarea
            aria-label={t("流程图片描述", "Workflow image prompt")}
            rows={3}
            maxLength={12000}
            value={recipe.image}
            onChange={(e) => patch({ image: e.target.value })}
          />
        </section>
        <section>
          <h3>
            <span>2</span>
            {t("挑选候选图", "Choose an image")}
          </h3>
          <small>
            {t(
              "确认画面后可继续修改，或用这张图生成短片。",
              "Review your options, refine one, or use it to make a clip.",
            )}
          </small>
        </section>
        <section>
          <h3>
            <span>3</span>
            {t("让画面动起来", "Add motion")}
            <small>{t("可选", "Optional")}</small>
          </h3>
          <textarea
            aria-label={t("流程视频描述", "Workflow motion prompt")}
            rows={2}
            maxLength={8000}
            value={recipe.video}
            placeholder={t(
              "镜头和动作描述，留空仅生成图片",
              "Camera and movement. Leave blank for an image only.",
            )}
            onChange={(e) => patch({ video: e.target.value })}
          />
          {!!recipe.video.trim() && (
            <VideoOptions value={recipe} change={patch} disabled={false} />
          )}
        </section>
      </div>
      <small>
        {t(
          "模板仅保存文字与格式。每一步由你确认，可单独重试。",
          "Templates keep text and formats only. Review and rerun each step independently.",
        )}
      </small>
      {error && (
        <p className="image-gen-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <span className="studio-notice" role="status">
          <Check size={14} />
          {notice}
        </span>
      )}
      <footer>
        {prior && <button type="button" onClick={() => { setRecipe(prior); setPrior(undefined); }}>
          {t("撤销套用","Undo template")}
        </button>}
        {saved?.some((s) => s.name === recipe.name.trim()) && (
          <button type="button" onClick={() => void persist(true)}>
            <Trash2 size={15} />
            {t("删除模板", "Delete template")}
          </button>
        )}
        <button
          type="button"
          disabled={!saved || !recipe.name.trim() || !recipe.image.trim()}
          onClick={() => void persist()}
        >
          <Save size={15} />
          {t("保存模板", "Save template")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!recipe.image.trim() || !recipe.name.trim()}
          title={recipe.edit ? t("带入描述和格式，需重选参考图，不会自动发送","Use prompts and format. Reselect a reference. No request is sent.") : t("仅带入描述和格式，不会自动发送","Use prompts and format only. No request is sent.")}
          onClick={apply}
        >
          {t("设置第一步", "Prepare first step")}
          <ArrowRight size={15} />
        </button>
      </footer>
    </>
  );
}

export function RecentCreations({
  projectId,
  space,
  onOpenImage,
  onOpenVideo,
  onRemoveImage,
  onRemoveVideo,
}: {
  projectId: string;
  space: string;
  onOpenImage: (record: ImageRecord, version: unknown) => void;
  onOpenVideo: (run: VideoRun) => void;
  onRemoveImage: (id: string) => void;
  onRemoveVideo: (id: string) => void;
}) {
  const [items, setItems] = useState<CreationRecord[] | null>(null);
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState<"all" | "image" | "video">("all");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(36);
  useEffect(() => setLimit(36), [search, filter]);
  const [busy, setBusy] = useState(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    let valid = true;
    setError("");
    setItems(null);
    void Promise.allSettled([
      invoke<ImageRecord[]>("creation_list", { projectId }),
      invoke<VideoRun[]>("video_list", { projectId }),
    ]).then(([images, videos]) => {
      if (!valid) return;
      const all: CreationRecord[] = [];
      if (images.status === "fulfilled")
        for (const row of images.value ?? [])
          all.push({ ...row, kind: "image" });
      if (videos.status === "fulfilled")
        for (const row of videos.value ?? [])
          all.push({ ...row, kind: "video" });
      if (images.status === "rejected" || videos.status === "rejected")
        setError(
          t(
            "部分创作记录未能读取。请重试。",
            "Some records could not be loaded. Try again.",
          ),
        );
      setItems(all.sort((a, b) => b.createdAt - a.createdAt));
    });
    return () => {
      valid = false;
      alive.current = false;
    };
  }, [projectId, reload]);
  const [deleting, setDeleting] = useState<CreationRecord>();
  const list = useRef<HTMLUListElement>(null);
  async function act(item: CreationRecord, remove = false) {
    if (busy) return;
    setBusy(true);
    const args = { projectId, id: item.id };
    try {
      if (remove) {
        setDeleting(undefined);
        const index = Math.max(0, matches?.indexOf(item) ?? 0);
        await invoke(
          item.kind === "image" ? "creation_remove" : "video_remove",
          args,
        );
        if (item.kind === "image") onRemoveImage(item.id);
        else onRemoveVideo(item.id);
        setItems((old) => old?.filter((x) => x !== item) ?? []);
        requestAnimationFrame(() => {
          const buttons = list.current?.querySelectorAll<HTMLButtonElement>("li > button:first-child");
          if (buttons?.length) buttons[Math.min(index, buttons.length - 1)]?.focus();
          else document.querySelector<HTMLInputElement>(".studio-bar input[type=search]")?.focus();
        });
      } else if (item.kind === "image") {
        const version = await invoke("creation_get", args);
        if (alive.current) onOpenImage(item, version);
      } else onOpenVideo(item);
    } catch (e) {
      setError(systemMessage(String(e)));
    } finally {
      setBusy(false);
    }
  }
  const matches = items?.filter(
    (x) =>
      (filter === "all" || x.kind === filter) &&
      (x.prompt + " " + x.model)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <div className="studio-bar">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t("搜索最近创作", "Search recent work")}
          placeholder={t("搜索描述或模型…", "Search prompt or model…")}
        />
        <select
          aria-label={t("作品类型", "Type")}
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
        >
          <option value="all">{t("全部", "All")}</option>
          <option value="image">{t("图片", "Image")}</option>
          <option value="video">{t("视频", "Video")}</option>
        </select>
        <button
          type="button"
          aria-label={t("刷新记录", "Refresh")}
          disabled={busy}
          onClick={() => setReload((n) => n + 1)}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      <small>
        {space} ·{" "}
        {t(
          "本机创作记录包含描述和结果。打开记录不会重新生成。",
          "Local history includes prompts and results. Opening a record won't regenerate it.",
        )}
      </small>
      {error && (
        <p className="image-gen-error" role="alert">
          {error}
        </p>
      )}
      {!items ? (
        <p role="status">{t("读取本机记录…", "Loading local records…")}</p>
      ) : matches?.length ? (
        <>
          {deleting && createPortal(<ModalDialog label={t("删除记录","Delete record")} onClose={() => setDeleting(undefined)}>
            <h2>{t("删除记录","Delete record")} · {deleting.model}</h2>
            {deleting.kind === "image" && deleting.thumb?.startsWith("data:image/jpeg;base64,") &&
              <img width="80" height="80" alt="" src={deleting.thumb}/>}
            <p>{deleting.prompt}</p>
            <p>{deleting.kind === "video" ? t("删除本机记录和已下载的视频。导出文件和笔记副本保留。","Remove the local record and downloaded clip. Exports and notebook copies remain.")
              : t("删除本机候选图及描述。已保存的空间文件、导出文件和笔记副本保留。","Remove this local candidate and prompt. Saved files, exports and note copies remain.")}</p>
            <div className="modal-actions">
              <button type="button" data-autofocus onClick={() => setDeleting(undefined)}>{t("取消","Cancel")}</button>
              <button type="button" className="danger" onClick={() => void act(deleting, true)}>{t("删除","Delete")}</button>
            </div>
          </ModalDialog>,document.body)}
          <ul className="studio-list" ref={list}>
            {matches.slice(0, limit).map((item) => (
              <li key={item.kind + item.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(item)}
                >
                  <div className="studio-thumb">
                    {item.kind === "image" ? (
                      typeof item.thumb === "string" &&
                      item.thumb.startsWith("data:image/jpeg;base64,") ? (
                        <img src={item.thumb} alt="" loading="lazy" />
                      ) : (
                        <ImagePlus size={19} />
                      )
                    ) : (
                      <Play size={18} />
                    )}
                  </div>
                  <span>
                    <strong>{item.prompt}</strong>
                    <small>
                      {item.model} · {new Date(item.createdAt).toLocaleString()}
                      {item.kind === "video" && " · " + runStatus(item)}
                      {item.kind === "video" && ["queued","completed","unknown","in_progress"].includes(item.status) &&
                        t(" · 订单待核实或取回，暂不能删除"," · Check or download the pending job before deleting")}
                    </small>
                  </span>
                </button>
                {(item.kind==="image" || item.status==="downloaded") && <KeepWork projectId={projectId} id={item.id} kind={item.kind}/>}
                <button
                  type="button"
                  className="studio-delete"
                  aria-label={
                    t("删除记录", "Delete record") +
                    " " +
                    item.prompt.slice(0, 24)
                  }
                  disabled={
                    busy ||
                    (item.kind === "video" &&
                      (item.status === "completed" ||
                        item.status === "unknown" ||
                        item.status === "queued" ||
                        item.status === "in_progress"))
                  }
                  onClick={() => setDeleting(item)}
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
          {limit < matches.length && (
            <button
              type="button"
              className="studio-more"
              onClick={() => setLimit((n) => n + 36)}
            >
              {t("显示更多", "Show more")} · {limit} / {matches.length}
            </button>
          )}
        </>
      ) : (
        !error && (
          <div className="studio-empty">
            <History size={24} />
            {items.length
              ? t("没有匹配的创作", "No matching work")
              : t(
                  "生成的图片和视频任务会在这里等你",
                  "Your images and video jobs will appear here.",
                )}
          </div>
        )
      )}
    </>
  );
}
