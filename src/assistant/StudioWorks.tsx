import { useState, useLayoutEffect, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import {
  BookMarked,
  Check,
  Clapperboard,
  Columns2,
  Download,
  GitBranch,
  ImagePlus,
  Plus,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { translate as t, systemMessage } from "../i18n";
import type { CreationRecord, ImageRecord, VideoRun } from "./creationFlow";
import {
  StudioTransfer,
  inspectStudio,
  type StudioCoverage,
} from "./StudioTransfer";
import "./studio-works.css";

interface Work {
  id: string;
  name: string;
  assets: string[];
  adopted: string | null;
  revision: number;
  updatedAt: number;
}
const empty = (): Work => ({
  id: crypto.randomUUID(),
  name: "",
  assets: [],
  adopted: null,
  revision: 0,
  updatedAt: 0,
});
export const discardWork = () =>
  confirm(
    t(
      "放弃未保存的分镜或作品更改？原来的图片和视频都会保留。",
      "Discard unsaved storyboard or work edits? Original images and videos are kept.",
    ),
    {
      kind: "warning",
      okLabel: t("放弃更改", "Discard"),
      cancelLabel: t("继续编辑", "Keep editing"),
    },
  );

export default function StudioWorks({
  projectId,
  space,
  focus,
  add,
  select,
  onImage,
  onVideo,
  busy,
  setBusy,
  unsaved,
}: {
  projectId: string;
  space: string;
  focus: string;
  add: string;
  select: (id: string) => void;
  onImage: (
    item: ImageRecord,
    version: unknown,
    branch: boolean,
    other?: { item: ImageRecord; version: unknown },
  ) => void;
  onVideo: (run: VideoRun) => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
  unsaved: { current: boolean };
}) {
  const [records, setRecords] = useState<CreationRecord[]>([]);
  const [works, setWorks] = useState<Work[]>([]);
  const [draft, change] = useState<Work>();
  const [message, notice] = useState("");
  const [error, fail] = useState("");
  const [query, search] = useState("");
  const [all, expand] = useState(false);
  const [limit, more] = useState(20);
  const [pending, setPending] = useState<VideoRun[]>([]);
  const [substitute, setSubstitute] = useState<string>();
  const [compare, setCompare] = useState<string[]>([]);
  const live = useRef(false);
  const sequence = useRef(0);
  const [issues, reportIssues] = useState<string[]>([]);
  const [coverage, showCoverage] = useState<StudioCoverage>();
  const active = works.find((w) => w.id === draft?.id);
  const dirty =
    !!draft &&
    (active
      ? JSON.stringify(active) !== JSON.stringify(draft)
      : !!draft.name || !!draft.assets.length);
  useLayoutEffect(() => {
    unsaved.current = dirty;
    return () => {
      unsaved.current = false;
    };
  }, [dirty, unsaved]);
  const call = <T,>(action: string, work?: Work) =>
    invoke<T>("studio_work", { projectId, action, work: work ?? null });
  async function load(id: string, include = "") {
    const turn = ++sequence.current;
    const [groups, frames, videos, summary] = await Promise.allSettled([
      call<Work[]>("list"),
      invoke<ImageRecord[]>("creation_list", { projectId }),
      invoke<VideoRun[]>("video_list", { projectId }),
      inspectStudio(projectId),
    ]);
    if (!live.current || turn !== sequence.current) return;
    const warnings: string[] = [];
    const rows = <T,>(entry: PromiseSettledResult<T[]>, name: string) => {
      if (entry.status === "fulfilled" && Array.isArray(entry.value))
        return entry.value;
      warnings.push(name);
      return [];
    };
    const list = rows(groups, t("作品", "works"));
    const images = rows(frames, t("图片", "images"));
    const clips = rows(videos, t("视频", "videos"));
    setPending(clips.filter(clip => clip.status !== "downloaded"));
    if (summary.status === "rejected")
      warnings.push(t("创作清单", "studio inventory"));
    showCoverage(
      summary.status === "fulfilled" && summary.value?.issues
        ? summary.value
        : undefined,
    );
    reportIssues(warnings);
    const items: CreationRecord[] = [
      ...images.map((item) => ({ ...item, kind: "image" as const })),
      ...clips
        .filter((v) => v.status === "downloaded")
        .map((v) => ({ ...v, kind: "video" as const })),
    ];
    setRecords(items.sort((a, b) => b.createdAt - a.createdAt));
    setWorks(list);
    const target =
      list.find((w) => w.id === id) ?? (include ? undefined : list[0]);
    // Adding to a damaged group would produce an unsavable draft.
    const chosen =
      include &&
      target &&
      (target.assets.some((key) => !items.some((entry) => entry.id === key)) ||
        (summary.status === "fulfilled" &&
          summary.value?.blocked?.includes(target.id)))
        ? undefined
        : target;
    const current = chosen ?? empty();
    select(chosen?.id ?? "");
    const entry = items.find((row) => row.id === include);
    if (entry && !current.assets.includes(entry.id)) {
      change({
        ...current,
        name:
          current.name || entry.prompt.trim().replace(/\s+/g, " ").slice(0, 24),
        assets: [...current.assets, entry.id],
      });
    } else change(current);
    expand(!chosen && !include);
    search("");
    setCompare([]);
    setSubstitute(undefined);
    more(20);
  }
  useEffect(() => {
    live.current = true;
    void load(focus, add).catch((e) => {
      if (live.current) fail(systemMessage(String(e)));
    });
    return () => {
      live.current = false;
      sequence.current++;
    };
  }, [projectId]);
  const lock = useRef(false);
  async function act(job: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    fail("");
    notice("");
    try {
      await job();
    } catch (e) {
      fail(systemMessage(e instanceof Error ? e.message : String(e)));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function switchWork(id: string) {
    if (dirty && !(await discardWork())) return;
    const chosen = works.find((w) => w.id === id);
    change(chosen ?? empty());
    select(id);
    expand(!chosen);
    setCompare([]);
    setSubstitute(undefined);
    search("");
    more(20);
  }
  async function restore() {
    if (dirty && !(await discardWork())) return;
    const restored = await call<Work | null>("import");
    if (!restored) return;
    await load(restored.id);
    select(restored.id);
    notice(
      t(
        "已导入为独立副本，原作品仍然保留。",
        "Imported as a new copy. Originals kept.",
      ),
    );
  }
  if (!draft)
    return error ? (
      <p className="image-gen-error" role="alert">
        {error}
      </p>
    ) : (
      <small>{t("读取本机作品…", "Loading works…")}</small>
    );
  const byId = new Map(records.map((r) => [r.id, r]));
  const chosen = draft.assets
    .map((id) => byId.get(id))
    .filter((item): item is CreationRecord => !!item);
  const omitted = draft.assets.filter((id) => !byId.has(id));
  const shown = (
    all
      ? [...chosen, ...records.filter((row) => !draft.assets.includes(row.id))]
      : chosen
  ).filter((r) =>
    (r.prompt + " " + r.model)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const incomplete =
    !!active &&
    (omitted.length > 0 || !!coverage?.blocked?.includes(active.id));
  const valid =
    !incomplete &&
    !!draft.name.trim() &&
    draft.assets.length > 0 &&
    draft.assets.length <= 64 &&
    !omitted.length;
  const patch = (changes: Partial<Work>) => {
    notice("");
    fail("");
    change({ ...draft, ...changes });
  };
  function remove(id: string) {
    if (!draft) return;
    patch({
      assets: draft.assets.filter((i) => i !== id),
      adopted: id === draft.adopted ? null : draft.adopted,
    });
    setSubstitute(undefined);
    setCompare((prev) => prev.filter((i) => i !== id));
  }
  async function open(item: CreationRecord, branch = false, other?: string, saved = false) {
    if (dirty && !saved) return;
    if (item.kind === "video") {
      onVideo(item);
      return;
    }
    const otherItem = other ? byId.get(other) : undefined;
    const get = (id: string) => invoke("creation_get", { projectId, id });
    const [version, comparison] = await Promise.all([
      get(item.id),
      otherItem ? get(otherItem.id) : undefined,
    ]);
    if (live.current)
      onImage(
        item,
        version,
        branch,
        otherItem?.kind === "image"
          ? { item: otherItem, version: comparison }
          : undefined,
      );
  }
  return (
    <>
      <div className="studio-bar sw-head">
        <BookMarked size={17} />
        <select
          disabled={busy}
          aria-label={t("切换作品", "Switch work")}
          value={active?.id ?? ""}
          onChange={(e) => void act(() => switchWork(e.target.value))}
        >
          {!active && <option value="">{t("新作品", "New work")}</option>}
          {works.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} · {w.assets.length}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(() => switchWork(""))}
        >
          <Plus size={14} />
          {t("新建", "New")}
        </button>
        <button type="button" disabled={busy} onClick={() => void act(restore)}>
          <Upload size={14} />
          {t("导入作品包", "Import ZIP")}
        </button>
      </div>
      <StudioTransfer
        projectId={projectId}
        busy={busy}
        onBusy={setBusy}
        disabled={dirty}
        coverage={coverage}
        issues={issues}
        names={Object.fromEntries([...works.map(w=>[w.id,w.name]),...records.map(r=>[r.id,r.prompt])])}
        pending={pending.map(run=>({id:run.id,label:run.prompt,reason:run.status}))}
        inspect={id => {
          const clip = pending.find(c => c.id === id);
          if (clip) onVideo(clip);
          else if (works.some(w => w.id === id)) void act(() => switchWork(id));
          else if (byId.has(id)) void act(() => open(byId.get(id)!));
        }}
        onReload={async (restored) => {
          fail("");
          notice("");
          await load(restored ?? draft.id);
        }}
        work={!dirty && valid ? active : undefined}
      />
      <label>
        {t("作品名称", "Work title")} · {space}
        <input
          value={draft.name}
          disabled={busy || incomplete}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder={t(
            "例如，海边的明信片",
            "For example, Seaside postcards",
          )}
          maxLength={96}
        />
      </label>
      <div className="studio-bar sw-filter">
        <button
          type="button"
          aria-pressed={!all}
          onClick={() => {
            expand(false);
            search("");
            more(20);
          }}
        >
          {t("已选", "Selected")} {draft.assets.length}
        </button>
        <button
          type="button"
          aria-pressed={all}
          onClick={() => {
            expand(true);
            search("");
            more(20);
          }}
        >
          {t("全部素材", "All assets")} {records.length}
        </button>
        <input
          type="search"
          aria-label={t("筛选素材", "Filter assets")}
          value={query}
          placeholder={t("搜索画面描述…", "Find a prompt…")}
          onChange={(e) => {
            search(e.target.value);
            more(20);
          }}
        />
      </div>
      <div className="studio-compare-slots" aria-label={t("图片对照","Image comparison")}>
        {["A","B"].map((label,i) => {
          const item = byId.get(compare[i]);
          return <button key={label} type="button" disabled={busy || !item} onClick={() => {
            setCompare(old => substitute ? old.map((id,j)=>i===j ? substitute : id) : old.filter((_,j)=>j!==i));
            setSubstitute(undefined);
          }}>
            {substitute ? t("替换","Replace") : ""} {label}
            {item?.kind === "image" && item.thumb?.startsWith("data:image/jpeg;base64,") && <img alt="" width="36" height="36" src={item.thumb}/>}
            <span>{item?.prompt || t("选择图片","Choose image")}</span>
          </button>;
        })}
        {substitute && <button type="button" onClick={() => setSubstitute(undefined)}>{t("取消","Cancel")}</button>}
      </div>
      {incomplete && (
        <small className="studio-notice">
          {t(
            "当前作品有版本暂时无法读取。已保留原有分组，请重新读取或导入副本。",
            "This work is read-only while versions are missing. Reload or import a copy.",
          )}
        </small>
      )}
      {shown.length === 0 ? (
        <div className="studio-empty">
          <ImagePlus size={22} />
          {query.trim()
            ? t(
                "没有匹配的素材，请换个关键词。",
                "No matches. Try a different search.",
              )
            : !records.length && (issues.length || coverage?.issues?.length)
              ? t(
                  "可从作品包或分卷文件夹恢复副本，原素材会保留。",
                  "Import a work or restore copies from a split folder. Existing files are kept.",
                )
              : !records.length
                ? t(
                    "生成候选图或下载短片后，可在这里挑选版本。也可以直接导入作品包。",
                    "Generate an image, download a clip or import a package to begin.",
                  )
                : t(
                    "在全部素材中勾选想保留的图片与短片。",
                    "Select images and clips from All assets.",
                  )}
        </div>
      ) : (
        <div className="sw-rows">
          {shown.slice(0, limit).map((item) => {
            const selected = draft.assets.includes(item.id),
              parent = item.parentRequest
                ? draft.assets.indexOf(item.parentRequest)
                : -1;
            const index = draft.assets.indexOf(item.id);
            return (
              <section key={item.id} className="sw-row" data-picked={selected}>
                <button
                  type="button"
                  className="sw-asset"
                  disabled={
                    busy ||
                    incomplete ||
                    (!selected && draft.assets.length >= 64)
                  }
                  aria-pressed={selected}
                  onClick={() =>
                    selected
                      ? remove(item.id)
                      : patch({ assets: [...draft.assets, item.id] })
                  }
                >
                  <span className="sw-check">
                    {selected ? <Check size={14} /> : <Plus size={14} />}
                  </span>
                  <span className="studio-thumb">
                    {item.kind === "video" ? (
                      <Clapperboard size={18} />
                    ) : item.thumb?.startsWith("data:image/jpeg;base64,") ? (
                      <img alt="" loading="lazy" src={item.thumb} />
                    ) : (
                      <ImagePlus size={17} />
                    )}
                  </span>
                  <span>
                    <b>{item.prompt}</b>
                    <small>
                      {index >= 0 ? "#" + (index + 1) + " · " : ""}
                      {parent >= 0
                        ? t("源自 #", "From #") + (parent + 1) + " · "
                        : ""}
                      {item.model}
                      {item.kind === "video" ? " · " + item.duration + "s" : ""}
                    </small>
                  </span>
                </button>
                {selected && (
                  <div className="sw-row-actions">
                    <button
                      disabled={busy || incomplete}
                      aria-pressed={draft.adopted === item.id}
                      onClick={() =>
                        patch({
                          adopted: draft.adopted === item.id ? null : item.id,
                        })
                      }
                    >
                      <Star
                        size={13}
                        fill={
                          draft.adopted === item.id ? "currentColor" : "none"
                        }
                      />
                      {draft.adopted === item.id
                        ? t("已采用", "Chosen")
                        : t("采用", "Choose")}
                    </button>
                    {item.kind === "image" && (
                      <>
                        <button
                          disabled={busy}
                          aria-pressed={compare.includes(item.id)}
                          onClick={() => {
                            if (compare.length === 2 && !compare.includes(item.id)) setSubstitute(item.id);
                            else {
                              setSubstitute(undefined);
                              setCompare(old => old.includes(item.id) ? old.filter(i=>i!==item.id) : [...old,item.id]);
                            }
                          }}
                        >
                          <Columns2 size={13} />
                          {t("对照", "Compare")}
                        </button>
                        <button
                          disabled={busy || dirty}
                          onClick={() => void act(() => open(item, true))}
                        >
                          <GitBranch size={13} />
                          {t("分支改图", "Branch edit")}
                        </button>
                      </>
                    )}
                    <button
                      disabled={busy || dirty}
                      onClick={() => void act(() => open(item))}
                    >
                      {t("打开", "Open")}
                    </button>
                  </div>
                )}
              </section>
            );
          })}
          {shown.length > limit && (
            <button type="button" onClick={() => more((v) => v + 30)}>
              {t("显示更多", "Show more")}
            </button>
          )}
        </div>
      )}
      <small>
        {t(
          "仅包含选中的图片、已下载短片和相关描述、模板。保存后可对照两张图，或从任意一版接着修改。",
          "Includes selected images, downloaded clips, prompts and linked recipes. Save to compare two images or branch from a version.",
        )}
      </small>
      <footer className="sw-footer">
        {error ? (
          <span role="alert" className="image-gen-error">
            {error}
          </span>
        ) : message ? (
          <span role="status" className="studio-notice">
            {message}
          </span>
        ) : dirty ? (
          <small>{t("选择尚未保存", "Unsaved selection")}</small>
        ) : null}
        {active && (
          <button
            title={t("删除作品", "Delete work")}
            aria-label={t("删除作品", "Delete work")}
            disabled={busy || dirty || incomplete || issues.length > 0}
            onClick={() =>
              void act(async () => {
                if (
                  !(await confirm(
                    t(
                      "只删除作品分组？素材仍保留在最近创作中。",
                      "Delete this grouping? Files stay in Recent.",
                    ),
                    { kind: "warning" },
                  ))
                )
                  return;
                await call("remove", active);
                select("");
                await load("");
              })
            }
          >
            <Trash2 size={15} />
          </button>
        )}
        {compare.length > 0 && (
          <button
            disabled={busy || (dirty && !valid) || compare.length !== 2 || !!substitute}
            onClick={() => void act(async () => {
              if (dirty) {
                const saved = await call<Work>("save", draft);
                change(saved);
                select(saved.id);
                setWorks([saved, ...works.filter(w => w.id !== saved.id)]);
                unsaved.current = false;
              }
              await open(byId.get(compare[1])!, false, compare[0], true);
            })}
          >
            {dirty ? t("保存并比较","Save and compare") : t("并排查看", "Compare")} {compare.length}/2
          </button>
        )}
        <button
          disabled={busy || dirty || !active || !valid}
          onClick={() =>
            void act(async () => {
              if (await call("export", active))
                notice(t("已导出作品包", "Package exported"));
            })
          }
        >
          <Download size={14} />
          {t("导出作品包", "Export ZIP")}
        </button>
        <button
          className="primary"
          disabled={busy || !dirty || !valid}
          onClick={() =>
            void act(async () => {
              const saved = await call<Work>("save", draft);
              change(saved);
              select(saved.id);
              setWorks([saved, ...works.filter((w) => w.id !== saved.id)]);
              expand(false);
              search("");
              showCoverage(
                await inspectStudio(projectId).catch(() => undefined),
              );
              notice(t("作品已保存", "Work saved"));
            })
          }
        >
          <Check size={15} />
          {t("保存作品", "Save work")}
        </button>
      </footer>
    </>
  );
}
