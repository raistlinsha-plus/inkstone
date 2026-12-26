import WritingStart from "./WritingStart";
import { OfficeExcerpts } from "./ExcerptPicker";
import { lineLabel, unread } from "./briefDraft";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { BriefcaseBusiness, Check, X } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { isChinese, useLocale } from "../i18n";
import type { LibraryDocument, LibraryView } from "../library";
import { isTaskNote } from "../library/mediaTypes";
import type { AnswerSourceLink } from "../content/answerSourceLink";
import type { ChatTaskMessage } from "../tasks/ChatTaskDialog";
import ImageGeneration, { type ImageQuitGuard } from "./ImageGeneration";
import { documentCitation } from "./sourceDisplay";
import type { AssistantSourcePlan, ExternalSource } from "./types";
import {
  preparationContext,
  readPreparations,
  storePreparation,
  type Preparation,
} from "./officePreparationDraft";
import WikiDocumentPicker from "../knowledge/WikiDocumentPicker";
import "./office-workbench.css";

type Topic = { pageId: string; revision: number };
type Page = { id: string; title: string; revision: number; stale: boolean };
type Job = {
  id: string;
  projectId: string;
  brief: string;
  minutes: number;
  english: boolean;
  topic?: Topic;
  model: string;
  recipient: string;
  status: string;
  attempts: number;
  requestId?: string;
  reports: {
    id: string;
    title: string;
    text: string;
    truncated: boolean;
    startLine?: number;
    startChar?: number;
    lineCount?: number;
  }[];
  material?: {
    agenda: string;
    invitation: string;
    actions: string[];
    sources: ExternalSource[];
    answer: string;
    turnId: string;
    candidateId: string;
  };
  edited?: Partial<Record<"agenda" | "invitation", string>>;
  imageAttempts?: string[];
  agendaId?: string;
  invitationId?: string;
  links: { kind: string; id: string }[];
};
type Summary = Pick<Job, "id" | "brief" | "projectId" | "status">;
type Props = {
  library: LibraryView;
  projectId: string;
  initialBrief: string;
  onCompose?: (prompt:string)=>void;
  initialSources?: AssistantSourcePlan;
  conversationId?: string;
  disabled: boolean;
  taskOpen: boolean;
  quitGuard: RefObject<ImageQuitGuard | null>;
  onRefresh: () => Promise<unknown>;
  onOpen: (doc: LibraryDocument) => void;
  onSource: (source: AnswerSourceLink) => void;
  onFollowup?: (projectId: string, source?: string) => void;
  onBrief?: (projectId: string, sources?: AssistantSourcePlan) => void;
  onTasks: (message: ChatTaskMessage) => void;
};

