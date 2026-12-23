import { type ReactNode, useState } from "react";
import { translate as t } from "../i18n";
import type { LibraryDocument } from "../library";
import { draftKey, readDraft, type Draft } from "./topicDraft";
import WikiDocumentPicker from "./WikiDocumentPicker";
import TopicReading, { type TopicRange } from "./TopicReading";
import { imageName } from "../library/mediaTypes";

export interface TopicRequest {
  target?: { pageId: string; revision: number };
  title: string;
  documentIds: string[];
  ranges: TopicRange[];
}
export default function TopicCreator({
  docs,
  projectId,
  workspaceRoot,
  initial,
  initialHints,
  suggestedTitle,
  topics,
  initialTarget,
  authorized,
  automatic,
  maintenanceIds = [],
  provider,
  busy,
  onSubmit,
  progress,
  onCancel,
}: {
  docs: LibraryDocument[];
  projectId: string;
  workspaceRoot: string;
  initial: string[];
  initialHints?: import("./answerTopic").TopicHint[];
  suggestedTitle?: string;
  topics: {
    id: string;
    title: string;
    revision: number;
    sourceIds?: string[];
  }[];
  initialTarget?: string;
  authorized: string[];
  automatic: boolean;
  maintenanceIds?: string[];
  provider?: { baseUrl: string; model: string };
  busy: boolean;
  progress?: ReactNode;
  onSubmit: (input: TopicRequest) => void;
  onCancel: () => void;
}) {
  const keyFor = (id: string) => draftKey(workspaceRoot, projectId, id);
  const [filter, setFilter] = useState("");
  const [review, setReview] = useState(false);
  const lastKey = keyFor("") + ":last-target";
  const [targetId, setTargetId] = useState(() => {
    if (initialTarget) return initialTarget;
    try {
      const last = localStorage.getItem(lastKey);
      if (last && readDraft(keyFor(last))) return last;
    } catch {
      /* Storage is optional. */
    }
    return "";
  });
  const target = topics.find((t) => t.id === targetId);
  const defaults = (id: string): Draft => {
    const topic = topics.find((item) => item.id === id);
    const ids = [...new Set([...initial, ...(topic?.sourceIds ?? [])])];
    return {
      title:
        topic?.title ??
        suggestedTitle ??
        (ids.length === 1
          ? (docs.find((d) => d.id === ids[0])?.title ?? "")
              .replace(/\.md$/i, "")
              .slice(0, 120)
          : ""),
      ids,
      revision: topic?.revision,
      authorizedIds: ids.filter((source) => authorized.includes(source)),
    };
  };
  const [draft, setDraft] = useState(
    () => readDraft(keyFor(targetId)) ?? defaults(targetId),
  );
  const [restored, setRestored] = useState(() => !!readDraft(keyFor(targetId)));
  const [storageError, setStorageError] = useState(false);
  const { title, ids } = draft;
  const eligible = docs.filter((d) => !imageName(d.path));
  const selected = eligible.filter((d) => ids.includes(d.id));
  const missing = ids.filter((id) => !selected.some((doc) => doc.id === id));
  const revoked = draft.authorizedIds.filter(
    (id) => ids.includes(id) && !authorized.includes(id),
  );
  const outdated =
    !!targetId && (!target || draft.revision !== target.revision);
  const additions = restored
    ? initial.filter(
        (id) => !ids.includes(id) && eligible.some((d) => d.id === id),
      )
    : [];
  const newCount = ids.filter((id) => !authorized.includes(id)).length;

  function edit(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    try {
      localStorage.setItem(keyFor(targetId), JSON.stringify(next));
      localStorage.setItem(lastKey, targetId);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  function selectTarget(id: string) {
    const previous = readDraft(keyFor(id));
    setTargetId(id);
    setDraft(previous ?? defaults(id));
    setRestored(!!previous);
    try {
      localStorage.setItem(lastKey, id);
    } catch {
      setStorageError(true);
    }
  }
  function changeIds(next: string[]) {
    edit({
      ids: next,
      ranges: undefined,
      authorizedIds: next.filter(
        (id) => authorized.includes(id) || draft.authorizedIds.includes(id),
      ),
    });
  }
  if (
    review &&
    provider &&
    title.trim() &&
    selected.length &&
    !missing.length &&
    !revoked.length &&
    !outdated
  ) {
    const request = {
      target: target
        ? { pageId: target.id, revision: target.revision }
        : undefined,
      title: title.trim(),
      documentIds: selected.map((d) => d.id),
    };
    return (
      <section className="topic-compose">
        {storageError && (
          <p role="alert">
            {t(
              "准备草稿未能保存到本机。",
              "Could not save the local preparation draft.",
            )}
          </p>
        )}
        <TopicReading
          key={JSON.stringify([
            workspaceRoot,
            projectId,
            request,
            provider.baseUrl,
            provider.model,
          ])}
          projectId={projectId}
          request={request}
          hints={
            !restored && !target
              ? initialHints?.filter((h) => ids.includes(h.documentId))
              : undefined
          }
          initial={draft.ranges}
          provider={provider}
          busy={busy}
          progress={progress}
          automatic={automatic && ids.some((id) => maintenanceIds.includes(id))}
          back={() => setReview(false)}
          submit={(ranges) => onSubmit({ ...request, ranges })}
          save={(ranges) => edit({ ranges })}
        />
      </section>
    );
  }
  return (
    <section className="topic-compose">
      <h3>{t("整理为专题", "Create a topic")}</h3>
      {initialHints && !target && !restored && (
        <p>
          {t(
            "已选本空间的回答来源，每篇预选第一处引用。可修改专题名称和节选，确认前不会向模型发送资料。",
            "The first cited passage per document is preselected from this space. Edit the title and excerpts before sending.",
          )}
        </p>
      )}
      {(!!targetId || !!topics.length) && (
        <label>
          {t("整理目标", "Destination")}
          <select
            value={targetId}
            disabled={busy}
            onChange={(e) => selectTarget(e.target.value)}
          >
            <option value="">{t("创建新专题", "Create a new topic")}</option>
            {targetId && !target && (
              <option value={targetId}>
                {t("原专题已移除", "Original topic removed")}
              </option>
            )}
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} · v{t.revision}
              </option>
            ))}
          </select>
        </label>
      )}
      {restored && (
        <small role="status">
          {t("已恢复本机草稿", "Restored local draft")}
        </small>
      )}
      {restored && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            try {
              localStorage.removeItem(keyFor(targetId));
              setDraft(defaults(targetId));
              setRestored(false);
            } catch {
              setStorageError(true);
            }
          }}
        >
          {t("丢弃已恢复的草稿", "Discard restored draft")}
        </button>
      )}
      {storageError && (
        <p role="alert">
          {t(
            "未能保存准备草稿，请保持页面打开。",
            "Could not save the draft. Keep this page open.",
          )}
        </p>
      )}
      {!!additions.length && (
        <button
          disabled={busy}
          onClick={() => changeIds([...ids, ...additions])}
        >
          {t("将当前文档加入草稿", "Add current documents to draft")}
        </button>
      )}
      {outdated && (
        <p role="alert">
          {t(
            "专题版本已变化，请重新核对。",
            "The topic revision changed. Review your selection.",
          )}{" "}
          {target && (
            <button
              disabled={busy}
              onClick={() =>
                edit({ revision: target.revision, title: target.title })
              }
            >
              {t("使用当前版本", "Use current revision")} · v{target.revision}
            </button>
          )}
        </p>
      )}
      {!!(missing.length + revoked.length) && (
        <p role="alert">
          {t(
            "下列资料已移除或授权已变化，请重新选择",
            "These sources were removed or their authorization changed. Select them again",
          )}
          :{" "}
          {[...new Set([...missing, ...revoked])]
            .map((id) => docs.find((d) => d.id === id)?.title ?? id)
            .join("、")}{" "}
          <button
            disabled={busy}
            onClick={() =>
              changeIds(
                ids.filter(
                  (id) => !missing.includes(id) && !revoked.includes(id),
                ),
              )
            }
          >
            {t("移出本次选择", "Remove from selection")}
          </button>
        </p>
      )}
      <label>
        {t("专题名称", "Topic name")}
        <input
          autoFocus
          maxLength={120}
          value={title}
          disabled={busy || !!target}
          onChange={(e) => edit({ title: e.target.value, ranges: undefined })}
        />
      </label>
      <fieldset disabled={busy}>
        <legend>{t("本次来源", "Sources for this topic")}</legend>
        <WikiDocumentPicker
          mode="topic"
          documents={eligible}
          selectedIds={ids}
          authorized={authorized}
          filter={filter}
          onFilter={setFilter}
          onChange={changeIds}
          busy={busy}
        />
      </fieldset>
      <small>
        {t(
          `本次选择 ${ids.length} 篇，新增本地核验出处 ${newCount} 篇`,
          `Selected ${ids.length} documents, including ${newCount} new local citation sources`,
        )}
      </small>
      {provider ? (
        <p>
          {t(
            "仅将核对的节选和文档标题发送至",
            "Only reviewed excerpts and document titles will be sent to",
          )}{" "}
          {provider.baseUrl} · {provider.model}
        </p>
      ) : (
        <p>
          {t(
            "请先在模型与设置中启用问答服务。",
            "Enable a chat service in Settings first.",
          )}
        </p>
      )}
      {automatic && ids.some((id) => maintenanceIds.includes(id)) && (
        <p>
          {t(
            "部分资料已允许全文取材。本次选段不会更改授权，可在空间设置中调整。",
            "Some sources already allow full-text use. This request leaves existing access unchanged. Manage it in Space settings.",
          )}
        </p>
      )}
      {progress}
      <div className="modal-actions">
        <button onClick={onCancel} disabled={busy}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="primary"
          disabled={
            busy ||
            !provider ||
            !title.trim() ||
            !selected.length ||
            !!missing.length ||
            !!revoked.length ||
            outdated ||
            authorized.length + newCount > 1000
          }
          onClick={() => setReview(true)}
        >
          {t("核对节选", "Review excerpts")}
        </button>
      </div>
    </section>
  );
}
