import { invoke as invokeOther } from "@tauri-apps/api/core";
import { invoke } from "../platform/ipc";
import { translate as t } from "../i18n";
import { detachTaskLinks } from "../tasks/TaskChat";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AssistantDraftContext,
  Conversation,
  ConversationSummary,
  StartQuestion,
} from "./types";

export type ConversationTarget = Pick<ConversationSummary, "id" | "title" | "revision"> & {
  workspaceKey?: string;
  active: boolean;
};

type Draft = {
  scope: string | null;
  text: string;
  context?: AssistantDraftContext;
};

function compactDraftContext(
  context: AssistantDraftContext | undefined,
): AssistantDraftContext {
  const result: AssistantDraftContext = {};
  const {
    projectId, image, topic,
    documentIds = [],
    attachments = [],
  } = context?.sources ?? {};
  if (projectId || documentIds.length || attachments.length)
    result.sources = { projectId: projectId ?? null, documentIds, attachments, ...(image ? { image } : {}), ...(topic ? { topic } : {}) };
  if (context?.webAccess === "local-only") result.webAccess = "local-only";
  if (context?.branch)
    result.branch = { parentTurnId: context.branch.parentTurnId };
  return result;
}
type RunningQuestion = {
  id: string;
  conversationId: string;
  scope: string | null;
  owner: string | undefined;
  writes: Promise<boolean>;
  finished: Promise<void>;
};

