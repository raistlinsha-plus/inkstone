import { useEffect, useRef, useState, type RefObject } from "react";
import type { EditorHandle } from "../Editor";
import { invoke } from "../platform/ipc";
import type { Workspace } from "../types";
import { translate as t } from "../i18n";
export type RecoveryDraft = { content: string; baseHash: string };
export const draftChanged = () => t("恢复草稿已变化，请保留当前输入并重新核对。", "The recovery draft changed. Keep your edits and review it again.");
class DraftChangedError extends Error {}
export const staleDraft = (e: unknown) => e instanceof DraftChangedError ||
  (e instanceof Error ? e.message : String(e)).startsWith("DRAFT_CHANGED:");

interface DocumentState {
  path: string;
  content: string;
  saved: string;
  hash: string;
  revision: number;
  conflict: boolean;
  recovered: boolean;
  missing?: boolean;
  draftSaved?: string;
  draftBase?: string;
  protectedDraft?: RecoveryDraft;
}
interface Options {
  workspaceRef: RefObject<Workspace | null>;
  libraryMutationBusy: boolean;
  formatError(error: unknown): string;
  onError(error: unknown): void;
  onSaved(warning?: string | null): void;
}

export function useDocumentPersistence({
  workspaceRef,
  libraryMutationBusy,
  formatError,
  onError,
  onSaved,
}: Options) {
  const editorHandle = useRef<EditorHandle>(null);
  const [document, setDocument] = useState<DocumentState | null>(null);
  const docRef = useRef(document);
  docRef.current = document;
  const [saving, setSaving] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [saveWarning, setSaveWarning] = useState("");
  const saveInFlight = useRef<Promise<void> | null>(null);
  const draftInFlight = useRef<Promise<void>>(Promise.resolve());
  // Only a draft written by this editor, or explicitly recovered into it,
  // belongs to us. A declined recovery may still exist at the same path.
  const lastDraft = useRef<{
    path: string;
    revision: number;
    root: string | undefined;
    value: RecoveryDraft | null;
  } | null>(null);
  const dirty = document !== null && document.content !== document.saved;

  function syncEditor() {
    const doc = docRef.current;
    if (doc?.protectedDraft) return doc;
    const live = editorHandle.current?.getContent();
    if (doc && live !== undefined && live !== doc.content) {
      const next = { ...doc, content: live };
      setSaveWarning("");
      docRef.current = next;
      setDocument(next);
      return next;
    }
    return doc;
  }
  function sameDocument(doc: DocumentState, root: string | undefined) {
    return workspaceRef.current?.root === root &&
      docRef.current?.path === doc.path && docRef.current.revision === doc.revision;
  }
  function ownedDraft(doc: DocumentState): RecoveryDraft | null {
    const owned = lastDraft.current;
    if (owned && owned.path === doc.path && owned.revision === doc.revision &&
        owned.root === workspaceRef.current?.root)
      return owned.value;
    return doc.draftSaved !== undefined
      ? { content: doc.draftSaved, baseHash: doc.draftBase ?? doc.hash } : null;
  }
  async function persistDraft() {
    const doc = syncEditor(),
      root = workspaceRef.current?.root;
    if (!doc || doc.protectedDraft) {
      await draftInFlight.current.catch(() => {});
      return;
    }
    const previous = draftInFlight.current.catch(() => {});
    const pending = (async () => {
      await previous;
      try {
        if (!sameDocument(doc, root)) return;
        const expected = ownedDraft(doc);
        const baseHash = doc.conflict ? doc.draftBase ?? doc.hash : doc.hash;
        let draftSaved: string | undefined;
        if (doc.content === doc.saved && !doc.conflict) {
          // Wait for any pending write before checking ownership. Undo may
          // have arrived before save_draft had a chance to update React.
          if (!expected || docRef.current?.content !== doc.saved || docRef.current.conflict)
            return;
          await invoke("discard_draft", { path: doc.path, workspaceRoot: root, expected });
          lastDraft.current = {root, path: doc.path, revision: doc.revision, value: null};
        } else {
          await invoke("save_draft", {
            path: doc.path,
            content: doc.content,
            baseHash,
            expected,
            workspaceRoot: root,
          });
          draftSaved = doc.content;
          lastDraft.current = {
            path: doc.path, revision: doc.revision, root,
            value: { content: doc.content, baseHash },
          };
        }
        if (sameDocument(doc, root)) {
          setDocument((old) =>
            old?.path === doc.path && old.revision === doc.revision
              ? { ...old, draftSaved, draftBase: draftSaved === undefined ? undefined : baseHash, recovered: draftSaved !== undefined && old.recovered }
              : old,
          );
          setDraftError("");
        }
      } catch (e) {
        const error = staleDraft(e) ? new DraftChangedError(draftChanged()) : e;
        if (sameDocument(doc, root)) setDraftError(formatError(error));
        throw error;
      }
    })();
    draftInFlight.current = pending;
    return pending;
  }
  async function saveCurrent(): Promise<void> {
    if (saveInFlight.current) {
      await saveInFlight.current;
      return saveCurrent();
    }
    const doc = syncEditor(), root = workspaceRef.current?.root;
    if (!doc || doc.protectedDraft) return;
    if (doc.conflict) {
      await persistDraft();
      throw new Error(
        doc.missing
          ? "原文件不可访问，可恢复原位置或另存为。"
          : "文件有外部修改，请载入磁盘版本或另存为",
      );
    }
    if (doc.content === doc.saved) return persistDraft();
    setSaving(true);
    const promise = (async () => {
      try {
        try {
          await persistDraft();
        } catch (e) {
          // A stale slot belongs to another editing session. Never turn that
          // refusal into permission to overwrite the corresponding document.
          if (staleDraft(e)) throw e;
          /* A successful file save remains sufficient for an I/O failure. */
        }
        if (!sameDocument(doc, root)) return;
        const result = await invoke("save_file", {
          path: doc.path,
          content: doc.content,
          expectedHash: doc.hash,
          workspaceRoot: root,
        });
        if (!sameDocument(doc, root)) return;
        // save_file removes a matching draft. Keep ownership of a later edit.
        const owned = lastDraft.current;
        if (owned?.root === root && owned?.revision === doc.revision &&
            owned.path === doc.path && owned.value?.content === doc.content)
          lastDraft.current = { ...owned, value: null };
        const hash = result.hash;
        setSaveWarning(result.warning ?? "");

        setDraftError("");
        setDocument((old) =>
          old?.path === doc.path && old.revision === doc.revision
            ? {
                ...old,
                saved: doc.content,
                hash,
                recovered: false,
                conflict: false,
                missing: false,
                draftSaved: undefined,
                draftBase: undefined,
              }
            : old,
        );
        if (docRef.current?.path === doc.path)
          docRef.current = {
            ...docRef.current,
            saved: doc.content,
            hash,
            recovered: false,
            draftSaved: undefined,
            draftBase: undefined,
          };
        onSaved(result.warning);
      } catch (e) {
        if (sameDocument(doc, root) && String(e).includes("CONFLICT:"))
          setDocument((old) =>
            old?.path === doc.path && old.revision === doc.revision ? { ...old, conflict: true } : old,
          );
        throw e;
      } finally {
        setSaving(false);
        saveInFlight.current = null;
      }
    })();
    saveInFlight.current = promise;
    return promise;
  }
  useEffect(() => {
    if (libraryMutationBusy || !document || document.protectedDraft) return;
    if (!dirty && !document.conflict) {
      if (document.draftSaved !== undefined && !saveInFlight.current)
        void persistDraft().catch(onError);
      return;
    }
    const draft = setTimeout(() => void persistDraft().catch(onError), 400);
    const auto = document.conflict
      ? null
      : setTimeout(() => void saveCurrent().catch(onError), 1400);
    return () => {
      clearTimeout(draft);
      if (auto) clearTimeout(auto);
    };
  }, [
    document?.content,
    !dirty && document?.draftSaved,
    document?.path,
    document?.conflict,
    document?.saved,
    libraryMutationBusy,
  ]);

  return {
    document,
    setDocument,
    docRef,
    editorHandle,
    dirty,
    saving,
    draftError,
    setDraftError,
    saveWarning,
    setSaveWarning,
    saveInFlight,
    draftInFlight,
    syncEditor,
    ownedDraft,
    persistDraft,
    saveCurrent,
  };
}
