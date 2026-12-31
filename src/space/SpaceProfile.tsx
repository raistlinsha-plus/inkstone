import { useEffect, useRef, useState } from "react";
import { FolderOpen, Pin, Settings2 } from "lucide-react";
import { invoke } from "../platform/ipc";
import { useLocale, systemMessage } from "../i18n";
import { layout, type Layout } from "../library/Organization";
import { SpaceBadge, colors, colorIndex } from "../library/SpaceDirectory";
import type { LibraryProject } from "../library";
import type { SpaceLibrary } from "./SpaceSheet";

export default function SpaceProfile({
  project,
  root,
  library,
  busy,
  manage,
}: {
  project: LibraryProject;
  root: string;
  library: SpaceLibrary;
  busy: boolean;
  manage: () => void;
}) {
  const { t } = useLocale();
  const [data, apply] = useState<Layout>();
  const [failure, fail] = useState("");
  const [notice, inform] = useState("");
  const [ticket, retry] = useState(0);
  const [saving, pending] = useState(false);
  const lock = useRef(false);
  const [editing, edit] = useState(false);
  const fallback = colorIndex(project.id);
  const [color, choose] = useState(project.color ?? fallback);
  const [description, type] = useState("");
  const savedColor = data?.profile?.color ?? project.color ?? fallback;
  const savedText = data?.profile?.description ?? "";
  const dirty = color !== savedColor || description !== savedText;
  const pinned = data?.pinned ?? project.pinned;
  const disabled = busy || saving;
  const controls = [
    t("青绿", "Jade"),
    t("雾蓝", "Blue"),
    t("紫藤", "Purple"),
    t("玫瑰", "Rose"),
    t("琥珀", "Amber"),
    t("石灰", "Slate"),
  ];

  useEffect(() => {
    let disposed = false;
    if (!("__TAURI_INTERNALS__" in window)) return;
    fail("");
    void layout(project.id)
      .then((row) => {
        if (disposed || !row) return;
        apply(row);
        choose(row.profile?.color ?? project.color ?? fallback);
        type(row.profile?.description ?? "");
      })
      .catch((e) => {
        if (!disposed) fail(systemMessage(String(e)));
      });
    return () => {
      disposed = true;
    };
  }, [project.id, ticket, fallback]);

  async function save(action: "profile" | "pin") {
    if (lock.current || disabled || !data || data.archived) return;
    fail("");
    inform("");
    lock.current = true;
    pending(true);
    library.onMutationBusy(true);
    try {
      const payload =
        action === "pin"
          ? String(!pinned)
          : JSON.stringify({ description: description.trim(), color });
      const next = await layout(project.id, action, payload);
      apply(next);
      choose(next.profile?.color ?? fallback);
      type(next.profile?.description ?? "");
      edit(false);
      window.dispatchEvent(new Event("inkstone-folders"));
      inform(t("已保存", "Saved"));
      await library.onRefresh();
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      pending(false);
      lock.current = false;
      library.onMutationBusy(false);
    }
  }
  const reset = () => {
    choose(savedColor);
    type(savedText);
    edit(false);
    fail("");
  };
  return (
    <section
      className="sm-profile"
      aria-label={t("空间资料", "Space profile")}
      data-rules-busy={saving}
      data-rules-dirty={editing && dirty}
    >
      <div className="sm-row">
        <SpaceBadge id={project.id} color={color} />
        <strong>{project.title}</strong>
        {data && !data.archived && !editing && (
          <button
            className="sm-link"
            type="button"
            disabled={disabled}
            onClick={() => {
              inform("");
              edit(true);
            }}
          >
            <Settings2 size={14} />
            {t("编辑资料", "Edit profile")}
          </button>
        )}
        {!editing && data && !data.archived && (
          <button
            className="sm-link"
            type="button"
            disabled={disabled}
            aria-pressed={!!pinned}
            onClick={() => void save("pin")}
          >
            <Pin size={14} />
            {pinned
              ? t("取消置顶空间", "Unpin space")
              : t("置顶空间", "Pin space")}
          </button>
        )}
      </div>
      {editing ? (
        <div className="sm-profile-edit">
          <div
            className="sm-row"
            aria-label={t("空间颜色", "Space color")}
            role="group"
          >
            {colors.map((value, index) => (
              <button
                key={value}
                type="button"
                aria-label={controls[index]}
                title={controls[index]}
                aria-pressed={index === color}
                disabled={disabled}
                onClick={() => choose(index)}
                style={{ background: value }}
              />
            ))}
          </div>
          <input
            value={description}
            maxLength={280}
            autoFocus
            aria-label={t("空间简介", "Space description")}
            placeholder={t(
              "这个空间用来存放什么？",
              "What belongs in this space?",
            )}
            disabled={disabled}
            onChange={(e) => type(e.target.value)}
          />
          <div className="sm-row">
            <button
              type="button"
              className="sm-btn"
              disabled={saving}
              onClick={reset}
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="button"
              className="sm-btn sm-primary"
              disabled={disabled || !dirty}
              onClick={() => void save("profile")}
            >
              {t("保存资料", "Save profile")}
            </button>
          </div>
        </div>
      ) : (
        <>
          {savedText && <p>{savedText}</p>}
          <div className="sm-row sm-local-path">
            <span title={root}>{root}</span>
            <button
              type="button"
              className="sm-link"
              disabled={disabled}
              onClick={() =>
                void invoke("library_reveal", { projectId: project.id }).catch(
                  (e) => fail(systemMessage(String(e))),
                )
              }
            >
              <FolderOpen size={14} />
              {t("在 Finder 中显示", "Show in Finder")}
            </button>
            {library.onSpaces && (
              <button
                type="button"
                className="sm-link"
                disabled={disabled}
                onClick={manage}
              >
                {t("管理空间与归档", "Manage spaces & archives")}
              </button>
            )}
          </div>
        </>
      )}
      {notice && <span role="status">{notice}</span>}
      {failure && (
        <div role="alert">
          {failure}{" "}
          {!data && (
            <button
              type="button"
              className="sm-link"
              onClick={() => retry((n) => n + 1)}
            >
              {t("重试", "Retry")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