/** Persistent assistant data; request ownership is scoped to the current workspace. */
export function useAssistant(
  workspaceRoot: string | undefined,
  general = false,
) {
  const root = general ? "general:" : workspaceRoot;
  const withOwner = useCallback(
    <T extends object>(args: T) => general ? { ...args, general: true } : args,
    [general],
  );
  const request = useCallback(
    <T>(command: "assistant_list" | "assistant_get" | "assistant_create" | "assistant_update" |
      "assistant_save_running_draft" | "assistant_select_candidate",
      args: Record<string, unknown>) => invokeOther<T>(command, withOwner(args)),
    [withOwner],
  );
  const [conversation, setConversation] = useState<Conversation | null>(null),
    [summaries, setSummaries] = useState<ConversationSummary[]>([]),
    [error, setError] = useState(""),
    [draftError, setDraftError] = useState(""),
    [loading, setLoading] = useState(false);
  const [loadedRoot, setLoadedRoot] = useState(root);
  const current = useRef<Conversation | null>(null),
    lastGeneralConversation = useRef<string | null | undefined>(undefined),
    generation = useRef(0),
    rootRef = useRef(root),
    queue = useRef<Promise<unknown>>(Promise.resolve());
  rootRef.current = root;
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    pendingDraft = useRef<Draft | null>(null);
  const runs = useRef(new Map<string, RunningQuestion>());
  const install = useCallback((next: Conversation | null) => {
    current.current = next;
    if (next && rootRef.current === "general:")
      lastGeneralConversation.current = next.id;
    setConversation(next);
  }, []);
  const listRequest = useRef(0);
  const list = useCallback(
    async (includeArchived = true, query = "") => {
      const epoch = generation.current;
      if (!rootRef.current) return;
      const requestId = ++listRequest.current;
      const rows = await request<ConversationSummary[]>("assistant_list", {
        includeArchived,
        query,
      });
      if (epoch === generation.current && requestId === listRequest.current)
        setSummaries(Array.isArray(rows) ? rows : []);
    },
    [request],
  );
  const search = useCallback(
    async (includeArchived: boolean, query: string, offset = 0) => {
      const epoch = generation.current;
      const rows = await request<ConversationSummary[]>("assistant_list", {
        includeArchived,
        query,
        offset,
      });
      if (epoch !== generation.current) throw Error("空间已变化");
      return Array.isArray(rows) ? rows : [];
    },
    [request],
  );
  useEffect(() => {
    ++generation.current;
    setLoadedRoot(root);
    install(null);
    setSummaries([]);
    setError("");
    setDraftError("");
    pendingDraft.current = null;
    if (draftTimer.current) clearTimeout(draftTimer.current);
    let active = true;
    if (root) {
      setLoading(true);
      void (async () => {
        const rows = await request<ConversationSummary[]>("assistant_list", {
          includeArchived: true,
          query: "",
        });
        if (!active) return;
        setSummaries(Array.isArray(rows) ? rows : []);
        const first = Array.isArray(rows)
          ? rows.find((x) => !x.archived)
          : undefined;
        const remembered = general
          ? lastGeneralConversation.current
          : undefined;
        if (remembered === null || current.current) return;
        if (remembered && remembered !== first?.id) {
          try {
            const next = await request<Conversation>("assistant_get", {
              conversationId: remembered,
            });
            if (!active || current.current) return;
            if (next?.id === remembered) {
              install(next);
              return;
            }
          } catch {
            if (!active || current.current) return;
          }
        }
        if (!first) return;
        const next = await request<Conversation>("assistant_get", {
          conversationId: first.id,
        });
        if (active && !current.current) install(next);
      })()
        .catch((e) => {
          if (active) setError(String(e));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else setLoading(false);
    return () => {
      active = false;
      ++generation.current;
      if (draftTimer.current) clearTimeout(draftTimer.current);
    };
  }, [root, general, install, list, request]);
  const serial = useCallback(<T>(fn: () => Promise<T>) => {
    const epoch = generation.current;
    const job = queue.current
      .catch(() => {})
      .then(async () => {
        if (epoch !== generation.current) throw Error("空间已变化");
        return fn();
      });
    queue.current = job;
    return job;
  }, []);
  const create = useCallback(
    (scope: string | null, title?: string) =>
      serial(async () => {
        const epoch = generation.current;
        const next = await request<Conversation>("assistant_create", {
          scope,
          title,
        });
        if (epoch !== generation.current) throw Error("空间已变化");
        if (!next?.id) throw Error("会话服务暂不可用");
        install(next);
        await list();
        return next;
      }),
    [serial, install, list, request],
  );
  const load = useCallback(
    async (id: string) => {
      const epoch = generation.current;
      setLoading(true);
      setError("");
      try {
        const next = await request<Conversation>("assistant_get", {
          conversationId: id,
        });
        if (epoch !== generation.current) return null;
        install(next);
        return next;
      } catch (e) {
        if (epoch === generation.current) setError(String(e));
        throw e;
      } finally {
        if (epoch === generation.current) setLoading(false);
      }
    },
    [install, request],
  );
  const update = useCallback(
    (patch: {
      title?: string;
      archived?: boolean;
      draft?: string;
      draftContext?: AssistantDraftContext;
      activeLeafId?: string;
    }) =>
      serial(async () => {
        const c = current.current;
        if (!c) throw Error("请先建立会话");
        const epoch = generation.current;
        const next = await request<Conversation>("assistant_update", {
          conversationId: c.id,
          expectedRevision: c.revision,
          ...patch,
        });
        if (epoch !== generation.current) throw Error("空间已变化");
        install(next);
        await list();
        return next;
      }),
    [serial, install, list, request],
  );
  const flushDraftOnce = useCallback(async (assertOwner?: () => void) => {
    assertOwner?.();
    const epoch = generation.current;
    const run = current.current && runs.current.get(current.current.id);
    if (run) await run.finished;
    if (epoch !== generation.current) throw Error("空间已变化");
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = null;
    if (!rootRef.current) return;
    if (!pendingDraft.current) {
      // Closing after stop must also wait for a candidate's durable finish,
      // even when the composer is empty.
      await queue.current.catch(() => {});
      if (epoch !== generation.current || !pendingDraft.current) return;
    }
    try {
      // Read the latest pending value when this job runs. A draft may already
      // have been written during generation while this job waited in the queue.
      await serial(async () => {
        assertOwner?.();
        const draft = pendingDraft.current;
        if (!draft) return;
        if (
          !current.current ||
          current.current.archived ||
          current.current.scope !== draft.scope
        ) {
          const next = await request<Conversation>("assistant_create", {
            scope: draft.scope,
          });
          if (epoch !== generation.current) throw Error("空间已变化");
          if (!next?.id) throw Error("会话服务暂不可用");
          install(next);
        }
        const c = current.current!;
        const contextChanged =
          draft.context !== undefined &&
          JSON.stringify(draft.context) !==
            JSON.stringify(compactDraftContext(c.draftContext));
        if (c.draft !== draft.text || contextChanged) {
          const next = await request<Conversation>("assistant_update", {
            conversationId: c.id,
            expectedRevision: c.revision,
            draft: draft.text,
            ...(contextChanged ? { draftContext: draft.context } : {}),
          });
          if (epoch !== generation.current) throw Error("空间已变化");
          // The write already committed. Do not put its text back in a
          // different chat on the next flush if navigation won the race.
          if (current.current?.id === c.id) install(next);
        }
        if (pendingDraft.current === draft) pendingDraft.current = null;
      });
      if (epoch === generation.current) {
        setDraftError("");
        await list().catch((e) => setError(String(e)));
      }
    } catch (e) {
      if (epoch === generation.current)
        setDraftError("问答草稿未保存：" + String(e));
      throw e;
    }
  }, [serial, install, list, request]);
  // A slower write may finish after a newer keystroke or source selection.
  // Explicit flushes must drain those edits before switching owner or quitting.
  const flushDraft = useCallback(async (assertOwner?: () => void) => {
    const epoch = generation.current;
    do {
      await flushDraftOnce(assertOwner);
      assertOwner?.();
      if (generation.current !== epoch) throw Error("空间已变化");
    } while (rootRef.current && pendingDraft.current);
  }, [flushDraftOnce]);
  const ensureGeneral = useCallback(async () => {
    await flushDraft();
    return serial(async () => {
      if (current.current && !current.current.archived) return current.current;
      const epoch = generation.current;
      const next = await request<Conversation>("assistant_create", {
        scope: null,
      });
      if (epoch !== generation.current) throw Error("会话已切换");
      if (!next?.id) throw Error("会话服务暂不可用");
      install(next);
      await list();
      return next;
    });
  }, [flushDraft, serial, request, install, list]);
  const persistDebouncedDraft = useCallback(async () => {
    const draft = pendingDraft.current;
    const run = current.current && runs.current.get(current.current.id);
    if (
      !draft ||
      !run ||
      run.scope !== draft.scope ||
      run.owner !== rootRef.current
    ) {
      await flushDraftOnce();
      return;
    }

    const write = run.writes
      .catch(() => {})
      .then(async () => {
        if (pendingDraft.current !== draft || run.owner !== rootRef.current)
          return false;
        return request<boolean>("assistant_save_running_draft", {
          conversationId: run.conversationId,
          requestId: run.id,
          draft: draft.text,
          ...(draft.context === undefined
            ? {}
            : { draftContext: draft.context }),
        });
      });
    run.writes = write;
    let saved: boolean;
    try {
      saved = await write;
    } catch (e) {
      if (run.owner === rootRef.current && pendingDraft.current === draft)
        setDraftError("问答草稿未保存：" + String(e));
      return;
    }
    if (run.owner !== rootRef.current || pendingDraft.current !== draft)
      return;
    if (saved) {
      pendingDraft.current = null;
      setDraftError("");
    } else {
      // Begin may not have accepted the request yet, or finish may have won
      // the race. The normal queue will use the conversation's final revision.
      await flushDraftOnce();
    }
  }, [flushDraftOnce, request]);
  const flushForNavigation = useCallback(async () => {
    const epoch = generation.current;
    if (draftTimer.current) clearTimeout(draftTimer.current);
    await queue.current.catch(() => {});
    if (epoch !== generation.current) throw Error("空间已变化");
    const run = current.current && runs.current.get(current.current.id);
    if (run) {
      if (pendingDraft.current) await persistDebouncedDraft();
      if (pendingDraft.current) throw Error("请先保存当前会话草稿");
      await run.writes;
      if (pendingDraft.current) throw Error("请先保存当前会话草稿");
    } else {
      await flushDraft();
    }
  }, [flushDraft, persistDebouncedDraft]);
  const saveDraft = useCallback(
    (scope: string | null, text: string, context?: AssistantDraftContext) => {
      pendingDraft.current = {
        scope,
        text,
        context:
          context === undefined ? undefined : compactDraftContext(context),
      };
      if (draftTimer.current) clearTimeout(draftTimer.current);
      draftTimer.current = setTimeout(() => {
        draftTimer.current = null;
        void persistDebouncedDraft().catch(() => {
          /* retained for explicit retry */
        });
      }, 600);
    },
    [persistDebouncedDraft],
  );
  const start = useCallback(
    async (
      scope: string | null,
      input: StartQuestion,
      isStopped?: () => boolean,
      onBound?: (conversationId: string) => void,
    ) => {
      // Editing a turn must never fall through to ordinary chat creation.
      // A draft write can finish after navigation, even within the same scope.
      const ownerId = current.current?.id;
      const ownerEpoch = generation.current;
      const assertEditOwner = () => {
        const value = current.current;
        if (!ownerId || ownerEpoch !== generation.current || value?.id !== ownerId ||
            value.archived || value.scope !== scope ||
            (pendingDraft.current && pendingDraft.current.scope !== scope))
          throw Error(t("会话已切换，请重新核对。", "Conversation changed. Review again."));
      };
      const editing = input.memoryOptions?.editedFrom !== undefined;
      if (editing) assertEditOwner();
      await flushDraft(editing ? assertEditOwner : undefined);
      if (editing) assertEditOwner();
      else if (!current.current || current.current.archived || current.current.scope !== scope)
        await create(scope);
      {
        if (isStopped?.()) throw Error("已停止生成，问题未发送。");
        const c = current.current!;
        const owner = rootRef.current;
        if (runs.current.has(c.id)) throw Error("此会话正在生成");
        let finish!: () => void;
        const finished = new Promise<void>(resolve => { finish = resolve; });
        const epoch = generation.current;
        const run: RunningQuestion = {
          id: input.requestId,
          conversationId: c.id,
          scope,
          owner,
          finished,
          writes: Promise.resolve(false),
        };
        runs.current.set(c.id, run);
        onBound?.(c.id);
        setError("");
        let next: Conversation;
        try {
          next = await invoke("assistant_ask", withOwner({
            ...input,
            conversationId: c.id,
            expectedRevision: c.revision,
            parentTurnId:
              input.parentTurnId === undefined
                ? c.activeLeafId
                : input.parentTurnId,
            regenerateTurnId: input.regenerateTurnId ?? null,
          }));
        } catch (e) {
          // A transport/finish failure may follow durable begin. Reconcile the
          // accepted revision before a queued draft retries; never invent one.
          if (epoch === generation.current) {
            try {
              const latest = await request<Conversation>("assistant_get", {
                conversationId: c.id,
              });
              if (epoch === generation.current && current.current?.id === c.id && latest?.id === c.id)
                install(latest);
            } catch {
              /* Keep the input/pending draft and the original error. */
            }
          }
          throw e;
        } finally {
          runs.current.delete(c.id);
          finish();
        }
        if (rootRef.current === owner) {
          if (current.current?.id === c.id) install(next);
          await list().catch((e) => setError(String(e)));
        }
        return next;
      }
    },
    [create, install, list, flushDraft, request, withOwner],
  );
  const select = useCallback(
    (turnId: string, candidateId: string) =>
      serial(async () => {
        const c = current.current;
        if (!c) throw Error("会话已关闭");
        const epoch = generation.current;
        const next = await request<Conversation>("assistant_select_candidate", {
          conversationId: c.id,
          turnId,
          candidateId,
          expectedRevision: c.revision,
        });
        if (epoch === generation.current) install(next);
      }),
    [serial, install, request],
  );
  const isRunning = useCallback((id: string) => runs.current.has(id), []);
  const checkTarget = useCallback((target: ConversationTarget) => {
    const active = current.current;
    if (target.workspaceKey !== rootRef.current ||
        (target.id === active?.id) !== target.active ||
        (target.active && active?.title !== target.title))
      throw Error(t("会话已切换，请重新核对。", "Conversation changed. Review again."));
    if (isRunning(target.id))
      throw Error(t("此会话正在生成，请等待结束后再操作。", "Wait for this conversation to finish generating."));
  }, [isRunning]);
  // List refresh is ancillary. Never repeat a committed rename or deletion if
  // the read fails, and never reinstall a row from an earlier list request.
  const refreshRows = useCallback(async (epoch: number) => {
    if (epoch !== generation.current) return;
    await list().catch((e) => {
      if (epoch === generation.current) setError(String(e));
    });
  }, [list]);
  const rename = useCallback(
    (target: ConversationTarget, title: string) =>
      serial(async () => {
        checkTarget(target);
        const epoch = generation.current;
        const next = await request<Conversation>("assistant_update", {
          conversationId: target.id,
          // Own draft saves may have completed while the rename field was open.
          expectedRevision: target.active ? current.current!.revision : target.revision,
          title: title.trim(),
        });
        if (epoch !== generation.current) return;
        if (target.active && current.current?.id === target.id) install(next);
        setSummaries(rows => rows.map(row => row.id === target.id
          ? {...row, title: next.title, revision: next.revision} : row));
        await refreshRows(epoch);
      }),
    [checkTarget, install, refreshRows, request, serial],
  );

  const reviewRemoval = useCallback(async (target: ConversationTarget) => {
    checkTarget(target);
    if (target.active) {
      // Freeze the revision *after* any pending local draft, not at confirmation.
      // The review must never create a different chat for a changed scope.
      await flushDraft(() => {
        checkTarget(target);
        const c = current.current!;
        if (pendingDraft.current && (c.archived || pendingDraft.current.scope !== c.scope))
          throw Error(t("请先保存当前会话草稿", "Save the current chat draft first."));
      });
      checkTarget(target);
    }
    const reviewed = target.active ? {...target, revision: current.current!.revision} : target;
    const counts = await invoke("assistant_delete_impact", withOwner({
      conversationId: reviewed.id,
      expectedRevision: reviewed.revision,
    }));
    checkTarget(reviewed);
    if (!Array.isArray(counts) || counts.length !== 3 ||
        counts.some(count => !Number.isSafeInteger(count) || count < 0))
      throw Error(t("无法核对删除范围，请重试。", "Could not verify what will be deleted. Try again."));
    return { target: reviewed, counts };
  }, [checkTarget, flushDraft, withOwner]);

  const remove = useCallback(
    (keepMemories: boolean, impact: [number, number, number], target: ConversationTarget) =>
      serial(async () => {
        checkTarget(target);
        if (target.active && (current.current?.revision !== target.revision || pendingDraft.current))
          throw Error(t("会话已变化，请重新预览。", "The conversation changed. Open the preview again."));
        const epoch = generation.current;
        await invoke("assistant_delete", withOwner({
          keepMemories, impact,
          conversationId: target.id,
          expectedRevision: target.revision,
        }));
        detachTaskLinks(target.id);
        if (epoch !== generation.current) return false;
        setSummaries(rows => rows.filter(row => row.id !== target.id));
        const removedActive = target.active && current.current?.id === target.id;
        if (removedActive) {
          if (general) lastGeneralConversation.current = null;
          install(null);
          setDraftError("");
        }
        await refreshRows(epoch);
        return removedActive && epoch === generation.current && !current.current && !pendingDraft.current;
      }),
    [checkTarget, general, install, refreshRows, withOwner, serial],
  );
  const clear = useCallback(() => {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    pendingDraft.current = null;
    if (general) lastGeneralConversation.current = null;
    install(null);
    setError("");
    setDraftError("");
  }, [general, install]);
  return {
    workspaceKey: root,
    general,
    conversation: loadedRoot === root ? conversation : null,
    summaries: loadedRoot === root ? summaries : [],
    error: loadedRoot === root ? draftError || error : "",
    draftFailed: loadedRoot === root && !!draftError,
    loading: loadedRoot !== root || loading,
    list,
    search,
    create,
    ensureGeneral,
    openBlankGeneral: () => { lastGeneralConversation.current = null; },
    load,
    update,
    start,
    select,
    remove,
    rename,
    reviewRemoval,
    isRunning,
    clear,
    saveDraft,
    flushDraft,
    flushForNavigation,
  };
}
export type AssistantController = ReturnType<typeof useAssistant>;
