import { useId, useState } from "react";
import { translate as t, msg } from "../i18n";
import type { LibraryDocument } from "../library";
import type { WikiPolicy } from "./WikiPanel";
import WikiDocumentPicker from "./WikiDocumentPicker";
import "./wikiMaintenance.css";

type Mode = "manual" | "draft" | "automatic";

export default function WikiMaintenance({
  policy,
  saved,
  docs,
  provider,
  patch,
  busy,
  remaining,
  changedProvider,
  coverage = [],
  pendingCount = 0,
}: {
  policy: WikiPolicy;
  saved: WikiPolicy;
  docs: LibraryDocument[];
  provider?: { baseUrl: string; model: string };
  patch: (value: Partial<WikiPolicy>) => void;
  busy: boolean;
  remaining?: number;
  changedProvider: boolean;
  coverage?: { documentId: string; status: string }[];
  pendingCount?: number;
}) {
  const [filter, setFilter] = useState("");
  const [purgeFilter, setPurgeFilter] = useState("");
  const [purging, setPurging] = useState(false);
  const name = useId();
  const modes: [Mode, string, string][] = [
    [
      "manual",
      t("按需整理", "On demand"),
      t(
        "由你发起整理，发布前审阅。",
        "You start each request and review before publishing.",
      ),
    ],
    [
      "draft",
      t("自动起草", "Prepare drafts"),
      t(
        "授权资料有变化时准备草稿，由你发布。",
        "Prepare a draft when approved sources change. You publish it.",
      ),
    ],
    [
      "automatic",
      t("常规更新自动发布", "Publish routine updates"),
      t(
        "仅自动发布核验通过的常规摘录，金额与新观点仍需审阅。",
        "Only verified routine excerpts. Review amounts and new claims.",
      ),
    ],
  ];
  const approved = policy.maintenanceIds ?? [];
  const mode = policy.automatic
    ? "automatic"
    : policy.autoDraft
      ? "draft"
      : "manual";
  const running =
    policy.enabled &&
    !policy.paused &&
    mode !== "manual" &&
    approved.length > 0;
  // Preview authorizations, not content. Mirror native batch ordering and
  // source-fingerprint invalidation. Final eligibility is checked on dispatch.
  const available = new Map(docs.map((d) => [d.id, d.title]));
  const statuses = new Map(coverage.map((c) => [c.documentId, c.status]));
  const reset = changedProvider || saved.topic !== policy.topic.trim();
  const granted = new Set(policy.documentIds);
  const eligible = [...new Set(approved)]
    .sort()
    .filter(
      (id) =>
        granted.has(id) &&
        available.has(id) &&
        !["unavailable", "empty"].includes(statuses.get(id) ?? ""),
    );
  const waiting = eligible.filter(
    (id) => reset || !statuses.has(id) || statuses.get(id) === "pending",
  );
  const retryable =
    !waiting.length &&
    mode === "manual" &&
    eligible.some((id) =>
      ["omitted", "partial", "retry"].includes(statuses.get(id) ?? ""),
    );
  const mayRun =
    policy.enabled &&
    !policy.paused &&
    provider &&
    policy.topic.trim() &&
    remaining !== 0 &&
    pendingCount < 200;
  const next = mayRun ? waiting.slice(0, 5) : [];
  const revoked = (saved.maintenanceIds ?? []).filter(
    (id) => !approved.includes(id),
  ).length;
  const sourceSet = new Set(saved.documentIds);
  const retained = policy.documentIds.filter((id) => sourceSet.has(id));
  const newSources = approved.filter((id) => !sourceSet.has(id));
  return (
    <>
      <div className="wm-row">
        <label>
          <input
            type="checkbox"
            checked={policy.enabled}
            disabled={busy}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          {msg("启用当前空间的 Wiki")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={policy.paused}
            disabled={busy || !policy.enabled}
            onChange={(e) => patch({ paused: e.target.checked })}
          />
          {t("暂停维护", "Pause maintenance")}
        </label>
      </div>
      {!policy.enabled ? (
        <p>
          {t(
            "关闭后专题不参与问答，已有专题和历史仍保留。首次选段创建专题也可直接从文档开始。",
            "When off, topic answers are unavailable. Existing topics and history are kept. Start your first topic directly from a document.",
          )}
        </p>
      ) : (
        policy.paused && (
          <p role="status">
            {t(
              "保存后停止整理，保留已有专题、维护方式与历史。",
              "Save to stop processing. Topics, history and your maintenance mode are kept.",
            )}
          </p>
        )
      )}
      <label className="wm-topic">
        {t("关注的知识专题","Knowledge topics to follow")}
        <input
          type="text"
          maxLength={120}
          placeholder={t(
            "例如，项目进展与决策依据",
            "For example, project updates and decisions",
          )}
          value={policy.topic}
          disabled={busy}
          onChange={(e) => patch({ topic: e.target.value })}
        />
      </label>
      <div className="wm-modes" role="radiogroup" aria-label={msg("维护方式")}>
        {modes.map(([key, title, description]) => (
          <label key={key} data-current={mode === key}>
            <input
              type="radio"
              name={name}
              aria-label={title}
              value={key}
              checked={mode === key}
              disabled={busy}
              onChange={() =>
                patch({
                  automatic: key === "automatic",
                  autoDraft: key === "draft",
                })
              }
            />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </div>
      <div className="wm-destination">
        <div className="wm-row">
          <strong>
            {running && mayRun
              ? t("资料变化后自动整理", "Automatic when sources change")
              : mayRun && mode === "manual"
                ? t("手动发起后才会整理", "Runs only on your request")
                : t("暂无批量发送", "No batch ready")}
          </strong>
          {remaining !== undefined && (
            <span>
              {t(
                `今日还可整理 ${remaining}/6 次`,
                `${remaining}/6 calls left today`,
              )}
            </span>
          )}
        </div>
        <div
          className="wm-preview"
          role="group"
          aria-label={t("下次整理范围", "Next batch scope")}
        >
          <div className="wm-row">
            <span>{t("下次整理范围", "Next batch scope")}</span>
            <strong aria-live="polite">
              {mayRun && retryable
                ? t("手动可重试 1 篇", "One manual retry available")
                : t("候选资料", "Candidates") + " · " + next.length}
            </strong>
          </div>
          {next.length > 0 && (
            <ul>
              {next.map((id) => (
                <li key={id} dir="auto">
                  {available.get(id)}
                </li>
              ))}
            </ul>
          )}
          <small>
            {!policy.enabled || policy.paused
              ? t(
                  "关闭或暂停后，不会发起新的整理请求。",
                  "When off or paused, no new requests start.",
                )
              : remaining === 0
                ? t("今日额度已用完。", "Daily limit reached.")
                : pendingCount >= 200
                  ? t("请先处理待审改动。", "Review pending changes first.")
                  : !mayRun
                    ? t("请核对主题和模型设置。", "Check the topic and model.")
                    : !next.length && !retryable
                      ? t(
                          "当前没有待整理的可用资料。",
                          "No available sources are waiting.",
                        )
                      : t(
                          "按授权顺序每批最多 5 篇。发送前再核对权限、原文和模型预算。",
                          "Up to 5 notes per batch. Permissions, current text and model budget are rechecked before sending.",
                        )}
          </small>
          {revoked > 0 && (
            <small>
              {t("保存后停止全文取材", "Full-text access ends on save") +
                " · " +
                revoked}
            </small>
          )}
          {saved.enabled &&
            !saved.paused &&
            (saved.automatic || saved.autoDraft) &&
            (revoked > 0 ||
              policy.paused ||
              !policy.enabled ||
              mode === "manual") && (
              <small className="wm-notice">
                {t(
                  "保存前，原有自动维护授权仍有效。",
                  "Until saved, the previous automatic access remains in effect.",
                )}
              </small>
            )}
        </div>
        {changedProvider && policy.enabled && !policy.paused && (
          <p className="wm-notice" role="status">
            {t(
              "模型或账号已变化。保存将允许下方接收方使用所选全文资料。",
              "The model or account changed. Saving grants the destination below access to selected full-text sources.",
            )}
          </p>
        )}
        {provider ? (
          <p>
            {t("模型接收方", "Model destination")} · {provider.model} ·{" "}
            {provider.baseUrl}
          </p>
        ) : (
          <p>
            {t(
              "暂未启用问答模型。仍可暂停或关闭维护。",
              "No chat model enabled. You can still pause or turn off maintenance.",
            )}
          </p>
        )}
        {policy.enabled &&
          !policy.paused &&
          mode !== "manual" &&
          !approved.length && (
            <p>
              {t(
                "尚未授权全文取材，自动维护不会运行。",
                "Automatic maintenance waits until you approve full-text sources.",
              )}
            </p>
          )}
        {saved.revision > 0 && saved.maintenanceIds === null && (
          <p className="wm-notice">
            {t(
              "旧版无法区分选段与全文授权。已保留专题和出处，请重新选择允许全文取材的资料。",
              "Earlier versions did not separate excerpts from full-text access. Topics and citations are kept. Choose full-text sources again.",
            )}
          </p>
        )}
      </div>
      <details
        className="wm-docs"
        open={!saved.documentIds.length || saved.maintenanceIds === null}
      >
        <summary>
          {t(
            `允许全文取材 · ${approved.length} 篇`,
            `Full-text sources · ${approved.length}`,
          )}
        </summary>
        <p>
          {t(
            "所选文档可用于批量整理。启用自动维护后，模型可在预算内读取这些文档的全文。取消勾选只停止取材，不清除专题。",
            "Batch processing can use the selected documents. Automatic maintenance may send their full text within the model budget. Uncheck a source to stop processing without deleting topics.",
          )}
        </p>
        <WikiDocumentPicker
          documents={docs}
          selectedIds={approved}
          filter={filter}
          onFilter={setFilter}
          busy={busy}
          authorized={retained}
          onChange={(maintenanceIds) =>
            patch({
              maintenanceIds,
              documentIds: [...new Set([...retained, ...maintenanceIds])],
            })
          }
        />
      </details>
      {saved.documentIds.length > 0 && (
        <div className="wm-retain">
          <div className="wm-row">
            <strong>
              {t(
                `保留本机核验出处 · ${policy.documentIds.length} 篇`,
                `Local citation sources · ${policy.documentIds.length}`,
              )}
            </strong>
            <button
              type="button"
              className="sm-btn"
              aria-expanded={purging}
              onClick={() => setPurging(!purging)}
            >
              {t("管理出处与清理", "Manage citation history")}
            </button>
          </div>
          {purging && (
            <>
              <p>
                {t(
                  "移除出处会清除相关专题和历史。仅停止自动整理，请在上方取消全文取材。",
                  "Removing citations deletes related topics and history. To stop processing, uncheck full-text access above instead.",
                )}
              </p>
              <WikiDocumentPicker
                documents={docs.filter((d) => sourceSet.has(d.id))}
                selectedIds={retained}
                filter={purgeFilter}
                onFilter={setPurgeFilter}
                busy={busy}
                onChange={(kept) => {
                  const documentIds = [...new Set([...kept, ...newSources])];
                  patch({
                    documentIds,
                    maintenanceIds: approved.filter((id) =>
                      documentIds.includes(id),
                    ),
                  });
                }}
              />
            </>
          )}
        </div>
      )}
    </>
  );
}
