import { useMemo, useState } from "react";
import { Download, X } from "lucide-react";
import { translate as t, systemMessage } from "../i18n";
import ModalDialog from "../ModalDialog";
import { invoke } from "../platform/ipc";
import { isCard } from "../content/cardReferences";
import type { LibraryDocument } from "../library";
import {
  clippings,
  markdownClips,
  paintClips,
  type Clipping,
} from "./shareText";
import "./share-clippings.css";

export interface ClipSeed {
  source: string;
  path: string;
  selection: string;
  project?: string;
}
export default function ShareClippings({
  seed,
  docs,
  close,
}: {
  seed: ClipSeed;
  docs: LibraryDocument[];
  close: () => void;
}) {
  const [input] = useState(() => {
    const card = isCard(seed.path);
    try {
      const selected = !!seed.selection && !card;
      return {
        rows: clippings(selected ? seed.selection : seed.source, card),
        selected,
      };
    } catch (e) {
      return { rows: [], selected: false, error: String(e) };
    }
  });
  const [rows, setRows] = useState<Clipping[]>(input.rows);
  const [picked, select] = useState(
    () => new Set(input.selected ? rows.map((_, i) => i) : []),
  );
  const [credits, showCredits] = useState(false);
  const [format, choose] = useState<"png" | "md">("png");
  const [error, fail] = useState(input.error ?? "");
  const [busy, lock] = useState(false);
  const [added, add] = useState<string[]>([]);
  const [limit, more] = useState(80);
  const cards = docs.filter(
    (doc) =>
      doc.projectId === seed.project &&
      doc.path !== seed.path &&
      doc.status === "ready" &&
      isCard(doc.path) &&
      !added.includes(doc.id),
  );
  async function load(id: string) {
    if (busy || !cards.some((d) => d.id === id)) return;
    fail("");
    lock(true);
    try {
      const snapshot = await invoke("note_source_snapshot", { documentId: id });
      const extra = clippings(snapshot.content, true);
      if (!extra.length)
        throw Error(
          t("这张卡片没有可分享的引文。", "This card has no shareable quote."),
        );
      setRows([...extra, ...rows]);
      select(new Set([0, ...Array.from(picked, (i) => i + 1)]));
      add([...added, id]);
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      lock(false);
    }
  }
  const preview = useMemo(() => {
    const content = rows.filter((_, i) => picked.has(i));
    if (!content.length) return {};
    try {
      return {
        data:
          format === "md"
            ? markdownClips(content, credits)
            : paintClips(content, credits),
      };
    } catch (e) {
      return { error: systemMessage(String(e)) };
    }
  }, [rows, picked, format, credits]);
  async function save() {
    if (!preview.data || busy) return;
    fail("");
    lock(true);
    try {
      const saved = await invoke("save_clipping", {
        format,
        content: preview.data,
      });
      if (saved) close();
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      lock(false);
    }
  }
  return (
    <ModalDialog
      className="clip-share"
      label={t("分享摘录", "Share excerpts")}
      busy={busy}
      onClose={close}
    >
      <header>
        <strong>{t("分享摘录", "Share excerpts")}</strong>
        <button disabled={busy} aria-label={t("关闭", "Close")} onClick={close}>
          <X size={17} />
        </button>
      </header>
      <div className="clip-columns">
        <section>
          <div className="clip-controls">
            <span>
              {t("已选", "Selected")} {picked.size}
            </span>
            {!!cards.length && (
              <select
                value=""
                disabled={busy}
                onChange={(e) => void load(e.target.value)}
                aria-label={t("添加知识卡片", "Add card")}
              >
                <option value="">{t("＋ 知识卡片", "＋ Add card")}</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="clip-list">
            {!rows.length && (
              <p>
                {t(
                  "没有可分享的正文。可添加知识卡片。",
                  "No shareable passages. Try adding a card.",
                )}
              </p>
            )}
            {rows.slice(0, limit).map((row, i) => (
              <label key={i} className={picked.has(i) ? "chosen" : ""}>
                <input
                  type="checkbox"
                  checked={picked.has(i)}
                  disabled={busy}
                  onChange={() => {
                    const next = new Set(picked);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    select(next);
                  }}
                />
                <span>{row.text}</span>
              </label>
            ))}
            {limit < rows.length && (
              <button onClick={() => more(limit + 80)}>
                {t("显示更多段落", "More passages")}
              </button>
            )}
          </div>
        </section>
        <section>
          <div className="clip-controls">
            <span>{t("导出预览", "Preview")}</span>
            <div>
              {(["png", "md"] as const).map((f) => (
                <button
                  key={f}
                  disabled={busy}
                  aria-pressed={format === f}
                  onClick={() => choose(f)}
                >
                  {f === "png" ? t("长图", "PNG") : "Markdown"}
                </button>
              ))}
            </div>
          </div>
          <div className="clip-preview">
            {preview.data ? (
              format === "png" ? (
                <img src={preview.data} alt={t("长图预览", "PNG preview")} />
              ) : (
                <pre>{preview.data}</pre>
              )
            ) : (
              <p>
                {preview.error ??
                  t(
                    "勾选段落或添加卡片，预览会在这里显示。",
                    "Select a passage or add a card for a preview.",
                  )}
              </p>
            )}
          </div>
        </section>
      </div>
      {rows.some((row) => !!row.credit) && (
        <label>
          <input
            type="checkbox"
            checked={credits}
            disabled={busy}
            onChange={(e) => showCredits(e.target.checked)}
          />
          {t("保留书名与章节", "Include title and chapter")}
        </label>
      )}
      {error && <div role="alert">{error}</div>}
      <footer>
        <small>
          {t(
            "仅导出预览内容。请核对是否仍含个人信息。",
            "Only this preview is exported. Check for personal information.",
          )}
        </small>
        <button
          className="button primary"
          disabled={!preview.data || busy}
          onClick={() => void save()}
        >
          <Download size={15} />
          {format === "png"
            ? t("保存长图", "Save PNG")
            : t("保存 Markdown", "Save Markdown")}
        </button>
      </footer>
    </ModalDialog>
  );
}
