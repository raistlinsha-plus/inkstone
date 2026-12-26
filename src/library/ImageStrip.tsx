import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Columns2, Search, ArrowUpRight, X } from "lucide-react";
import type { LibraryDocument } from "../library";
import { translate as t } from "../i18n";
import { label } from "./mediaTypes";
import { layout } from "./Organization";
import { hitSummary, useHits } from "./NoteLinks";

export function GalleryImage({
  item,
  thumbnail = false,
}: {
  item: LibraryDocument;
  thumbnail?: boolean;
}) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let active = true;
    const request = () =>
      invoke<string>("resolve_image", {
        documentPath: item.path,
        url: "assets/preview.jpg",
      })
        .then((data) => {
          if (active) setSrc(data);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    let watcher: IntersectionObserver | undefined;
    if (
      thumbnail &&
      ref.current &&
      typeof IntersectionObserver !== "undefined"
    ) {
      watcher = new IntersectionObserver((events) => {
        if (events.some((e) => e.isIntersecting)) {
          watcher?.disconnect();
          void request();
        }
      });
      watcher.observe(ref.current);
    } else void request();
    return () => {
      active = false;
      watcher?.disconnect();
    };
  }, [item.path, thumbnail]);
  return (
    <span ref={ref} className={thumbnail ? "nt-thumb" : "nt-side"}>
      {src ? (
        <img src={src} alt={thumbnail ? "" : label(item.title)} />
      ) : error ? (
        <small title={error}>{t("无法预览", "Unavailable")}</small>
      ) : (
        "…"
      )}
    </span>
  );
}

export function ImageStrip({
  images,
  photo,
  open,
  compare,
  onCompare,
  onClose,
}: {
  images: LibraryDocument[];
  photo: LibraryDocument;
  open: (d: LibraryDocument) => void;
  compare?: LibraryDocument;
  onCompare: (d?: LibraryDocument) => void;
  onClose: () => void;
}) {
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [locations, setLocations] = useState<Record<string, string>>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    layout(photo.projectId)
      .then((l) => {
        if (active) setLocations(l.locations);
      })
      .catch((e) => {
        if (active) {
          setAll(true);
          setError(String(e));
        }
      });
    return () => {
      active = false;
    };
  }, [photo.projectId]);
  const q = query.trim().toLowerCase();
  const result = useHits(photo.id, q);
  const folder = locations?.[photo.id] || "";
  const matched = new Map(result?.data?.hits.map((h) => [h.id, h]));
  const rows = images.filter(
    (d) =>
      d.projectId === photo.projectId &&
      (all || (locations && (locations[d.id] || "") === folder)) &&
      (!q || d.title.toLowerCase().includes(q) || matched.has(d.id)),
  );
  const limit = 12;
  const pages = Math.ceil(rows.length / limit);
  const current = Math.max(0, Math.min(page, pages - 1));
  return (
    <section className="nt-strip" aria-label={t("浏览图片", "Browse images")}>
      <header>
        <div className="nt-tabs">
          <button
            aria-pressed={!all}
            disabled={!locations}
            onClick={() => {
              setAll(false);
              setPage(0);
            }}
            title={folder}
          >
            {t("当前文件夹", "Folder")}
          </button>
          <button
            aria-pressed={all}
            onClick={() => {
              setAll(true);
              setPage(0);
            }}
          >
            {t("整个空间", "All images")}
          </button>
        </div>
        <label className="nt-filter">
          <Search size={14} />
          <input
            type="search"
            value={query}
            maxLength={200}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder={t("搜图片名、图注、识别文字", "Name, caption or text")}
            aria-label={t("搜图片名、图注、识别文字", "Name, caption or text")}
          />
        </label>
        <small role="status">
          {t("筛选结果 ","Results ")}{(!locations && !all) || (q && !result) ? "…" : rows.length}
          {rows.some(d=>d.id===photo.id) ? t(" · 当前第 "," · Current ")+(rows.findIndex(d=>d.id===photo.id)+1) : (locations||all) && (!q||result) ? t(" · 当前图不在结果内"," · Current image outside results") : ""}
          {t(" · 上方按空间切换"," · Arrows above browse the space")}
        </small>
        {pages > 1 && (
          <div>
            <button disabled={!current} onClick={() => setPage(current - 1)}>
              {t("上页", "Prev")}
            </button>
            {current + 1}/{pages}
            <button
              disabled={current === pages - 1}
              onClick={() => setPage(current + 1)}
            >
              {t("下页", "Next")}
            </button>
          </div>
        )}
        <button onClick={onClose} aria-label={t("收起图库", "Close gallery")}>
          <X size={16} />
        </button>
      </header>
      {(error || result?.error) && (
        <small role="alert">{error || result?.error}</small>
      )}
      {hitSummary(result?.data) && <small>{hitSummary(result?.data)}</small>}
      <div className="nt-strip-grid">
        {rows.slice(current * limit, (current + 1) * limit).map((d) => {
          const name = label(d.title);
          const selected = compare?.id === d.id;
          return (
            <article key={d.id} data-selected={selected || photo.id === d.id}>
              <button
                title={matched.get(d.id)?.snippet || name}
                disabled={photo.id === d.id}
                onClick={() => open(d)}
              >
                <GalleryImage item={d} thumbnail />
                <span>{name}</span>
              </button>
              {photo.id === d.id ? (
                <small className="nt-current">{t("当前图片", "Current")}</small>
              ) : (
                <button
                  className="nt-compare"
                  aria-pressed={selected}
                  aria-label={t(`对比 ${name}`, `Compare ${name}`)}
                  title={
                    selected
                      ? t("结束对比", "End comparison")
                      : t("和当前图片对比", "Compare with current image")
                  }
                  onClick={() => onCompare(selected ? undefined : d)}
                >
                  <Columns2 size={14} />
                  {selected ? t("结束", "End") : t("对比", "Compare")}
                </button>
              )}
            </article>
          );
        })}
      </div>
      {compare && (
        <button onClick={() => open(compare)}>
          <ArrowUpRight size={14} />
          {t("打开对比图", "Open comparison")} · {label(compare.title)}
        </button>
      )}
      {rows.length === 0 && result?.data && (
        <small>{t("没有找到匹配的图片。", "No matching images.")}</small>
      )}
    </section>
  );
}
