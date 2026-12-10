import { type ReactNode, useState } from "react";
import { translate as t } from "../i18n";
import type { LibraryDocument } from "../library";
import { draftKey, readDraft, type Draft } from "./topicDraft";
import { imageName } from "../library/mediaTypes";

export interface TopicRequest {
  target?: { pageId: string; revision: number };
  title: string;
  documentIds: string[];
}
export default function TopicCreator({
  docs,
  projectId,
  workspaceRoot,
  initial,
  topics,
  initialTarget,
  authorized,
  automatic,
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
  topics: {
    id: string;
    title: string;
    revision: number;
    sourceIds?: string[];
  }[];
  initialTarget?: string;
  authorized: string[];
  automatic: boolean;
  provider?: { baseUrl: string; model: string };
  busy: boolean;
  progress?: ReactNode;
  onSubmit: (input: TopicRequest) => void;
  onCancel: () => void;
}) {
  const keyFor = (id: string) => draftKey(workspaceRoot, projectId, id);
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
      title: topic?.title ?? "",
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
      authorizedIds: next.filter(
        (id) => authorized.includes(id) || draft.authorizedIds.includes(id),
      ),
    });
  }
  return (
    <section className="topic-compose">
      <h3>{t("整理为专题", "Create a topic")}</h3>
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
          onChange={(e) => edit({ title: e.target.value })}
        />
      </label>
      <fieldset disabled={busy}>
        <legend>{t("本次来源", "Sources for this topic")}</legend>
        {eligible.map((d) => (
          <label key={d.id}>
            <input
              type="checkbox"
              checked={ids.includes(d.id)}
              onChange={(e) =>
                changeIds(
                  e.target.checked
                    ? [...ids, d.id]
                    : ids.filter((id) => id !== d.id),
                )
              }
            />
            {d.title} ·{" "}
            {authorized.includes(d.id)
              ? t("已授权", "Authorized")
              : t("新增授权", "New authorization")}
          </label>
        ))}
      </fieldset>
      <small>
        {t(
          `本次选择 ${ids.length} 篇，其中新增授权 ${newCount} 篇`,
          `Selected ${ids.length} documents, including ${newCount} new authorizations`,
        )}
      </small>
      {provider ? (
        <p>
          {t("本次所选资料将发送至", "Selected sources will be sent to")}{" "}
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
      {automatic && (
        <p>
          {t(
            "本空间已启用自动维护，新增授权资料也会进入维护范围。",
            "Automatic maintenance is enabled and includes newly authorized sources.",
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
          onClick={() =>
            onSubmit({
              target: target
                ? { pageId: target.id, revision: target.revision }
                : undefined,
              title: title.trim(),
              documentIds: selected.map((d) => d.id),
            })
          }
        >
          {t("确认资料并生成待审稿", "Confirm sources and prepare draft")}
        </button>
      </div>
    </section>
  );
}