export default function OfficeWorkbench({
  library,
  projectId,
  initialBrief,
  onCompose,
  initialSources,
  conversationId,
  disabled,
  taskOpen,
  quitGuard,
  onRefresh,
  onOpen,
  onSource,
  onTasks,
  onBrief,
  onFollowup,
}: Props) {
  const { t, language } = useLocale();
  const [open, setOpen] = useState(false);
  const [savedJobs, setSavedJobs] = useState<Summary[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const projects = library.projects.filter((p) => !p.archived);
  const [project, setProject] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [excerpts, setExcerpts] = useState<
    NonNullable<Preparation["excerpts"]>
  >([]);
  const [documentQuery, setDocumentQuery] = useState("");
  const [pages, setPages] = useState<Page[]>([]);
  const [topic, setTopic] = useState<Page | null>(null);
  const [brief, setBrief] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [cover, setCover] = useState(false);
  const [editing, setEditing] = useState<"agenda" | "invitation" | null>(null);
  const [draft, setDraft] = useState("");
  const busy = useRef(false);
  const request = useRef("");
  const chosen = useRef("");
  const dialogTitle = t("会议材料", "Meeting materials");
  const docs = library.documents.filter(
    (d) =>
      d.projectId === project && d.status === "ready" && isTaskNote(d.path),
  );
  function install(j: Job | null) {
    chosen.current = j?.id ?? "";
    setJob(j);
    if (j) setSavedJobs((old) => [j, ...old.filter((o) => o.id !== j.id)]);
  }
  async function reload(stillOpen = () => true) {
    const id = chosen.current;
    const [list, detail] = await Promise.all([
      invoke<Summary[]>("office_jobs"),
      id ? invoke<Job>("office_job", { jobId: id }) : Promise.resolve(null),
    ]);
    if (!stillOpen() || chosen.current !== id) return;
    setSavedJobs(list);
    if (id) setJob(detail);
  }
  useEffect(() => {
    if (!open || taskOpen) return;
    let active = true;
    void reload(() => active).catch((e) => {
      if (active) setError(String(e));
    });
    return () => {
      active = false;
    };
  }, [open, taskOpen]);
  useEffect(() => {
    let active = true;
    setPages([]);
    if (open && project && !job)
      void invoke<Page[]>("wiki_topics", { projectId: project })
        .then((list) => {
          if (active) setPages(list.filter((p) => !p.stale));
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, [open, project, job?.id]);
  // A job can outlive the panel that sent it. A reopened panel observes the
  // saved job and never starts another request just to find out its state.
  useEffect(() => {
    if (!open || taskOpen || job?.status !== "running" || request.current)
      return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const id = job.id;
    const poll = async () => {
      if (!active || chosen.current !== id) return;
      try {
        const updated = await invoke<Job>("office_job", { jobId: id });
        if (!active || chosen.current !== id) return;
        if (updated.status !== "running") {
          install(updated);
          return;
        }
      } catch (e) {
        if (active && chosen.current === id) setError(String(e));
      }
      if (active) timer = setTimeout(poll, 1500);
    };
    timer = setTimeout(poll, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, taskOpen, job?.id, job?.status]);

  async function perform(f: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setError("");
    try {
      await f();
    } catch (e) {
      setError(String(e));
      try {
        await reload();
      } catch {
        /* keep the original failure visible */
      }
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }
  const [context, setContext] = useState("");
  const [previous, setPrevious] = useState<Preparation | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [restored, setRestored] = useState(false);
  const entry = useRef("");
  const unavailable = ids.filter((id) => !docs.some((doc) => doc.id === id));
  const validProject = projects.some((p) => p.id === project);
  function defaultPreparation(space: string, origin: string): Preparation {
    const sources =
      space === initialSources?.projectId ? initialSources : undefined;
    return {
      context: origin,
      minutes: 30,
      brief:
        initialBrief.trim() ||
        t(
          "根据周报准备项目例会，列出需要讨论的事项和后续行动。",
          "Prepare a project meeting from the reports, including discussion points and follow-up actions.",
        ),
      ids: sources?.topic ? [] : (sources?.documentIds ?? []),
      topic: sources?.topic ?? null,
    };
  }
  function loadPreparation(row: Preparation, saved: boolean) {
    setContext(row.context);
    setBrief(row.brief);
    setMinutes(row.minutes);
    setIds(row.ids);
    setExcerpts(row.excerpts ?? []);
    setTopic(
      row.topic
        ? {
            id: row.topic.pageId,
            revision: row.topic.revision,
            title: "",
            stale: false,
          }
        : null,
    );
    setHasDraft(saved);
    setRestored(saved);
  }
  function updatePreparation(
    change: Partial<
      Pick<Preparation, "brief" | "minutes" | "ids" | "topic" | "excerpts">
    >,
  ) {
    const row: Preparation = {
      context,
      brief,
      minutes,
      ids,
      topic: topic ? { pageId: topic.id, revision: topic.revision } : null,
      excerpts: change.topic
        ? []
        : excerpts.filter((c) => (change.ids ?? ids).includes(c.documentId)),
      ...change,
    };
    loadPreparation(row, true);
    setRestored(false);
    try {
      storePreparation(project, context, row);
    } catch {
      setError(
        t(
          "草稿无法保存到本机。请先在此窗口完成准备。",
          "The draft could not be stored locally. Finish preparing it in this window.",
        ),
      );
    }
  }
  function openPreparation(space: string, origin: string) {
    setDocumentQuery("");
    setProject(space);
    setError("");
    setPrevious(null);
    let saved: Preparation[] = [];
    try {
      saved = readPreparations(space);
    } catch {
      setError(
        t(
          "无法读取本机准备草稿。",
          "Could not read the local preparation draft.",
        ),
      );
    }
    const exact = saved.find((d) => d.context === origin);
    loadPreparation(exact ?? defaultPreparation(space, origin), !!exact);
    if (!exact && saved.length) setPrevious(saved[0]);
  }
  function start() {
    if (request.current && job) {
      setOpen(true);
      return;
    }
    const space =
      initialSources?.projectId || projectId || projects[0]?.id || "";
    const origin = preparationContext(
      initialBrief,
      conversationId,
      initialSources,
    );
    const nextEntry = JSON.stringify([space, origin]);
    if (entry.current !== nextEntry || !job) {
      install(null);
      openPreparation(space, origin);
    }
    entry.current = nextEntry;
    setOpen(true);
  }
  function discardPreparation() {
    try {
      storePreparation(project, context, null);
    } catch {
      setError(t("未能丢弃草稿。", "Could not discard draft."));
      return;
    }
    loadPreparation(
      defaultPreparation(
        project,
        preparationContext(initialBrief, conversationId, initialSources),
      ),
      false,
    );
  }
  function close() {
    if (!editing && (!busy.current || request.current)) {
      setCover(false);
      setOpen(false);
    }
  }
  function prepare() {
    void perform(async () => {
      const planned = await invoke<Job>("office_plan", {
        projectId: project,
        documentIds: ids,
        ...(!topic && excerpts.length ? { excerpts } : {}),
        topic: topic ? { pageId: topic.id, revision: topic.revision } : null,
        minutes,
        brief,
        english: !isChinese(language),
      });
      install(planned);
      try {
        storePreparation(project, context, null);
      } catch {
        setError(
          t(
            "任务已准备，旧草稿清理失败。",
            "Task prepared. The previous draft could not be cleared.",
          ),
        );
      }
      loadPreparation(
        defaultPreparation(
          project,
          preparationContext(initialBrief, conversationId, initialSources),
        ),
        false,
      );
    });
  }
  function generate() {
    if (!job) return;
    void perform(async () => {
      request.current = crypto.randomUUID();
      try {
        install(
          await invoke<Job>("office_generate", {
            jobId: job.id,
            requestId: request.current,
          }),
        );
      } finally {
        request.current = "";
      }
    });
  }
  function stop() {
    const id = request.current || job?.requestId;
    if (id)
      void invoke("cancel_chat", { requestId: id }).catch((e) =>
        setError(String(e)),
      );
  }
  function save(kind: "agenda" | "invitation") {
    if (!job?.material) return;
    const content = job.edited?.[kind] ?? job.material[kind];
    const name =
      kind === "agenda"
        ? t("会议议程", "Meeting agenda")
        : t("会议邀请", "Meeting invitation");
    const briefTitle = job.brief
      .replace(/[\\/:*?"<>|\r\n]/g, " ")
      .trim()
      .slice(0, 42);
    const title = (briefTitle ? name + " · " + briefTitle : name) + ".md";
    void perform(async () => {
      install(
        await invoke<Job>("office_save_material", {
          jobId: job.id,
          kind,
          title,
          content,
        }),
      );
      await onRefresh();
    });
  }
  function openDoc(id: string) {
    const doc = library.documents.find(
      (d) => d.id === id && d.status === "ready",
    );
    if (!doc) {
      setError(
        t("文档已移走或删除。", "The document has moved or was removed."),
      );
      return;
    }
    close();
    onOpen(doc);
  }
  function editButton(kind: "agenda" | "invitation") {
    if (!job?.material || (kind === "agenda" ? job.agendaId : job.invitationId))
      return null;
    if (editing !== kind)
      return (
        <button
          disabled={working || !!editing}
          onClick={() => {
            setEditing(kind);
            setDraft(job.edited?.[kind] ?? job.material![kind]);
          }}
        >
          {t("编辑草稿", "Edit draft")}
        </button>
      );
    return (
      <div>
        <textarea
          aria-label={t("编辑材料", "Edit material")}
          rows={7}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          disabled={working || !draft.trim()}
          onClick={() =>
            void perform(async () => {
              install(
                await invoke<Job>("office_edit_material", {
                  jobId: job.id,
                  kind,
                  content: draft,
                }),
              );
              setEditing(null);
            })
          }
        >
          {t("保留修改", "Keep changes")}
        </button>
        <button disabled={working} onClick={() => setEditing(null)}>
          {t("取消编辑", "Cancel edit")}
        </button>
      </div>
    );
  }
  const currentTopic =
    topic &&
    pages.find((p) => p.id === topic.id && p.revision === topic.revision);
  const m = job?.material;
  const projectTitle = (id: string) =>
    library.projects.find((p) => p.id === id)?.title ?? id;
  const stepLabel = t(
    "核对资料 → 生成材料 → 确认写入",
    "Review sources → Generate materials → Confirm saves",
  );
  const executing = !!request.current || job?.status === "running";
  const canClose = !editing && (!working || executing);
  function statusLabel(status: string) {
    switch (status) {
      case "running":
        return t("正在生成", "Generating");
      case "review":
        return t("待查看材料", "Review materials");
      case "failed":
        return t("生成失败", "Generation failed");
      case "stopped":
        return t("已停止", "Stopped");
      case "interrupted":
        return t("生成中断", "Interrupted");
      default:
        return t("待发送", "Ready to send");
    }
  }
  return (
    <>
      {onCompose ? <WritingStart initial={initialBrief} disabled={disabled}
        source={initialSources?.projectId ? (library.projects.find(p=>p.id===initialSources.projectId)?.title || t("已选资料","Selected sources")) : initialSources?.attachments?.length ? t("已选附件","Selected attachments") : ""}
        onMeeting={start} onApply={onCompose} onBrief={onBrief && (initialSources?.projectId||projectId) ? ()=>onBrief(initialSources?.projectId||projectId,initialSources):undefined}/>
        : <button
        type="button"
        className="image-gen-trigger"
        aria-label={t("办公任务", "Office tasks")}
        title={t("办公任务", "Office tasks")}
        disabled={disabled}
        onClick={start}
      >
        <BriefcaseBusiness size={16} />
        <span className="composer-tool-label">
          {t("办公任务", "Office tasks")}
        </span>
      </button>}
      {open &&
        !cover &&
        !taskOpen &&
        createPortal(
          <ModalDialog
            label={dialogTitle}
            onClose={close}
            busy={!canClose}
            className="office-workbench"
          >
            <header>
              <div>
                <h2>{dialogTitle}</h2>
                <p>{stepLabel}</p>
              </div>
              <button
                aria-label={t("关闭", "Close")}
                disabled={!canClose}
                onClick={close}
              >
                <X size={17} />
              </button>
            </header>
            {!job && onBrief && (
              <div
                className="office-purposes"
                role="group"
                aria-label={t("办公任务类型", "Office task type")}
              >
                {onFollowup && <button type="button" disabled={working || !validProject} onClick={() => { if (busy.current) return; close(); onFollowup(project, ids.length === 1 ? ids[0] : undefined); }}>{t("整理会后事项", "Review meeting minutes")}</button>}
                <span aria-current="true">
                  {t("准备会议材料", "Prepare meeting materials")}
                </span>
                <button
                  type="button"
                  disabled={working || !validProject}
                  onClick={() => {
                    if (busy.current) return;
                    close();
                    onBrief(
                      project,
                      topic
                        ? {
                            projectId: project,
                            topic: {
                              pageId: topic.id,
                              revision: topic.revision,
                            },
                          }
                        : {
                            projectId: project,
                            documentIds: ids.filter(
                              (id) => id !== initialSources?.image?.documentId,
                            ),
                          },
                    );
                  }}
                >
                  {t("更新已有简报", "Update an existing brief")}
                </button>
              </div>
            )}
            <div className="office-body">
              {savedJobs.length > 0 && (
                <label>
                  {t("继续本机任务", "Resume a local task")}
                  <select
                    disabled={working || !!editing}
                    value={job?.id ?? ""}
                    onChange={(e) => {
                      setError("");
                      const id = e.target.value;
                      if (id)
                        void perform(async () =>
                          install(
                            await invoke<Job>("office_job", { jobId: id }),
                          ),
                        );
                      else install(null);
                    }}
                  >
                    <option value="">{t("新任务", "New task")}</option>
                    {savedJobs.map((j) => (
                      <option value={j.id} key={j.id}>
                        {j.brief.slice(0, 55)} · {projectTitle(j.projectId)} ·{" "}
                        {statusLabel(j.status)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!job && previous && (
                <section>
                  <h3>
                    {t(
                      "当前空间还有上次的准备草稿",
                      "A previous preparation draft is available in this space",
                    )}
                  </h3>
                  <p>
                    {previous.brief.slice(0, 90)} · {previous.minutes} min
                  </p>
                  <button
                    onClick={() => {
                      loadPreparation(previous, true);
                      setPrevious(null);
                    }}
                  >
                    {t("继续上次草稿", "Continue previous draft")}
                  </button>
                  <p>
                    {initialBrief.trim() ||
                      t("本次会议材料", "Current meeting materials")}{" "}
                    ·{" "}
                    {initialSources?.topic
                      ? "v" + initialSources.topic.revision
                      : t(`${ids.length} 篇资料`, `${ids.length} sources`)}
                  </p>
                  <button onClick={() => setPrevious(null)}>
                    {t("使用本次资料", "Use current sources")}
                  </button>
                </section>
              )}
              {!job && !previous && (
                <>
                  {hasDraft && (
                    <div className="office-draft-actions">
                      {restored && (
                        <span role="status">
                          {t("已恢复草稿", "Draft restored")}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={working}
                        onClick={discardPreparation}
                      >
                        {t("丢弃草稿", "Discard draft")}
                      </button>
                    </div>
                  )}
                  <label>
                    {t("会议要求", "Meeting brief")}
                    <textarea
                      rows={3}
                      disabled={working}
                      value={brief}
                      maxLength={1500}
                      onChange={(e) =>
                        updatePreparation({ brief: e.target.value })
                      }
                    />
                  </label>
                  <div className="office-fields">
                    <label>
                      {t("资料和成果空间", "Source and destination space")}
                      <select
                        value={project}
                        disabled={working}
                        onChange={(e) => {
                          const space = e.target.value;
                          openPreparation(
                            space,
                            preparationContext(
                              initialBrief,
                              conversationId,
                              space === initialSources?.projectId
                                ? initialSources
                                : undefined,
                            ),
                          );
                        }}
                      >
                        {projects.map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("会议时长（分钟）", "Duration (minutes)")}
                      <input
                        type="number"
                        disabled={working}
                        min={1}
                        max={180}
                        value={minutes || ""}
                        onChange={(e) =>
                          updatePreparation({ minutes: Number(e.target.value) })
                        }
                      />
                    </label>
                  </div>
                  {(pages.length > 0 || topic) && (
                    <label>
                      {t("已发布专题", "Published topic")}
                      <select
                        disabled={working}
                        value={topic ? topic.id + "@" + topic.revision : ""}
                        onChange={(e) => {
                          const next = pages.find(
                            (p) => p.id + "@" + p.revision === e.target.value,
                          );
                          updatePreparation({
                            topic: next
                              ? { pageId: next.id, revision: next.revision }
                              : null,
                            ids: [],
                          });
                        }}
                      >
                        <option value="">
                          {t("自行选择文档", "Select documents")}
                        </option>
                        {topic && !currentTopic && (
                          <option value={topic.id + "@" + topic.revision}>
                            {t("待核对的专题版本", "Unverified topic revision")}{" "}
                            · v{topic.revision}
                          </option>
                        )}
                        {pages.map((p) => (
                          <option value={p.id + "@" + p.revision} key={p.id}>
                            {p.title} · v{p.revision}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {currentTopic && (
                    <p>
                      {t(
                        "材料预览将列出此版本最多 5 条已核对引文，每条最多 3000 字。",
                        "The preview will list up to five verified excerpts from this revision, each up to 3,000 characters.",
                      )}
                    </p>
                  )}
                  {!topic && (
                    <fieldset
                      disabled={working}
                      className="office-source-picker"
                    >
                      <legend>
                        {t("选择 1–5 篇资料", "Select 1–5 reports")}
                      </legend>
                      <WikiDocumentPicker
                        mode="office"
                        documents={docs}
                        selectedIds={ids}
                        filter={documentQuery}
                        onFilter={setDocumentQuery}
                        onChange={(value) => updatePreparation({ ids: value })}
                        busy={working}
                      />
                      {ids.length > 0 && (
                        <small>
                          {t(
                            "默认从开头选取完整语句。可逐篇更换节选，每篇最多 3,000 字。",
                            "Starts with complete sentences near the beginning. Choose a different excerpt of up to 3,000 characters per note.",
                          )}
                        </small>
                      )}
                      {ids.map((id) => {
                        const doc = docs.find((d) => d.id === id);
                        return (
                          doc && (
                            <OfficeExcerpts
                              key={project + ":" + id}
                              project={project}
                              id={id}
                              title={doc.title}
                              choice={excerpts.find((c) => c.documentId === id)}
                              onChange={(c) =>
                                updatePreparation({
                                  excerpts: [
                                    ...excerpts.filter(
                                      (e) => e.documentId !== id,
                                    ),
                                    c,
                                  ],
                                })
                              }
                            />
                          )
                        );
                      })}
                    </fieldset>
                  )}
                  {(!validProject || unavailable.length > 0) && (
                    <div role="alert">
                      {t(
                        "所选资料或空间不可用于本次会议，请核对后重新选择。",
                        "A selected source or space is unavailable. Review the selection.",
                      )}
                      {unavailable.map((id) => (
                        <span key={id}>
                          {library.documents.find((d) => d.id === id)?.title ??
                            id}{" "}
                        </span>
                      ))}
                      {!!unavailable.length && (
                        <button
                          type="button"
                          onClick={() =>
                            updatePreparation({
                              ids: ids.filter(
                                (id) => !unavailable.includes(id),
                              ),
                            })
                          }
                        >
                          {t("移除失效资料", "Remove unavailable sources")}
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={
                      working ||
                      !validProject ||
                      !!unavailable.length ||
                      (topic ? !currentTopic : !ids.length) ||
                      !brief.trim() ||
                      !Number.isInteger(minutes) ||
                      minutes < 1 ||
                      minutes > 180
                    }
                    className="button primary office-prepare-submit"
                    onClick={prepare}
                  >
                    {t("准备并核对资料", "Prepare and review sources")}
                  </button>
                </>
              )}
              {job && (
                <>
                  <h3>{job.brief}</h3>
                  <p>
                    {projectTitle(job.projectId)} · {job.minutes} min
                  </p>
                  <details open={!m}>
                    <summary>
                      {t(
                        "本次提供给模型的资料",
                        "Material provided to the model",
                      )}{" "}
                      ({job.reports.length})
                    </summary>
                    {job.reports.map((r, i) => (
                      <details key={i}>
                        <summary>
                          {r.title}
                          {r.startLine
                            ? (() => {
                                const startLine = r.startLine;
                                const endLine =
                                  startLine + r.text.split("\n").length - 1;
                                const range = {
                                  startLine,
                                  endLine,
                                  partialLine: !!r.startChar,
                                  startChar: r.startChar,
                                  text: r.text,
                                };
                                return (
                                  <>
                                    {" "}
                                    · {lineLabel(range)}
                                    {r.lineCount ? (
                                      <small>
                                        {" "}
                                        ·{" "}
                                        {unread({
                                          ...range,
                                          lineCount: r.lineCount,
                                        })}
                                      </small>
                                    ) : (
                                      r.truncated &&
                                      t(" · 部分内容", " · Partial")
                                    )}
                                  </>
                                );
                              })()
                            : r.truncated && t("（部分内容）", " (partial)")}
                        </summary>
                        <pre>{r.text}</pre>
                      </details>
                    ))}
                  </details>
                  <p>
                    {t("文本模型", "Text model")} · {job.model || "—"} ·{" "}
                    {job.recipient}
                  </p>
                  {!m && (
                    <>
                      {(job.status === "failed" ||
                        job.status === "stopped") && (
                        <p role="status">
                          {job.status === "failed"
                            ? t(
                                "上次生成失败。资料和会议要求已保存，可核对后重新发送。",
                                "Generation failed. Your sources and brief are saved for review before you send again.",
                              )
                            : t(
                                "上次已停止。资料和会议要求已保存。",
                                "Generation stopped. Your sources and brief are saved.",
                              )}
                        </p>
                      )}
                      {job.status === "interrupted" && (
                        <p role="status">
                          {t(
                            "上次生成中断，已发请求数可能不完整。请确认后重新发送。",
                            "The previous run was interrupted. Its request count may be incomplete. Confirm to send again.",
                          )}
                        </p>
                      )}
                      {executing ? (
                        <div className="office-generation-status">
                          <p role="status">
                            {t(
                              "正在生成会议材料。可以返回问答，稍后从「继续本机任务」查看。",
                              "Generating meeting materials. You can return to chat and reopen this job under Resume a local task.",
                            )}
                          </p>
                          <div>
                            <button onClick={close}>
                              {t("返回问答", "Return to chat")}
                            </button>
                            <button onClick={stop}>
                              {t("停止生成", "Stop generation")}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button disabled={working} onClick={generate}>
                          {job.status === "ready"
                            ? t(
                                "发送所列资料，生成会议材料",
                                "Send listed sources and generate",
                              )
                            : t("重新发送并生成", "Send again and regenerate")}
                        </button>
                      )}
                      <p>
                        {t(
                          "一次文本请求生成议程、建议行动和邀请草稿。",
                          "One text request generates the agenda, proposed actions and invitation draft.",
                        )}
                      </p>
                    </>
                  )}
                  {(job.attempts > 0 || m) && (
                    <p>
                      {t("已发文本请求", "Text requests sent")} · {job.attempts}
                    </p>
                  )}
                  {m && (
                    <>
                      <p role="status">
                        {job.agendaId?t("议程已存","Agenda saved"):t("议程未存","Agenda unsaved")} · {job.invitationId?t("邀请已存为笔记","Invitation saved as a note"):t("邀请未存","Invitation unsaved")}
                        {" · "}{t("已关联任务笔记 ","Linked task notes ")}{job.links.filter(l=>l.kind!=="cover").length}
                      </p>
                      <section>
                        <h3>{t("会议议程", "Meeting agenda")}</h3>
                        <pre>
                          {
                            (job.edited?.agenda ?? m.agenda).split(
                              /\n## (?:资料原文|Verified excerpts)\n/,
                            )[0]
                          }
                        </pre>
                        {m.sources.map((s) => (
                          <button
                            className="office-ref"
                            key={s.citation}
                            onClick={() => {
                              const doc = library.documents.find(
                                (d) => d.id === s.documentId,
                              );
                              const cit = doc && documentCitation(s, doc.path);
                              if (!cit || !s.documentId || !s.contentHash) {
                                setError(
                                  t(
                                    "原文已不可用。",
                                    "The source is unavailable.",
                                  ),
                                );
                                return;
                              }
                              close();
                              onSource({
                                documentId: s.documentId,
                                hash: s.contentHash,
                                startLine: cit.startLine,
                                endLine: cit.endLine,
                              });
                            }}
                          >
                            [{s.citation}] {s.label} · {s.excerpt}
                          </button>
                        ))}
                        {editButton("agenda")}
                        {job.agendaId ? (
                          <button onClick={() => openDoc(job.agendaId!)}>
                            <Check size={14} />
                            {t("打开已存议程", "Open saved agenda")}
                          </button>
                        ) : (
                          <button
                            disabled={working || !!editing}
                            onClick={() => save("agenda")}
                          >
                            {t("保存议程到笔记", "Save agenda to notes")}
                          </button>
                        )}
                      </section>
                      <section>
                        <h3>{t("建议行动", "Proposed actions")}</h3>
                        {m.actions.length ? (
                          <>
                            <ul>
                              {m.actions.map((a) => (
                                <li key={a}>{a}</li>
                              ))}
                            </ul>
                            <button
                              disabled={working || !!editing}
                              onClick={() =>
                                onTasks({
                                  source: {
                                    conversationId: job.id,
                                    turnId: m.turnId,
                                    candidateId: m.candidateId,
                                    general: true,
                                  },
                                  text: m.answer,
                                  meeting: {
                                    jobId: job.id,
                                    projectId: job.projectId,
                                    actions: m.actions,
                                  },
                                })
                              }
                            >
                              {t(
                                "选择、编辑并创建任务",
                                "Select, edit and create tasks",
                              )}
                            </button>
                          </>
                        ) : (
                          <p>
                            {t(
                              "本次会议没有待办事项。",
                              "This meeting has no action items.",
                            )}
                          </p>
                        )}
                      </section>
                      <section>
                        <h3>{t("邀请草稿", "Invitation draft")}</h3>
                        <small>{t("仅保存到本机笔记，不会发送邀请。","Saving creates a local note. No invitation is sent.")}</small>
                        <pre>{job.edited?.invitation ?? m.invitation}</pre>
                        {editButton("invitation")}
                        {job.invitationId ? (
                          <button onClick={() => openDoc(job.invitationId!)}>
                            <Check size={14} />
                            {t("打开已存邀请", "Open saved invitation")}
                          </button>
                        ) : (
                          <button
                            disabled={working || !!editing}
                            onClick={() => save("invitation")}
                          >
                            {t("保存邀请到笔记", "Save invitation to notes")}
                          </button>
                        )}
                      </section>
                      <div>
                        <button
                          disabled={working || !!editing}
                          onClick={() => setCover(true)}
                        >
                          {t("制作可选封面", "Create an optional cover")}
                        </button>
                      </div>
                      {!!job.imageAttempts?.length && (
                        <p>
                          {t("已发起图片操作", "Image operations started")} ·{" "}
                          {job.imageAttempts.length}
                        </p>
                      )}
                      {job.links.map((l) => (
                        <button
                          className="office-ref"
                          key={l.kind + l.id}
                          onClick={() => openDoc(l.id)}
                        >
                          <Check size={14} />
                          {l.kind === "cover"
                            ? t("打开已存封面", "Open saved cover")
                            : t("打开任务所在笔记", "Open task note")}
                        </button>
                      ))}
                    </>
                  )}
                </>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
          </ModalDialog>,
          document.body,
        )}
      {cover && job && m && (
        <ImageGeneration
          documents={library.documents}
          quitGuard={quitGuard}
          projects={projects}
          projectId={job.projectId}
          taskKey={job.id}
          {...(job.topic
            ? { topicScope: { projectId: job.projectId, ...job.topic } }
            : {})}
          initialPrompt={
            t(
              "为以下会议设计一张简洁的封面：",
              "Design a simple cover for this meeting: ",
            ) + job.brief
          }
          onClose={() => setCover(false)}
          onRefresh={onRefresh}
          onOpen={(doc) => {
            setCover(false);
            setOpen(false);
            onOpen(doc);
          }}
          onAttempt={(_, requestId) => {
            void invoke<Job>("office_image_attempt", {
              jobId: job.id,
              requestId,
            }).catch((e) => setError(String(e)));
          }}
          onSaved={(r) => {
            void invoke<Job>("office_link_result", {
              jobId: job.id,
              kind: "cover",
              documentId: r.document.id,
            })
              .then(install)
              .catch((e) => setError(String(e)));
          }}
        />
      )}
    </>
  );
}
