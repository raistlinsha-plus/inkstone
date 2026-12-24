import { PondJourney, PondSettings } from "./PondView";
import { pondChange, type PondAction } from "./pond";
import { isChinese, msg, useLocale, type Message } from "../i18n";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  BookOpen,
  Leaf,
  Settings2,
  ChevronDown,
  X,
  Heart,
  Image as ImageIcon,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { isImeEvent } from "../platform/ime";
import type { LibraryView } from "../library";
import type { Workspace } from "../types";
import { seasonEpisodes } from "./localizedStories";
import { cgArt } from "./art";
import {
  characterProfiles,
  contextOf,
  roleLevel,
  stageNames,
  type CharacterId,
  type Snapshot,
  chapterLabel,
  type Pending,
  type CompanionRecall,
} from "./types";
import "./companion.css";

import ExperienceJournal from "./ExperienceJournal";
import MotuanStudy, { closeStudy } from "./MotuanStudy";
import { DeliveryPreference } from "./StudyGifts";
import CompanionPet from "./CompanionPet";
import CharacterSprite from "./CharacterSprite";
import { loadCompanionState } from "./state";
import { captureEditorReturn } from "./editorReturn";
import {
  confirmReceipt,
  useWorkReceipt,
  WorkReceipt,
  type ReceiptResult,
} from "./WorkReceipt";
import StoryReader, { storyBookmark } from "./StoryReader";
import {
  CharacterPicker,
  GrowthOverview,
  AlbumCards,
  MotuanBonusScene,
  motuanBonusTitle,
  StoryContent,
} from "./CompanionViews";

type View =
  | "pet"
  | "study"
  | "choose"
  | "growth"
  | "journal"
  | "stories"
  | "album"
  | "settings"
  | "preview"
  | "story"
  | "cg"
  | "motuan-bonus"
  | "reset";

const petStorageKey = "inkstone:companion:pet-generation";
const viewTitles: Partial<Record<View, Message>> = {
  pet: "桌宠",
  choose: "选择书房同伴",
  growth: "成长",
  journal: "经历",
  stories: "故事",
  album: "相册",
  settings: "偏好与数据",
  preview: "记录本次完成",
  reset: "清空同伴数据？",
  "motuan-bonus": motuanBonusTitle,
};

function CompanionPage({
  label,
  onClose,
  busy,
  className,
  children,
}: {
  label: string;
  onClose: () => void;
  busy: boolean;
  className: string;
  children: ReactNode;
}) {
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const container = page.current;
    container?.focus();
    const content = container?.querySelector(".companion-dialog-content");
    if (content) content.scrollTop = 0;
  }, [label]);
  return (
    <section
      ref={page}
      className={`companion-workspace-page ${className}`}
      aria-label={label}
      aria-busy={busy || undefined}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy || isImeEvent(event.nativeEvent))
          return;
        event.stopPropagation();
        onClose();
      }}
    >
      {children}
    </section>
  );
}

