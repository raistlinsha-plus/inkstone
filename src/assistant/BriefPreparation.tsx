import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, Check, FileText, Library } from "lucide-react";
import { useLocale } from "../i18n";
import { layout } from "../library/Organization";
import type { LibraryDocument } from "../library";
import WikiDocumentPicker from "../knowledge/WikiDocumentPicker";
import type {
  BriefDocument,
  BriefInput,
  BriefJob,
  BriefRange,
} from "./briefTypes";
import {
  draftKey,
  freshDraft,
  lineLabel,
  latestDraft,
  jobReferences,
  type SavedPreparation,
  selectedParagraphs,
  storeDraft,
  unread,
  type BriefSeed,
  type Preparation,
} from "./briefDraft";

type Page = { id: string; title: string; revision: number; stale: boolean };
type Props = {
  seed: BriefSeed;
  revise?: BriefJob;
  documents: LibraryDocument[];
  busy: boolean;
  onPlan: (input: BriefInput, key: string) => void;
};

function Paragraphs({
  rows,
  selected,
  onChange,
}: {
  rows: BriefRange[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const { t } = useLocale();
  if (!rows.length)
    return (
      <small>
        {t(
          "没有可更新的普通段落。标题、表格、图片、任务及代码会保留。",
          "No editable paragraphs. Headings, tables, images, tasks and code are protected.",
        )}
      </small>
    );
  const sections = rows.reduce<{ heading: string; rows: BriefRange[] }[]>(
    (groups, row) => {
      if (groups.at(-1)?.heading !== row.heading)
        groups.push({ heading: row.heading, rows: [] });
      groups.at(-1)!.rows.push(row);
      return groups;
    },
    [],
  );
  return (
    <>
      <div className="brief-between">
        <small>
          {t(
            "仅更新勾选的普通段落",
            "Only selected paragraphs will be reviewed",
          )}
        </small>
        <small>{selected.length} / 20</small>
      </div>
      <div className="brief-passages">
        {sections.map(({ heading, rows: group }) => {
          const all = group.every((row) => selected.includes(row.id));
          const combined = [
            ...new Set([...selected, ...group.map((row) => row.id)]),
          ];
          return (
            <div key={group[0].id}>
              {(heading || group.length > 1) && (
                <div className="brief-between brief-section-title">
                  <b>{heading || t("正文", "Body")}</b>
                  {group.length > 1 && group.length <= 20 && (
                    <button
                      className="brief-link"
                      disabled={!all && combined.length > 20}
                      onClick={() =>
                        onChange(
                          all
                            ? selected.filter(
                                (id) => !group.some((p) => p.id === id),
                              )
                            : combined,
                        )
                      }
                    >
                      {all
                        ? t("取消本节", "Clear section")
                        : t("选择本节", "Select section")}
                    </button>
                  )}
                </div>
              )}
              {group.map((row) => (
                <label className="brief-row" key={row.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(row.id)}
                    disabled={
                      selected.length >= 20 && !selected.includes(row.id)
                    }
                    onChange={(e) =>
                      onChange(
                        e.target.checked
                          ? [...selected, row.id]
                          : selected.filter((id) => id !== row.id),
                      )
                    }
                  />
                  <span>{row.text}</span>
                  <small>{lineLabel(row)}</small>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

export default function BriefPreparation({
  seed,
  revise,
  documents,
  busy,
  onPlan,
}: Props) {
  const { t, language } = useLocale();
  const { projectId } = seed;
  const [origin, setOrigin] = useState(revise?.id);
  const [originIds, setOriginIds] = useState<string[]>(() =>
    revise ? jobReferences(revise).ids : [],
  );
  const key = draftKey(seed, origin);
  const [previous, setPrevious] = useState(() =>
    revise ? null : latestDraft(seed),
  );
  const [draft, setDraft] = useState(() => freshDraft(seed, revise));
  const [usingTopic, setUsingTopic] = useState(!!draft.topic);
  const [modified, setModified] = useState(!!revise);
  const [saved, setSaved] = useState(true);
  const [filter, setFilter] = useState("");
  const [pages, setPages] = useState<Page[]>([]);
  const [topicError, setTopicError] = useState("");
  const [paths, setPaths] = useState<Record<string, string>>();
  const [records, setRecords] = useState<
    Record<string, BriefDocument | string>
  >({});
  const [reload, retry] = useState(0);
  const [restored, setRestored] = useState(false);
  const [selectedFromEditor, setSelectedFromEditor] = useState(false);
  function update(change: Partial<Preparation>) {
    setPrevious(null);
    setModified(true);
    setDraft((old) => ({ ...old, ...change }));
  }
  useEffect(() => {
    if (modified)
      setSaved(
        storeDraft(key, {
          ...draft,
          sourceJobId: origin,
          references: {
            projectId,
            ids: [
              ...new Set(
                [
                  ...originIds,
                  draft.targetId,
                  ...draft.documents.map((d) => d.documentId),
                ].filter(Boolean),
              ),
            ],
          },
          updatedAt: Date.now(),
        }),
      );
  }, [draft, key, modified]);
  useEffect(() => {
    let active = true;
    void layout(projectId)
      .then((result) => {
        if (active) setPaths(result?.locations);
      })
      .catch(() => {
        if (active) setPaths(undefined);
      });
    return () => {
      active = false;
    };
  }, [projectId, reload]);
  useEffect(() => {
    if (!usingTopic) return;
    let active = true;
    setTopicError("");
    void invoke<Page[]>("wiki_topics", { projectId })
      .then((list) => {
        if (active) setPages(list);
      })
      .catch((e) => {
        if (active) setTopicError(String(e));
      });
    return () => {
      active = false;
    };
  }, [projectId, usingTopic, reload]);
  const choices = documents.filter((d) => d.id !== draft.targetId);
  const ids = draft.documents.map((d) => d.documentId);
  const available = [draft.targetId, ...ids].filter((id) =>
    documents.some((d) => d.id === id),
  );
  const fetchKey = JSON.stringify(available);
  useEffect(() => {
    let active = true;
    for (const documentId of JSON.parse(fetchKey) as string[]) {
      if (records[documentId]) continue;
      void invoke<BriefDocument>("brief_document", { projectId, documentId })
        .then((doc) => {
          if (active) setRecords((old) => ({ ...old, [documentId]: doc }));
        })
        .catch((e) => {
          if (active)
            setRecords((old) => ({ ...old, [documentId]: String(e) }));
        });
    }
    return () => {
      active = false;
    };
  }, [projectId, fetchKey, reload]);
  const target = records[draft.targetId];
  const note =
    typeof target === "object" && available.includes(draft.targetId)
      ? target
      : null;
  useEffect(() => {
    if (!note || draft.targetHash) return;
    const selection =
      !restored && seed.targetId === note.documentId ? seed.selection : "";
    const paragraphIds = selectedParagraphs(note, selection ?? "");
    setSelectedFromEditor(!!selection && !paragraphIds.length);
    setDraft((old) => ({ ...old, targetHash: note.hash, paragraphIds }));
  }, [note, draft.targetHash, seed.selection, seed.targetId, restored]);
  useEffect(() => {
    setDraft((old) => {
      let changed = false;
      const documents = old.documents.map((item) => {
        const doc = records[item.documentId];
        if (item.hash || typeof doc !== "object" || !doc.excerpts.length)
          return item;
        changed = true;
        return { ...item, hash: doc.hash, excerptId: doc.excerpts[0].id };
      });
      return changed ? { ...old, documents } : old;
    });
  }, [records, draft.documents]);
  function reloadDocuments() {
    setRecords({});
    retry((n) => n + 1);
  }
  const validTopic = pages.some(
    (p) =>
      p.id === draft.topic?.pageId &&
      p.revision === draft.topic?.revision &&
      !p.stale,
  );
  const sourcesOk = usingTopic
    ? validTopic
    : ids.length > 0 &&
      ids.length <= 5 &&
      draft.documents.every((item) => {
        const doc = records[item.documentId];
        return (
          choices.some((d) => d.id === item.documentId) &&
          typeof doc === "object" &&
          doc.hash === item.hash &&
          doc.excerpts.some((ex) => ex.id === item.excerptId)
        );
      });
  const staleTarget =
    !!note &&
    !!draft.targetHash &&
    (note.hash !== draft.targetHash ||
      draft.paragraphIds.some(
        (id) => !note.paragraphs.some((p) => p.id === id),
      ));
  const targetOk =
    note &&
    !staleTarget &&
    !!draft.targetHash &&
    draft.paragraphIds.length > 0 &&
    draft.paragraphIds.length <= 20;
  const canPlan =
    targetOk &&
    sourcesOk &&
    draft.brief.trim().length > 0 &&
    draft.brief.length <= 1500;
  function selectSources(ids: string[]) {
    update({
      documents: ids.map(
        (documentId) =>
          draft.documents.find((d) => d.documentId === documentId) ?? {
            documentId,
            hash: "",
            excerptId: "",
          },
      ),
    });
  }
  function setSource(item: Preparation["documents"][number]) {
    update({
      documents: draft.documents.map((d) =>
        d.documentId === item.documentId ? item : d,
      ),
    });
  }
  function restore({
    sourceJobId,
    references,
    updatedAt: _,
    ...row
  }: SavedPreparation) {
    setOriginIds(sourceJobId ? (references?.ids ?? []) : []);
    setOrigin(sourceJobId);
    setRestored(true);
    setUsingTopic(!!row.topic);
    setSelectedFromEditor(false);
    update(row);
  }
  function discard() {
    setSaved(
      storeDraft(previous ? draftKey(seed, previous.sourceJobId) : key, null),
    );
    setOrigin(undefined);
    setOriginIds([]);
    setRestored(false);
    setModified(false);
    setPrevious(null);
    setFilter("");
    const next = freshDraft(seed);
    setDraft(next);
    setUsingTopic(!!next.topic);
  }
  const activeTitle = documents.find((d) => d.id === draft.targetId)?.title;
  const unavailable =
    draft.targetId && !documents.some((d) => d.id === draft.targetId);
  const targetName = (doc: LibraryDocument) =>
    [
      doc.title,
      paths?.[doc.id] ||
        (paths ? t("空间根目录", "Space root") : doc.id.slice(-8)),
    ].join(" · ");
  return (
    <>
      <div className="brief-body" inert={busy}>
        {previous && (
          <div className="brief-callout brief-between">
            <span>
              {t("上次准备尚未完成", "Unfinished draft")} ·{" "}
              {documents.find((d) => d.id === previous.targetId)?.title ||
                t("未选简报", "No brief selected")}
            </span>
            <div className="brief-actions">
              <button onClick={() => restore(previous)}>
                {t("继续上次", "Resume draft")}
              </button>
              <button onClick={discard}>
                {t("使用这批资料", "Use current sources")}
              </button>
            </div>
          </div>
        )}
        {seed.initialSources?.attachments?.length ||
        seed.initialSources?.image ? (
          <small>
            {t(
              "仅带入同空间的笔记或已发布专题。附件和图片不会发送。",
              "Only notes or a published topic in this space are included. Attachments and images stay local.",
            )}
          </small>
        ) : null}
        <div className="brief-grid">
          <section className="brief-stack">
            <label className="brief-stack">
              <strong>{t("更新哪篇", "Brief to update")}</strong>
              <select
                data-autofocus
                aria-label={t("更新哪篇", "Brief to update")}
                value={draft.targetId}
                onChange={(e) => {
                  const targetId = e.target.value;
                  setSelectedFromEditor(false);
                  update({
                    targetId,
                    targetHash: "",
                    paragraphIds: [],
                    documents: draft.documents.filter(
                      (d) => d.documentId !== targetId,
                    ),
                  });
                }}
              >
                <option value="">
                  {t("选择 Markdown 笔记", "Choose a Markdown note")}
                </option>
                {unavailable && (
                  <option value={draft.targetId} disabled>
                    {t("原笔记不可用", "Original note unavailable")}
                  </option>
                )}
                {documents.map((d) => (
                  <option value={d.id} key={d.id}>
                    {targetName(d)}
                  </option>
                ))}
              </select>
            </label>
            {!documents.length && (
              <small>
                {t(
                  "当前空间还没有可用的 Markdown 笔记。",
                  "There are no available Markdown notes in this space.",
                )}
              </small>
            )}
            {activeTitle && (
              <small className="brief-path">
                {paths?.[draft.targetId] || t("空间根目录", "Space root")} /{" "}
                {activeTitle}
              </small>
            )}
            {selectedFromEditor && !draft.paragraphIds.length && (
              <small>
                {t(
                  "选区无法唯一定位，请手动勾选。",
                  "The selection was ambiguous. Choose paragraphs manually.",
                )}
              </small>
            )}
            {typeof target === "string" && (
              <div role="alert">
                {target}{" "}
                <button onClick={reloadDocuments}>{t("重试", "Retry")}</button>
              </div>
            )}
            {staleTarget && note && (
              <div className="brief-callout">
                {t(
                  "手稿已变化，请重新选择段落。",
                  "The draft changed. Choose paragraphs again.",
                )}{" "}
                <button
                  onClick={() =>
                    update({ targetHash: note.hash, paragraphIds: [] })
                  }
                >
                  {t("查看新稿", "Load latest draft")}
                </button>
              </div>
            )}
            {note && !staleTarget && (
              <Paragraphs
                rows={note.paragraphs}
                selected={draft.paragraphIds}
                onChange={(paragraphIds) => update({ paragraphIds })}
              />
            )}
          </section>
          <section className="brief-stack">
            <div className="brief-between">
              <strong>{t("用哪些资料", "Sources")}</strong>
              <div className="brief-toggle">
                <button
                  aria-pressed={!usingTopic}
                  onClick={() => {
                    setUsingTopic(false);
                    update({ topic: null });
                  }}
                >
                  <FileText size={14} />
                  {t("笔记", "Notes")}
                </button>
                <button
                  aria-pressed={usingTopic}
                  onClick={() => {
                    setUsingTopic(true);
                    update({ documents: [] });
                  }}
                >
                  <Library size={14} />
                  {t("已发布专题", "Published topic")}
                </button>
              </div>
            </div>
            {usingTopic ? (
              <>
                <select
                  aria-label={t("选择专题", "Choose a topic")}
                  value={validTopic ? draft.topic?.pageId : ""}
                  onChange={(e) => {
                    const page = pages.find((p) => p.id === e.target.value);
                    update({
                      topic: page
                        ? { pageId: page.id, revision: page.revision }
                        : null,
                    });
                  }}
                >
                  <option value="">
                    {t(
                      "选择有效的已发布专题",
                      "Select a current published topic",
                    )}
                  </option>
                  {pages.map((p) => (
                    <option key={p.id} value={p.id} disabled={p.stale}>
                      {p.title} · v{p.revision}
                      {p.stale ? t(" · 已过期", " · Outdated") : ""}
                    </option>
                  ))}
                </select>
                {topicError && (
                  <div role="alert">
                    {topicError}{" "}
                    <button onClick={reloadDocuments}>
                      {t("重试", "Retry")}
                    </button>
                  </div>
                )}
                <small>
                  {draft.topic && !validTopic
                    ? t(
                        "原专题版本不可用，请重新选择。",
                        "The previous topic version is unavailable. Choose again.",
                      )
                    : t(
                        "核对已发布的引文，目标稿只供对照。",
                        "Uses published quotations. The target is for comparison only.",
                      )}
                </small>
              </>
            ) : (
              <>
                <WikiDocumentPicker
                  mode="office"
                  documents={choices}
                  selectedIds={ids}
                  filter={filter}
                  onFilter={setFilter}
                  onChange={selectSources}
                  busy={busy}
                />
                {draft.documents.map((item) => {
                  const id = item.documentId,
                    doc = records[id];
                  if (
                    !choices.some((d) => d.id === id) ||
                    typeof doc === "string" ||
                    (doc && !doc.excerpts.length)
                  )
                    return (
                      <div key={id} className="brief-callout">
                        {choices.find((d) => d.id === id)?.title}{" "}
                        {typeof doc === "string"
                          ? doc
                          : t(
                              "资料不可用或没有可读节选",
                              "Unavailable source or no readable excerpt",
                            )}{" "}
                        <button
                          onClick={() =>
                            selectSources(ids.filter((x) => x !== id))
                          }
                        >
                          {t("移除", "Remove")}
                        </button>
                      </div>
                    );
                  if (!doc)
                    return (
                      <small key={id}>
                        {t("正在读取节选…", "Loading excerpt…")}
                      </small>
                    );
                  const excerpt =
                    doc.hash === item.hash
                      ? doc.excerpts.find((r) => r.id === item.excerptId)
                      : undefined;
                  return (
                    <div key={id} className="brief-excerpt">
                      <div className="brief-between">
                        <b>{doc.title}</b>
                        {paths?.[id] && <small>{paths[id]}</small>}
                      </div>
                      {(!excerpt || doc.excerpts.length > 1) && (
                        <select
                          aria-label={
                            t("更换节选", "Change excerpt") + " · " + doc.title
                          }
                          value={excerpt?.id ?? ""}
                          onChange={(e) =>
                            setSource({
                              documentId: id,
                              hash: doc.hash,
                              excerptId: e.target.value,
                            })
                          }
                        >
                          {!excerpt && (
                            <option value="" disabled>
                              {t(
                                "资料已变化，请重新选择",
                                "Source changed. Select again.",
                              )}
                            </option>
                          )}
                          {doc.excerpts.map((r) => (
                            <option value={r.id} key={r.id}>
                              {[
                                lineLabel(r),
                                [r.heading, r.text.slice(0, 34)]
                                  .filter(Boolean)
                                  .join(" · "),
                              ].join(" · ")}
                            </option>
                          ))}
                        </select>
                      )}
                      {excerpt && (
                        <details>
                          <summary>
                            {lineLabel(excerpt)} ·{" "}
                            {unread({ ...excerpt, lineCount: doc.lineCount })}
                          </summary>
                          <pre>{excerpt.text}</pre>
                        </details>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </section>
        </div>
        <label className="brief-stack">
          <span className="brief-between">
            <strong>{t("本次要求", "Instructions")}</strong>
            <small>{draft.brief.length} / 1500</small>
          </span>
          <textarea
            aria-label={t("本次要求", "Instructions")}
            rows={2}
            value={draft.brief}
            aria-invalid={draft.brief.length > 1500}
            onChange={(e) => update({ brief: e.target.value })}
          />
        </label>
        {!saved && (
          <div role="alert">
            {t(
              "草稿尚未保存，请勿关闭。",
              "Could not save this draft. Keep this window open.",
            )}
          </div>
        )}
      </div>
      <footer className="brief-footer">
        <div className="brief-actions">
          <small role="status">
            {!targetOk
              ? t("请选择要更新的段落", "Select paragraphs to review")
              : !sourcesOk
                ? t(
                    "请选择 1–5 篇资料或一个专题",
                    "Choose 1–5 notes or one topic",
                  )
                : !canPlan
                  ? t("请填写 1–1500 字的要求", "Enter 1–1,500 characters")
                  : t("仅本机核对，尚未发送", "Local preview. Nothing sent.")}
          </small>
          {modified && saved && (
            <button className="brief-link" disabled={busy} onClick={discard}>
              <Check size={13} />
              {t("已保存 · 丢弃草稿", "Saved · Discard draft")}
            </button>
          )}
        </div>
        <button
          className="primary"
          disabled={busy || !canPlan}
          onClick={() =>
            onPlan({ ...draft, projectId, english: language === "en" }, key)
          }
        >
          {t("发送前核对", "Preview request")}
          <ArrowRight size={15} />
        </button>
      </footer>
    </>
  );
}
