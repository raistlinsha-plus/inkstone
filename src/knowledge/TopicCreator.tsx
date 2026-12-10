import { useState } from "react";
import { translate as t } from "../i18n";
import type { LibraryDocument } from "../library";
import { imageName } from "../library/mediaTypes";

export interface TopicRequest {
  target?: { pageId: string; revision: number };
  title: string;
  documentIds: string[];
}
export default function TopicCreator({
  docs,
  initial,
  topics,
  initialTarget,
  authorized,
  automatic,
  provider,
  busy,
  onSubmit,
  onCancel,
}: {
  docs: LibraryDocument[];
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
  onSubmit: (input: TopicRequest) => void;
  onCancel: () => void;
}) {
  const [targetId, setTargetId] = useState(initialTarget ?? "");
  const target = topics.find((t) => t.id === targetId);
  const [title, setTitle] = useState(target?.title ?? "");
  const [ids, setIds] = useState([
    ...new Set([...initial, ...(target?.sourceIds ?? [])]),
  ]);
  const eligible = docs.filter((d) => !imageName(d.path));
  const selected = eligible.filter((d) => ids.includes(d.id));
  return (
    <section className="topic-compose">
      <h3>{t("整理为专题", "Create a topic")}</h3>
      {!!topics.length && (
        <label>
          {t("整理目标", "Destination")}
          <select
            value={targetId}
            disabled={busy}
            onChange={(e) => {
              const next = topics.find((t) => t.id === e.target.value);
              setTargetId(next?.id ?? "");
              setTitle(next?.title ?? "");
              setIds([...new Set([...initial, ...(next?.sourceIds ?? [])])]);
            }}
          >
            <option value="">{t("创建新专题", "Create a new topic")}</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} · v{t.revision}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t("专题名称", "Topic name")}
        <input
          autoFocus
          maxLength={120}
          value={title}
          disabled={busy || !!target}
          onChange={(e) => setTitle(e.target.value)}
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
                setIds((old) =>
                  e.target.checked
                    ? [...old, d.id]
                    : old.filter((v) => v !== d.id),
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
      <div className="modal-actions">
        <button onClick={onCancel} disabled={busy}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="primary"
          disabled={busy || !provider || !title.trim() || !selected.length}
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