export default function CompanionDock({
  workspace,
  documentPath,
  documentHash,
  saved = true,
  saving = false,
  saveSerial,
  activity = "idle",
  activityText,
  libraryRevision,
  onOpenSource,
  surface,
}: {
  workspace: Workspace | null;
  documentPath: string | null;
  documentHash: string | null;
  saved?: boolean;
  saving?: boolean;
  saveSerial?: number;
  activity?: "working" | "needs_input" | "ready" | "blocked" | "idle";
  activityText?: string;
  libraryRevision?: LibraryView;
  onOpenSource?: (path: string) => Promise<boolean>;
  surface?: {
    open: boolean;
    showPet: boolean;
    returnLabel?: string;
    navigationHost?: HTMLElement | null;
    onOpen: () => void;
    onClose: () => void;
    onResumeWriting?: () => void;
  };
}) {
  const { language, t } = useLocale();
  const [snapshot, updateSnapshot] = useState<Snapshot | null>(null),
    [view, setView] = useState<View | null>(null),
    [error, setError] = useState(""),
    [updating, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const [milestone, setMilestone] = useState(false);
  const [petGeneration, setPetGeneration] = useState(() => {
    try {
      return localStorage.getItem(petStorageKey);
    } catch {
      return null;
    }
  });
  const inWorkspace = surface?.open === true;
  const managed = surface !== undefined;
  const requestedPage = useRef<View>("pet");
  const [quietNotice, setQuietNotice] = useState("");
  const setPet = (visible: boolean) => {
    setQuietNotice("");
    const generation = visible ? (snapshot?.generation ?? null) : null;
    setPetGeneration(generation);
    try {
      if (generation) localStorage.setItem(petStorageKey, generation);
      else localStorage.removeItem(petStorageKey);
    } catch {
      /* Visibility can still change for this session. */
    }
  };
  const [selected, setSelected] = useState<CharacterId>("motuan"),
    [stage, setStage] = useState(0),
    [choice, setChoice] = useState<string | null>(null);
  const [receiptMessage, setReceiptMessage] = useState("");
  const restoreWriting = useRef<ReturnType<typeof captureEditorReturn>>(null);
  const epoch = useRef(0),
    live = useRef(true);
  const root = workspace?.root ?? "";
  const stateRead = useRef(0);
  const setSnapshot = useCallback((next: Snapshot) => {
    // A state read started before this write may still return its older snapshot.
    stateRead.current++;
    updateSnapshot(next);
  }, []);
  const refresh = useCallback(async (clearError = true) => {
    const request = ++stateRead.current;
    try {
      const s = await loadCompanionState();
      if (live.current && request === stateRead.current && s?.settings) {
        updateSnapshot(s);
        if (clearError) setError("");
      }
    } catch (e) {
      if (live.current && request === stateRead.current) setError(String(e));
    }
  }, []);
  useEffect(() => {
    live.current = true;
    void refresh();
    return () => {
      live.current = false;
    };
  }, [refresh]);
  useEffect(() => {
    epoch.current++;
    setView(null);
    setBusy(false);
    setMilestone(false);
    void refresh();
  }, [root, refresh]);
  useEffect(() => {
    if (!managed) return;
    setView(inWorkspace ? requestedPage.current : null);
    requestedPage.current = "pet";
  }, [inWorkspace, managed, root]);
  useEffect(() => {
    void refresh();
  }, [documentHash, saveSerial, refresh]);
  const run = async <T,>(
    task: () => Promise<T>,
    after?: (value: T) => void,
  ) => {
    if (busy) return;
    const requestEpoch = epoch.current;
    setBusy(true);
    setError("");
    try {
      const r = await task();
      if (live.current && requestEpoch === epoch.current) after?.(r);
    } catch (e) {
      if (live.current && requestEpoch === epoch.current) {
        setError(String(e));
        void refresh(false);
      }
    } finally {
      if (live.current && requestEpoch === epoch.current) setBusy(false);
    }
  };
  useEffect(() => {
    const updated = () => void refresh(false);
    window.addEventListener("inkstone:pond-updated", updated);
    return () => window.removeEventListener("inkstone:pond-updated", updated);
  }, [refresh]);
  const settings = snapshot?.settings;
  const changePond = (action: PondAction) => {
    if (!snapshot) return;
    void run(
      () => pondChange(action, contextOf(snapshot)),
      () => {
        if (action === "clear" && snapshot.settings.characterId === "aji")
          closeStudy();
        void refresh(false);
      },
    );
  };
  const [recallResult, setRecallResult] = useState<{
    key: string;
    data: CompanionRecall;
    library?: LibraryView;
  }>();
  const recallKey = JSON.stringify([
    root,
    snapshot?.generation,
    snapshot?.revision,
    documentHash,
    saveSerial,
    view === "journal",
  ]);
  const readRecall =
    !!workspace?.managedProjectId &&
    ((view === "journal" && (!managed || inWorkspace)) ||
      ((!managed || (inWorkspace && view === "pet")) &&
        settings?.enabled &&
        snapshot?.recallEnabled));
  const recall =
    readRecall &&
    recallResult?.key === recallKey &&
    recallResult.library === libraryRevision
      ? recallResult.data
      : undefined;
  useEffect(() => {
    if (!readRecall) return;
    let alive = true;
    let pending = false;
    function read() {
      if (pending || document.hidden) return;
      pending = true;
      void invoke<CompanionRecall>("companion_recall", {
        workspaceRoot: root,
        journal: view === "journal",
      })
        .then(
          (data) => {
            if (alive)
              setRecallResult({
                key: recallKey,
                data,
                library: libraryRevision,
              });
          },
          () => {
            if (alive) setRecallResult(undefined);
          },
        )
        .finally(() => {
          pending = false;
        });
    }
    read();
    const interval = setInterval(read, 10000);
    document.addEventListener("visibilitychange", read);
    return () => {
      alive = false;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", read);
    };
  }, [readRecall, recallKey, root, view, libraryRevision]);
  const role = settings?.characterId ?? "motuan",
    r = characterProfiles()[role],
    progress = snapshot?.roles[role],
    level = roleLevel(progress),
    outfit = progress?.outfit ?? level;
  useEffect(() => {
    if (!milestone) return;
    const timeout = setTimeout(() => setMilestone(false), 2600);
    return () => clearTimeout(timeout);
  }, [milestone]);
  const updateSettings = (
    patch: Partial<NonNullable<typeof settings>> & { outfit?: number },
  ) => {
    if (!snapshot) return;
    void run(
      () =>
        invoke<Snapshot>("companion_settings", {
          input: {
            context: contextOf(snapshot),
            ...snapshot.settings,
            ...patch,
            timezone:
              snapshot.events === 0
                ? Intl.DateTimeFormat().resolvedOptions().timeZone
                : null,
          },
        }),
      (next) => {
        setSnapshot(next);
        if (
          (!next.settings.enabled && settings?.enabled) ||
          next.settings.characterId !== role
        ) {
          setMilestone(false);
          closeStudy();
        }
      },
    );
  };
  const openStory = (n: number) => {
    setStage(n);
    setChoice(n === 2 ? (progress?.choices.c1 ?? null) : null);
    setView("story");
  };
  const receiptScope = JSON.stringify([
    root,
    workspace?.managedProjectId,
    documentPath,
    documentHash,
    saveSerial,
    saved,
    saving,
    snapshot?.generation,
    role,
    settings?.enabled,
    inWorkspace,
    surface?.showPet,
  ]);
  const receipt = useWorkReceipt(receiptScope);
  const busy = updating || receipt.request?.phase === "submitting";
  const pageEdge = managed && !inWorkspace;
  const unavailable = !workspace?.managedProjectId
    ? msg("仅受管理的文档空间支持记录经历。")
    : !documentPath
      ? msg("请先打开要记录的文档。")
      : saving
        ? msg("正在保存文档，保存完成后可以记录。")
        : !saved
          ? msg("请先保存当前文档，再记录本次完成。")
          : "";
  useLayoutEffect(() => {
    restoreWriting.current = null;
    setReceiptMessage("");
    setMilestone(false);
    setView((current) =>
      current === "preview" ? (inWorkspace ? "pet" : null) : current,
    );
  }, [receiptScope, inWorkspace]);
  useEffect(() => {
    if (!receiptMessage) return;
    const timeout = setTimeout(() => setReceiptMessage(""), 3600);
    return () => clearTimeout(timeout);
  }, [receiptMessage]);

  function returnToWriting() {
    const restore = restoreWriting.current;
    restoreWriting.current = null;
    if (!restore?.()) {
      if (surface?.onResumeWriting) {
        surface.onResumeWriting();
        return;
      }
      document
        .querySelector<HTMLButtonElement>(".companion-pet-avatar")
        ?.focus({ preventScroll: true });
    }
  }
  function closeReceipt(restore: boolean) {
    receipt.dismiss();
    if (pageEdge && restore) returnToWriting();
    else restoreWriting.current = null;
    if (!pageEdge) setView(inWorkspace ? "pet" : null);
  }
  const startPreview = () => {
    setReceiptMessage("");
    if (!pageEdge) setView("preview");
    void receipt.open(root, documentPath, unavailable);
  };
  function recorded(result: ReceiptResult, cardKind: string, edge: boolean) {
    setSnapshot(result.snapshot);
    if ((edge || cardKind === "milestone") && result.status === "counted")
      setMilestone(true);
    const message =
      result.status === "counted"
        ? edge
          ? characterProfiles()[role].name +
            {
              motuan: msg("把叶签推到页边。"),
              aji: t("留下了一朵小云。", " left a tiny cloud."),
              yanzhou: msg("放下一枚铜书签。"),
              zhiwei: msg("夹好了一枚叶形纸签。"),
            }[role] +
            msg("经历已记录。")
          : msg("经历已记录。新章节会安静留在同伴入口。")
        : result.status === "daily_limit"
          ? msg("今天的有效经历已达上限，工作仍可继续。")
          : msg("该经历已经记录，没有重复计入。");
    if (edge) {
      setReceiptMessage(message);
      if (
        document.activeElement === document.body ||
        document.activeElement?.closest(".companion-pet-anchor")
      )
        returnToWriting();
    } else {
      setView(inWorkspace ? "pet" : null);
      setNotice(message);
    }
  }
  const retry = (p: Pending) => {
    if (!snapshot || !workspace) return;
    void run(
      () =>
        confirmReceipt(root, contextOf(snapshot), {
          token: p.token,
          eventId: p.eventId,
          text: p.text,
          kind: p.kind,
        }),
      (result) => recorded(result, p.kind, false),
    );
  };
  const workReceipt = receipt.request && (
    <WorkReceipt
      key={
        "preview" in receipt.request
          ? receipt.request.preview.token
          : receipt.request.phase
      }
      request={receipt.request}
      edge={pageEdge}
      onCancel={() => closeReceipt(true)}
      onSubmit={(p, text, kind) => {
        if (unavailable) return;
        void receipt.submit(
          root,
          p,
          text,
          kind,
          (result) => recorded(result, kind, pageEdge),
          () => void refresh(false),
        );
      }}
    />
  );
  const finishStory = (skipped: boolean) => {
    if (!snapshot) return;
    void run(
      () =>
        invoke<Snapshot>("companion_story", {
          input: {
            context: contextOf(snapshot),
            characterId: role,
            stage,
            skipped,
            choiceId: choice,
          },
        }),
      (s) => {
        setSnapshot(s);
        setView("stories");
        setNotice(
          skipped
            ? msg("已跳过本章，可以随时重看。")
            : msg("已读完本章，可以随时重看。"),
        );
        if (
          stage > 0 &&
          !progress?.read.includes(stage) &&
          s.roles[role]?.read.includes(stage)
        ) {
          setMilestone(true);
        }
      },
    );
  };
  const cardMutation = async (id: string, value: string | null) => {
    if (!snapshot) return false;
    let ok = false;
    await run(
      () =>
        invoke<Snapshot>("companion_card", {
          input: { context: contextOf(snapshot), id, text: value },
        }),
      (s) => {
        setSnapshot(s);
        ok = true;
      },
    );
    return ok;
  };
  const exportData = () =>
    void run(
      () => invoke<string>("companion_export"),
      (raw) => {
        const a = document.createElement("a"),
          url = URL.createObjectURL(
            new Blob([raw], { type: "application/json" }),
          );
        a.href = url;
        a.download = "Inkstone-同伴数据.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice(msg("同伴数据已导出；不包含API密钥或工作正文。"));
      },
    );
  const episodes = seasonEpisodes(role, language);
  const episode = episodes[stage];
  const reviewingReadChapter =
    progress?.read.includes(stage) === true &&
    (!settings?.enabled || progress.outcomes?.[stage] === "read");
  const canRead = (stageNumber: number) =>
    progress?.read.includes(stageNumber) === true ||
    (!!settings?.enabled && snapshot?.eligible === stageNumber);
  const petEnabled =
    !!snapshot && !!settings?.enabled && petGeneration === snapshot.generation;
  const closeView = () => {
    setNotice("");
    receipt.dismiss();
    setView(null);
    surface?.onClose();
  };
  const ViewContainer = inWorkspace ? CompanionPage : ModalDialog;
  const title =
    view === "study"
      ? role === "aji"
        ? t("阿霁的小书房", "Aji’s study")
        : t("墨团的小书房", "Motuan’s study")
      : view === "story" || view === "cg"
        ? (episode?.title ?? msg("角色故事"))
        : msg((view && viewTitles[view]) || "书房手札");
  const pending = snapshot?.pending ?? [];
  const activityLabel = pending.length
    ? msg("工作已保存，经历待保存")
    : activity === "blocked"
      ? activityText || msg("本次问答未完成，请查看错误与重试")
      : activity === "working"
        ? activityText || msg("正在处理本次问答…")
        : activity === "needs_input"
          ? activityText || msg("等待你的确认")
          : activity === "ready"
            ? activityText || msg("回答已完成，可核对依据")
            : "";
  const navigation = (
    <nav aria-label={inWorkspace ? msg("同伴功能") : msg("同伴手札")}>
      {inWorkspace && surface?.navigationHost && <h2>{msg("书房同伴")}</h2>}
      {inWorkspace && (
        <button
          type="button"
          disabled={busy}
          aria-current={view === "pet" ? "page" : undefined}
          onClick={() => setView("pet")}
        >
          {msg("桌宠")}
        </button>
      )}
      {inWorkspace && (
        <button
          type="button"
          disabled={busy}
          aria-current={view === "study" ? "page" : undefined}
          onClick={() => setView("study")}
        >
          {t("小书房", "Study")}
        </button>
      )}
      <button
        disabled={busy}
        aria-current={view === "growth" ? "page" : undefined}
        onClick={() => setView("growth")}
      >
        {msg("成长")}
      </button>
      <button
        disabled={busy}
        aria-current={view === "journal" ? "page" : undefined}
        onClick={() => setView("journal")}
      >
        {msg("经历")}
      </button>
      <button
        disabled={busy}
        aria-current={
          view === "stories" || (inWorkspace && view === "story")
            ? "page"
            : undefined
        }
        onClick={() => setView("stories")}
      >
        {msg("故事")}
      </button>
      <button
        disabled={busy}
        aria-current={
          view === "album" ||
          (inWorkspace && (view === "cg" || view === "motuan-bonus"))
            ? "page"
            : undefined
        }
        onClick={() => setView("album")}
      >
        {msg("相册")}
      </button>
      <button
        disabled={busy}
        aria-current={view === "settings" ? "page" : undefined}
        onClick={() => setView("settings")}
      >
        {msg("偏好与数据")}
      </button>
      {inWorkspace &&
        surface?.navigationHost &&
        (view === "stories" || view === "story") && (
          <section className="companion-season-nav" aria-label={msg("第一季")}>
            <p>
              {r.name} {msg("· 第一季")}
            </p>
            {episodes.map((ep) => (
              <button
                key={ep.id}
                type="button"
                disabled={busy || !canRead(ep.stage)}
                aria-current={
                  view === "story" && stage === ep.stage ? "page" : undefined
                }
                onClick={() => openStory(ep.stage)}
              >
                {ep.stage + 1}. {ep.title}
              </button>
            ))}
          </section>
        )}
    </nav>
  );
  if (surface && !inWorkspace) {
    if (!surface.showPet || !petEnabled || !settings) return null;
    return (
      <CompanionPet
        role={role}
        outfit={outfit}
        moving={settings.mode === "gentle" && !settings.reducedMotion}
        quiet={settings.mode === "focus"}
        milestone={milestone}
        activity={activity}
        activityText={activityText}
        receiptMessage={receiptMessage}
        recordPanel={workReceipt}
        onBeforeInteract={(origin = document.activeElement) => {
          if (!origin?.closest(".companion-pet-anchor"))
            restoreWriting.current = captureEditorReturn(origin);
        }}
        onRecord={startPreview}
        onDismissRecord={closeReceipt}
        busy={busy}
        onQuiet={() =>
          updateSettings({
            mode: settings.mode === "focus" ? "gentle" : "focus",
          })
        }
        onHide={() => setPet(false)}
        onStories={() => {
          requestedPage.current = "stories";
          surface.onOpen();
        }}
      />
    );
  }
  return (
    <section
      className={inWorkspace ? "companion-workspace" : "companion-dock"}
      aria-label={inWorkspace ? msg("书房同伴工作区") : msg("书房同伴")}
      data-activity={pending.length ? "needs_input" : activity}
    >
      {!inWorkspace &&
        (!settings?.enabled ? (
          <div className="companion-invitation">
            <Leaf size={16} />
            <span>{msg("书房同伴")}</span>
            <button
              type="button"
              onClick={() => {
                setSelected(role);
                setView("choose");
              }}
            >
              {msg("认识同伴")}
            </button>
            {snapshot && (
              <button
                type="button"
                aria-label={msg("同伴数据设置")}
                onClick={() => setView("settings")}
              >
                <Settings2 size={15} />
              </button>
            )}
          </div>
        ) : (
          <>
            <div
              className={
                settings.compact ? "companion-mini" : "companion-summary"
              }
            >
              <CharacterSprite
                role={role}
                mood={
                  milestone
                    ? "milestone"
                    : activity === "working"
                      ? "reading"
                      : "idle"
                }
                outfit={outfit}
                animate={settings.mode === "gentle" && !settings.reducedMotion}
              />
              <div>
                <strong>
                  {r.name}
                  <span className="companion-stage">{stageNames()[level]}</span>
                </strong>
                <p>
                  {activityLabel ||
                    (settings.mode === "gentle"
                      ? r.quote
                      : msg("专注陪读 · 固定故事离线可用"))}
                </p>
              </div>
              <button
                type="button"
                aria-label={
                  settings.compact ? msg("展开同伴") : msg("收起同伴")
                }
                title={settings.compact ? msg("展开同伴") : msg("收起同伴")}
                onClick={() => updateSettings({ compact: !settings.compact })}
              >
                <ChevronDown size={16} />
              </button>
              <button
                type="button"
                aria-label={msg("同伴设置")}
                onClick={() => setView("settings")}
              >
                <Settings2 size={16} />
              </button>
            </div>
            {recall?.recent && settings.enabled && snapshot?.recallEnabled && (
              <button
                type="button"
                className="companion-recent"
                title={msg("在手札中查看")}
                onClick={() => setView("journal")}
              >
                <BookOpen size={14} />
                <span>
                  <small>
                    {msg("最近一起完成 ·")} {recall.recent.day}
                  </small>
                  <strong>{recall.recent.text}</strong>
                  <small>{msg("来自本空间已确认的手札 · 查看来源")}</small>
                </span>
              </button>
            )}
            {settings.compact && (
              <div className="companion-compact-actions">
                <button type="button" onClick={() => setView("journal")}>
                  <BookOpen size={13} />
                  {msg("手札")}
                </button>
                <button
                  type="button"
                  disabled={
                    busy ||
                    !saved ||
                    !documentPath ||
                    !workspace?.managedProjectId
                  }
                  onClick={startPreview}
                >
                  {t("记录文档完成", "Record document completion")}
                </button>
              </div>
            )}
            {!settings.compact && (
              <div className="companion-links">
                <button type="button" onClick={() => setView("growth")}>
                  <BookOpen size={13} />
                  {msg("手札")}
                </button>
                <button type="button" onClick={() => setView("stories")}>
                  {msg("故事")}
                </button>
                <button type="button" onClick={() => setView("album")}>
                  <ImageIcon size={13} />
                  {msg("相册")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setNotice(
                      settings.mode === "gentle"
                        ? r.quote
                        : msg("同伴安静陪读。轻互动不会计入成长。"),
                    )
                  }
                >
                  <Heart size={13} />
                  {msg("纸签")}
                </button>
                <button
                  type="button"
                  disabled={
                    busy ||
                    !saved ||
                    !documentPath ||
                    !workspace?.managedProjectId
                  }
                  onClick={startPreview}
                >
                  {t("记录文档完成", "Record document completion")}
                </button>
              </div>
            )}
            {snapshot?.eligible != null && (
              <div className="companion-ready">
                <span>
                  {stageNames()[snapshot.eligible]} · {msg("章节可阅读")}
                </span>
                <button
                  type="button"
                  onClick={() => openStory(snapshot.eligible!)}
                >
                  {msg("打开新章")}
                </button>
              </div>
            )}
            {pending.length > 0 && (
              <div className="companion-pending">
                {pending.length} {msg("条经历待保存")}
                <button type="button" onClick={() => setView("journal")}>
                  {msg("查看与重试")}
                </button>
              </div>
            )}
          </>
        ))}
      {!inWorkspace && notice && (
        <div className="companion-notice" role="status">
          {notice}
          <button
            type="button"
            aria-label={msg("关闭同伴提示")}
            onClick={() => setNotice("")}
          >
            <X size={12} />
          </button>
        </div>
      )}
      {!inWorkspace && error && !view && (
        <p className="companion-error" role="status">
          {error}
          <button type="button" onClick={() => void refresh()}>
            {msg("重试")}
          </button>
        </p>
      )}
      {view && (
        <ViewContainer
          label={title}
          onClose={closeView}
          busy={busy}
          className="companion-dialog"
        >
          <header>
            <div>
              <h2>{title}</h2>
              <p>
                {view === "choose"
                  ? t(
                      "同伴共享书房，分别保留故事与装扮。",
                      "Companions share the study but keep their own stories and outfits.",
                    )
                  : inWorkspace
                    ? msg("书房同伴 · 本机进度")
                    : msg("经历、剧情和偏好保存在本机，不作为文档问答证据。")}
              </p>
            </div>
            <button
              type="button"
              aria-label={
                inWorkspace
                  ? surface?.returnLabel || msg("返回工作区")
                  : msg("关闭同伴面板")
              }
              disabled={busy}
              onClick={closeView}
            >
              {inWorkspace ? (
                <>
                  <ArrowLeft size={15} />
                  {surface?.returnLabel || msg("返回工作区")}
                </>
              ) : (
                <X size={18} />
              )}
            </button>
          </header>
          {(inWorkspace ||
            ![
              "choose",
              "preview",
              "story",
              "cg",
              "motuan-bonus",
              "reset",
            ].includes(view)) &&
            (inWorkspace && surface?.navigationHost
              ? createPortal(navigation, surface.navigationHost)
              : navigation)}
          <div className="companion-dialog-content">
            {inWorkspace && notice && (
              <div className="companion-notice" role="status">
                {notice}
                <button
                  type="button"
                  aria-label={msg("关闭同伴提示")}
                  onClick={() => setNotice("")}
                >
                  <X size={12} />
                </button>
              </div>
            )}
            {error && (
              <p role="alert" className="companion-error">
                {error}
              </p>
            )}
            {!snapshot && (
              <p>
                {msg("正在读取同伴资料…")}
                <button onClick={() => void refresh()}>{msg("重试")}</button>
              </p>
            )}
            {view === "choose" && snapshot && (
              <CharacterPicker
                pond={snapshot.pond}
                selected={selected}
                onSelect={setSelected}
              />
            )}
            {view === "study" && snapshot && (
              <MotuanStudy
                key={role}
                role={role}
                pond={snapshot.pond}
                onCloud={() => changePond("cloud")}
                onChoose={() => {
                  setSelected("aji");
                  setView("choose");
                }}
                animate={settings?.mode === "gentle" && !settings.reducedMotion}
              />
            )}
            {view === "pet" && snapshot && (
              <div className="companion-pet-overview">
                <div className="companion-profile">
                  <CharacterSprite
                    role={role}
                    outfit={outfit}
                    mood={milestone ? "milestone" : "idle"}
                    animate={
                      settings?.mode === "gentle" && !settings.reducedMotion
                    }
                  />
                  <div>
                    <h3>
                      {r.name} · {stageNames()[level]}
                    </h3>
                    <p>{r.description}</p>
                    {settings?.enabled && (
                      <p>
                        {petEnabled
                          ? msg("桌宠在文档工作区可见")
                          : msg("桌宠已收起")}
                      </p>
                    )}
                  </div>
                </div>
                <div className="companion-workspace-actions">
                  {!settings?.enabled ? (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => {
                        setSelected(role);
                        setView("choose");
                      }}
                    >
                      {msg("认识同伴")}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => setPet(!petEnabled)}
                      >
                        {petEnabled ? msg("收起桌宠") : msg("显示桌宠")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(role);
                          setView("choose");
                        }}
                      >
                        {msg("更换角色")}
                      </button>
                      <button type="button" onClick={() => setView("stories")}>
                        {msg("阅读故事")}
                      </button>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !saved ||
                          !documentPath ||
                          !workspace?.managedProjectId
                        }
                        onClick={startPreview}
                      >
                        {t("记录文档完成", "Record document completion")}
                      </button>
                    </>
                  )}
                  {inWorkspace && (
                    <button type="button" onClick={() => setView("study")}>
                      {role === "aji"
                        ? t("和阿霁接雨珠", "Catch rain with Aji")
                        : t("和墨团玩纸团", "Play with Motuan")}
                    </button>
                  )}
                </div>
                {recall?.recent && (
                  <button
                    className="companion-recent"
                    type="button"
                    onClick={() => setView("journal")}
                  >
                    <BookOpen size={15} />
                    <span>
                      <small>
                        {msg("最近一起完成 ·")} {recall.recent.day}
                      </small>
                      <strong>{recall.recent.text}</strong>
                      <small>{msg("来自本空间已确认的手札 · 查看来源")}</small>
                    </span>
                  </button>
                )}
                {pending.length > 0 && (
                  <button
                    className="companion-pending"
                    type="button"
                    onClick={() => setView("journal")}
                  >
                    {pending.length} {msg("条经历待保存 · 查看与重试")}
                  </button>
                )}
              </div>
            )}
            {view === "pet" && snapshot?.pond && role !== "aji" && (
              <PondJourney
                pond={snapshot.pond}
                onChoose={() => {
                  setSelected("aji");
                  setView("choose");
                }}
              />
            )}
            {view === "growth" && snapshot && (
              <GrowthOverview
                snapshot={snapshot}
                busy={busy}
                onStory={openStory}
                onPlay={() => setView("study")}
              />
            )}
            {view === "journal" && snapshot && (
              <ExperienceJournal
                snapshot={snapshot}
                spaceId={workspace?.managedProjectId}
                busy={busy}
                onRetry={retry}
                onCard={cardMutation}
                sourceStatuses={recall?.statuses}
                onOpenSource={
                  onOpenSource &&
                  ((cardId) =>
                    void run(
                      () =>
                        invoke<string>("companion_recall_source", {
                          workspaceRoot: root,
                          cardId,
                        }),
                      (path) => {
                        void onOpenSource(path)
                          .then((opened) => {
                            if (opened) setView(null);
                          })
                          .catch((error) => setError(String(error)));
                      },
                    ))
                }
              />
            )}
            {view === "stories" && (
              <div className="companion-story-list">
                {inWorkspace && (
                  <p className="companion-season">
                    {r.name} {msg("· 第一季 · 书房来客")}
                  </p>
                )}
                {episodes.map((ep) => (
                  <article key={ep.id}>
                    <span>
                      {stageNames()[ep.stage]}
                      {progress?.read.includes(ep.stage) &&
                        " · " + chapterLabel(progress, ep.stage)}
                    </span>
                    <h3>{ep.title}</h3>
                    <p>{ep.paragraphs[0].slice(0, 54)}…</p>
                    <button
                      disabled={
                        busy ||
                        (!progress?.read.includes(ep.stage) &&
                          (!settings?.enabled ||
                            snapshot?.eligible !== ep.stage))
                      }
                      onClick={() => openStory(ep.stage)}
                    >
                      {progress?.read.includes(ep.stage)
                        ? msg("重看故事")
                        : !settings?.enabled || snapshot?.eligible !== ep.stage
                          ? msg("尚未解锁")
                          : inWorkspace &&
                              snapshot &&
                              (storyBookmark(
                                snapshot.generation,
                                ep.id,
                              ).read() ?? 0) > 0
                            ? msg("继续阅读")
                            : msg("阅读章节")}
                    </button>
                  </article>
                ))}
              </div>
            )}
            {view === "album" && (
              <AlbumCards
                role={role}
                read={progress?.read ?? []}
                episodes={episodes}
                onOpen={(n) => {
                  setStage(n);
                  setView("cg");
                }}
                onOpenMotuanBonus={() => setView("motuan-bonus")}
              />
            )}
            {view === "story" &&
              episode &&
              snapshot &&
              (inWorkspace ? (
                <StoryReader
                  key={episode.id}
                  generation={snapshot.generation}
                  role={role}
                  episode={episode}
                  read={reviewingReadChapter}
                  choice={choice}
                  lockedChoice={!!progress?.choices.c1}
                  busy={busy}
                  canFinish={!!settings?.enabled}
                  onChoice={setChoice}
                  onFinish={() =>
                    reviewingReadChapter && (!choice || !!progress?.choices.c1)
                      ? setView("stories")
                      : finishStory(false)
                  }
                  onSkip={() => finishStory(true)}
                />
              ) : (
                <StoryContent
                  role={role}
                  episode={episode}
                  stage={stage}
                  busy={busy}
                  choice={choice}
                  lockedChoice={!!progress?.choices.c1}
                  onChoice={setChoice}
                />
              ))}
            {view === "cg" && (
              <figure className="companion-full-cg">
                <img
                  src={cgArt(role, stage)}
                  alt={`${r.name} ${episode?.title}CG预览`}
                />
                <figcaption>
                  {msg("书房故事预览插画 · 虚构文字与场景")}
                </figcaption>
              </figure>
            )}
            {view === "motuan-bonus" && <MotuanBonusScene />}
            {view === "preview" && workReceipt}
            {view === "settings" && snapshot && (
              <>
                <div className="companion-settings-grid">
                  <label>
                    {msg("陪伴模式")}
                    <select
                      value={settings?.mode}
                      disabled={busy}
                      onChange={(e) =>
                        updateSettings({
                          mode: e.target.value as "focus" | "gentle",
                        })
                      }
                    >
                      <option value="focus">{msg("专注")}</option>
                      <option value="gentle">{msg("温和陪伴")}</option>
                    </select>
                  </label>
                  <label>
                    {msg("当前形象")}
                    <select
                      value={outfit}
                      disabled={busy}
                      onChange={(e) =>
                        updateSettings({ outfit: Number(e.target.value) })
                      }
                    >
                      {stageNames()
                        .slice(0, level + 1)
                        .map((n, i) => (
                          <option key={n} value={i}>
                            {n} {msg("· 已解锁")}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                <label className="companion-check">
                  <input
                    type="checkbox"
                    checked={settings?.enabled ?? false}
                    disabled={busy}
                    onChange={(e) =>
                      updateSettings({ enabled: e.target.checked })
                    }
                  />
                  {msg("开启角色陪伴；关闭后不新增经历、不补记历史")}
                </label>
                {snapshot?.pond && (
                  <PondSettings
                    pond={snapshot.pond}
                    busy={busy}
                    onChange={changePond}
                  />
                )}
                <div
                  className="companion-presence"
                  onChange={() => setQuietNotice("")}
                >
                  <strong>{t("显示与通知", "Visibility and notes")}</strong>
                  <label className="companion-check">
                    <input
                      type="checkbox"
                      disabled={busy || !settings?.enabled}
                      checked={petEnabled}
                      onChange={(e) => setPet(e.target.checked)}
                    />
                    {t("在文档工作区显示桌宠", "Show the pet in Documents")}
                  </label>
                  <DeliveryPreference dragon={role === "aji"} />
                  <p>
                    {t(
                      "关闭角色陪伴会同时收起小窗并关闭纸签。全部静默只收起桌宠和小窗、关闭纸签，保留成长设置。",
                      "Turning off companionship also hides the window and disables notes. Silence all hides the pet and window and turns off notes without changing growth settings.",
                    )}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPet(false);
                      setMilestone(false);
                      setQuietNotice(
                        closeStudy()
                          ? t(
                              "已静默，可分别重新开启。",
                              "Silenced. Turn each back on separately.",
                            )
                          : t(
                              "无法保存静默设置。",
                              "Could not save silence settings.",
                            ),
                      );
                    }}
                  >
                    {t("全部静默", "Silence all")}
                  </button>
                  <small role="status">{quietNotice}</small>
                </div>
                <label className="companion-check">
                  <input
                    type="checkbox"
                    checked={settings?.reducedMotion ?? true}
                    disabled={busy}
                    onChange={(e) =>
                      updateSettings({ reducedMotion: e.target.checked })
                    }
                  />
                  {msg("减少动态效果")}
                </label>
                <p className="companion-note">
                  {msg(
                    "角色动效在温和陪伴中播放。专注模式、减少动态或 macOS 的减少动态设置会让形象保持静止。",
                  )}
                </p>
                <button
                  onClick={() => {
                    setSelected(role);
                    setView("choose");
                  }}
                >
                  {msg("更换角色")}
                </button>
                <label>
                  <input
                    type="checkbox"
                    checked={!!snapshot.recallEnabled}
                    disabled={busy}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      void run(
                        () =>
                          invoke<Snapshot>("companion_recall_setting", {
                            context: contextOf(snapshot),
                            enabled,
                          }),
                        setSnapshot,
                      );
                    }}
                  />
                  {msg("回顾最近一起完成的事")}
                </label>
                <p className="companion-note">
                  {msg(
                    "开启后，在当前空间显示这个角色近 30 天的一条已确认经历。来源版本校验通过才展示，经历保存在本机。",
                  )}
                </p>
                <p className="companion-note">
                  {msg("回答偏好可在问答工具栏中管理。")}
                </p>
                {snapshot.preferences
                  .filter((preference) => preference.key === "nickname")
                  .map((preference) => (
                    <div className="companion-preference" key={preference.id}>
                      <span>
                        {msg("保留的旧称呼 ·")} {preference.value}
                      </span>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () =>
                              invoke<Snapshot>("companion_preference", {
                                input: {
                                  ...preference,
                                  context: contextOf(snapshot),
                                  delete: true,
                                },
                              }),
                            setSnapshot,
                          )
                        }
                      >
                        {msg("删除旧称呼")}
                      </button>
                    </div>
                  ))}
                <div className="companion-data-actions">
                  <button disabled={busy} onClick={exportData}>
                    {msg("导出同伴数据")}
                  </button>
                  <button disabled={busy} onClick={() => setView("reset")}>
                    {msg("清空同伴数据…")}
                  </button>
                </div>
              </>
            )}
            {view === "reset" && (
              <>
                <p>
                  {t(
                    "小书房的摆设也会一并清空。",
                    "Study decorations will also be reset.",
                  )}
                  {msg(
                    "将清除同伴设置、经历卡、去重账本、故事进度、形象/CG解锁、偏好与待存内容。",
                  )}
                </p>
                <p>
                  {msg(
                    "工作文档、知识会话、索引和API密钥保留。你已有的历史备份仍可能含删除前的数据，恢复时请核对范围。",
                  )}
                </p>
              </>
            )}
          </div>
          <footer>
            <span>
              {busy
                ? msg("正在保存…")
                : view === "story"
                  ? msg("关闭不等于读完；可以稍后重看。")
                  : msg("像素水墨预览资源 · 所有资料保存在本机")}
            </span>
            {view === "choose" ? (
              <>
                <button
                  disabled={busy}
                  onClick={() => setView(inWorkspace ? "pet" : null)}
                >
                  {msg("稍后")}
                </button>
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !snapshot ||
                    (selected === "aji" && !snapshot.pond?.unlocked)
                  }
                  onClick={() => {
                    if (!snapshot) return;
                    void run(
                      () =>
                        invoke<Snapshot>("companion_settings", {
                          input: {
                            context: contextOf(snapshot),
                            ...snapshot.settings,
                            enabled: true,
                            characterId: selected,
                            timezone:
                              snapshot.events === 0
                                ? Intl.DateTimeFormat().resolvedOptions()
                                    .timeZone
                                : null,
                          },
                        }),
                      (s) => {
                        setSnapshot(s);
                        if (selected !== role) {
                          setMilestone(false);
                          closeStudy();
                        }
                        setStage(0);
                        setChoice(null);
                        setView(
                          selected === "aji"
                            ? "study"
                            : s.roles[selected]?.read.includes(0)
                              ? "growth"
                              : "story",
                        );
                      },
                    );
                  }}
                >
                  {selected === "aji"
                    ? t("选择阿霁", "Choose Aji")
                    : !isChinese(language)
                      ? `Meet ${characterProfiles()[selected].name}`
                      : `与${characterProfiles()[selected].name}相遇`}
                </button>
              </>
            ) : view === "story" && !inWorkspace ? (
              <>
                <button disabled={busy} onClick={() => finishStory(true)}>
                  {msg("明确跳过本章")}
                </button>
                <button
                  className="primary"
                  disabled={busy || (stage === 2 && !choice)}
                  onClick={() => finishStory(false)}
                >
                  {msg("读完这一章")}
                </button>
              </>
            ) : view === "reset" ? (
              <>
                <button disabled={busy} onClick={() => setView("settings")}>
                  {msg("保留数据")}
                </button>
                <button
                  className="danger"
                  disabled={busy || !snapshot}
                  onClick={() => {
                    if (snapshot)
                      void run(
                        () =>
                          invoke<Snapshot>("companion_reset", {
                            context: contextOf(snapshot),
                          }),
                        (s) => {
                          setSnapshot(s);
                          setMilestone(false);
                          setPet(false);
                          closeStudy(true);
                          window.dispatchEvent(
                            new Event("inkstone:pond-reset"),
                          );
                          setView(inWorkspace ? "pet" : null);
                          setNotice(
                            msg("同伴资料已清空，工作文档和知识会话保留。"),
                          );
                        },
                      );
                  }}
                >
                  {msg("确认清空同伴数据")}
                </button>
              </>
            ) : view === "motuan-bonus" || (view === "cg" && inWorkspace) ? (
              <button onClick={() => setView("album")}>
                {msg("返回相册")}
              </button>
            ) : view === "story" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setView("stories")}
              >
                {msg("返回章节")}
              </button>
            ) : inWorkspace || view === "preview" ? null : (
              <button disabled={busy} onClick={() => setView(null)}>
                {msg("回到工作")}
              </button>
            )}
          </footer>
        </ViewContainer>
      )}
    </section>
  );
}
