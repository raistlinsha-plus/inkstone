import { invoke } from "@tauri-apps/api/core";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ModalDialog from "../ModalDialog";
import { msg, systemMessage, translate as t } from "../i18n";
import type { LibraryProject } from "../library";
import { imeBoundary } from "../platform/ime";
import "./space-name-dialog.css";

interface Props {
  projects: LibraryProject[];
  project?: LibraryProject;
  returnFocus?: HTMLElement;
  backdropClassName?: string;
  onBeforeAction?: () => Promise<boolean>;
  onMutationBusy?: (busy: boolean) => void;
  onRefresh: () => Promise<void>;
  onSaved: (id: string, title: string) => void;
  onClose: () => void;
}

export default function SpaceNameDialog({
  projects,
  project,
  returnFocus,
  backdropClassName,
  onBeforeAction,
  onMutationBusy,
  onRefresh,
  onSaved,
  onClose,
}: Props) {
  const fieldId = useId();
  const input = useRef<HTMLInputElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const flight = useRef(false);
  const [name, setName] = useState(project?.title ?? "");
  const [savedId, setSavedId] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = project ? msg("重命名空间") : msg("新建空间");
  const duplicate = t(
    "已有同名空间，请换一个名称。",
    "A space with this name already exists. Choose another name.",
  );

  useLayoutEffect(() => {
    if (project) input.current?.select();
  }, []);
  useLayoutEffect(() => {
    if (error && !busy) (savedId ? retry.current : input.current)?.focus();
  }, [busy, error, savedId]);

  async function save() {
    const title = name.trim();
    if (!title || flight.current) return;
    if (
      !savedId &&
      projects.some((p) => p.id !== project?.id && p.title === title)
    ) {
      setError(duplicate);
      input.current?.focus();
      return;
    }
    flight.current = true;
    setBusy(true);
    setError("");
    let id = savedId;
    let locked = false;
    try {
      if (!id && onBeforeAction && !(await onBeforeAction())) return;
      onMutationBusy?.(true);
      locked = true;
      if (!id) {
        if (project) {
          await invoke("library_rename_project", { id: project.id, title });
          id = project.id;
        } else {
          id = (
            await invoke<LibraryProject>("library_create_project", { title })
          ).id;
        }
        setSavedId(id);
      }
      await onRefresh();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      setError(detail === "空间名称重复" ? duplicate : systemMessage(detail));
      return;
    } finally {
      if (locked) onMutationBusy?.(false);
      flight.current = false;
      setBusy(false);
    }
    onSaved(id, title);
  }

  return createPortal(
    <ModalDialog
      label={heading}
      className="space-name-dialog"
      backdropClassName={backdropClassName}
      busy={busy}
      returnFocus={returnFocus}
      onClose={onClose}
    >
      <h2>{heading}</h2>
      <form
        {...imeBoundary}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {savedId ? (
          <p role="status">
            {error
              ? t(
                  "空间已保存，重新加载列表即可继续。",
                  "Your space was saved. Reload the list to continue.",
                )
              : t(
                  "空间已保存，正在刷新列表…",
                  "Space saved. Refreshing the list…",
                )}
          </p>
        ) : (
          <>
            <label htmlFor={fieldId}>{msg("空间名称")}</label>
            <input
              id={fieldId}
              data-autofocus
              ref={input}
              value={name}
              autoComplete="off"
              readOnly={busy}
              aria-invalid={!!error}
              aria-describedby={error ? fieldId + "-error" : undefined}
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
            />
          </>
        )}
        {error && (
          <p role="alert" id={fieldId + "-error"}>
            {error}
          </p>
        )}
        <div className="space-name-dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            {savedId ? msg("关闭") : msg("取消")}
          </button>
          <button ref={retry} type="submit" disabled={!name.trim() || busy}>
            {savedId
              ? t("重新加载列表", "Reload list")
              : project
                ? msg("保存名称")
                : msg("创建")}
          </button>
        </div>
      </form>
    </ModalDialog>,
    document.body,
  );
}
