import { useLocale } from "../../i18n";
import { skills, effectiveGoal } from "./skills";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  ShieldAlert,
  Square,
  Plus,
  ListPlus,
  HardDrive,
  Eye,
  FileSearch,
  MessageSquare,
  Monitor,
  BadgeCheck,
  BookOpen,
  Check,
  ChevronRight,
  Clipboard,
  FileText,
  Globe2,
  Paperclip,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { translate as t } from "../../i18n";
import { isImeEvent } from "../../platform/ime";
import {
  workApi,
  modelChoice,
  type WorkItem,
  type WorkAttachment,
  type SearchServices,
} from "./api";
import {
  blankDraft,
  hasDraft,
  errorMessage,
  type WorkController,
  type WorkDraft,
} from "./useWork";
import { Queue, useDelivery } from "./Delivery";
import {
  retryStorage,
  threadId,
  processing as processingCurrent,
} from "./workThreads";
import WorkDialog from "./WorkDialog";
import "./research.css";
import { mergePassages } from "./research";

export interface Sources {
  project?: string;
  dirtyPath?: string;
  advanced?: (ids: string[]) => void;
  openDocument?: (path: string, line: number) => void;
  topics?: () => void;
  graph?: () => void;
  root: string;
  name: string;
  documents: () => string[];
  describe?: (path: string) => { id: string; title: string } | undefined;
  services?: SearchServices;
  sameSpace: () => boolean;
}
export interface Model {
  reference?: string;
  model: string;
  address: string;
  name: string;
}
export const kindLabel = (kind: WorkItem["kind"]) =>
  ({
    report: t("报告另存", "Save report"),
    event: t("个人日历", "Personal calendar"),
    task: t("个人任务", "Personal tasks"),
    desktop: t("填入文本编辑", "Fill TextEdit"),
  })[kind];

function SourcePicker({
  sources,
  close,
  add,
}: {
  sources: Sources;
  close: () => void;
  add: (attachment: WorkAttachment) => void;
}) {
  const [scope] = useState(sources);
  const [paths] = useState(scope.documents);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = paths.filter((path) =>
    [path, scope.describe?.(path)?.title]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  async function read(path: string) {
    setBusy(true);
    setError("");
    try {
      const file = await workApi.document(path, scope.root);
      if (file.missing || !file.content.trim() || !scope.sameSpace())
        throw new Error(
          t(
            "文档不可用或已切换空间。请重新选择。",
            "This document is unavailable or you changed spaces. Choose again.",
          ),
        );
      const doc = scope.describe?.(path);
      add({
        label: doc?.title || path,
        documentId: doc?.id,
        path,
        root: scope.root,
        version: file.hash,
        text: file.content,
        line: 1,
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <WorkDialog
      close={close}
      title={t("选择空间文档", "Choose a space document")}
      busy={busy}
    >
      <p>
        {scope.name} ·{" "}
        {t(
          "读取已保存的文本。你可以在开始前删改内容。",
          "Uses saved text. You can edit it before you start.",
        )}
      </p>
      <div className="work-search">
        <Search size={16} />
        <input
          data-autofocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t("搜索文档", "Search documents")}
          placeholder={t("搜索文档", "Search documents")}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="work-options">
        {matches.slice(0, 100).map((path) => (
          <button key={path} onClick={() => void read(path)} disabled={busy}>
            <FileText size={15} />
            <span title={path}>{scope.describe?.(path)?.title || path}</span>
          </button>
        ))}
        {!matches.length && (
          <p>{t("没有可添加的文档", "No available documents")}</p>
        )}
        {matches.length > 100 && (
          <p>
            {t(
              "仅显示前 100 篇，可输入更具体的名称",
              "Showing the first 100. Refine your search for more.",
            )}
          </p>
        )}
      </div>
    </WorkDialog>
  );
}

type Permission = "ask" | "full" | "read" | "computer";
const modes = () => ({
  read: {
    label: t("仅分析", "Analyze only"),
    Icon: Eye,
    help: t(
      "读取已选资料或本机概况，不执行修改。",
      "Read selected sources or system facts without making changes.",
    ),
  },
  ask: {
    label: t("确认后执行", "Review first"),
    Icon: ShieldCheck,
    help: t(
      "直接查询。修改内容或运行电脑操作前，先征得你的确认。",
      "Read directly. Confirm changes and computer actions before proceeding.",
    ),
  },
  computer: {
    label: t("完全授权", "Full access"),
    Icon: ShieldAlert,
    help: t(
      "本对话可用当前账户操作文件、终端、网络和获准应用，不再逐步询问。可能覆盖文件或发送数据，部分操作无法撤销。",
      "This thread can use your files, shell, network and permitted apps without step-by-step prompts. It could overwrite files or send data. Some actions cannot be undone.",
    ),
  },
  full: {
    label: t("授权自动执行", "Allow automation"),
    Icon: ListPlus,
    help: t(
      "只自动处理本次勾选的事项。保存位置和文本编辑窗口仍由你选择。",
      "Only automate selected actions this turn. You still choose save destinations and TextEdit windows.",
    ),
  },
});

const types = ["task", "event", "report", "desktop"] as const;
export default function WorkComposer({
  work,
  sources,
  model,
  configure,
}: {
  work: WorkController;
  sources?: Sources;
  model?: Model;
  configure: () => void;
}) {
  const { language } = useLocale();
  const current = work.current;
  const id = current ? threadId(current) : "";
  const [draft, setDraft] = useState(() =>
    id
      ? (work.drafts.current.get(id) ?? {
          ...blankDraft(),
          readOnly: !!current?.readOnly,
          builtInOnly: current?.builtInOnly,
        })
      : work.draft.current,
  );
  const entry = useRef<HTMLTextAreaElement>(null);
  const [dialog, setDialog] = useState<"tools" | "permissions" | "model">();
  const close = () => setDialog(undefined);
  const [deep, setDeep] = useState(false);
  const [requestFull, setRequestFull] = useState(false);
  const granted = !!id && work.access.active.includes(id);
  const computer = granted || requestFull;
  const {
    goal,
    files,
    context,
    web,
    readOnly,
    label,
    references = [],
    contextSource,
  } = draft;
  const [space, setSpace] = useState<string>();
  const [review, setReview] = useState(false);
  const [semantic, setSemantic] = useState(false);
  const services = space && semantic ? sources?.services : undefined;
  const attachments = references.flatMap((r) =>
    r.checked ? [r.attachment] : [],
  );
  if (contextSource) attachments.unshift(contextSource);
  const sizeOK =
    attachments.length <= 12 &&
    attachments.reduce(
      (n, item) => n + new TextEncoder().encode(item.text).length,
      0,
    ) <=
      1024 * 1024;
  const inScope = attachments.every((a) => !a.root || a.root === sources?.root);
  const research =
    attachments.length || space || review
      ? {
          space,
          attachments,
          review,
          services,
          ...(space && deep && { deep: true }),
        }
      : undefined;
  // Never recover elevated permissions from a draft, template or previous run.
  const [auto, setAuto] = useState<string[]>([]);
  const [showText, setShowText] = useState(!!context);
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState("");
  const [probe, setProbe] = useState("");
  const [pending, setPending] = useState<"probe" | "pick">();

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setProbe("");
    setRequestFull(false);
    setDeep(false);
    setAuto([]);
    setSpace(undefined);
    setReview(false);
    setSemantic(false);
  }, [
    model?.reference,
    model?.address,
    model?.model,
    sources?.root,
    sources?.services?.embedding,
    sources?.services?.embeddingModel,
    sources?.services?.rerank,
    sources?.services?.rerankModel,
  ]);

  const locked = !!pending || work.starting || !!work.access?.revoking;
  const local = !!draft.builtInOnly;
  const full = auto.length > 0 && !computer && !local;
  const [slash, setSlash] = useState(false);
  const [activeSkill, setActiveSkill] = useState(0);
  const catalogue = skills();
  const selectedSkill = catalogue.find((s) => s.id === draft.skillId);
  const allowedOutputs = types.filter(
    (k) =>
      !selectedSkill || selectedSkill.outputs.some((output) => output === k),
  );
  const needsReview = selectedSkill?.mode === "amend";
  const mismatch =
    !!selectedSkill &&
    (local ||
      computer ||
      (readOnly && needsReview) ||
      (!readOnly && selectedSkill.readOnly));
  const finalGoal = effectiveGoal(draft);
  const goalSize = Array.from(finalGoal).length,
    contextSize = Array.from(context).length;
  const permission: Permission = computer
    ? "computer"
    : readOnly
      ? "read"
      : full
        ? "full"
        : "ask";
  const options = modes();
  const active = options[permission];
  const hasInput =
    !!goal.trim() ||
    files.length > 0 ||
    !!context.trim() ||
    attachments.length > 0;
  const goalOK = !!finalGoal && goalSize <= 8000 && (!needsReview || hasInput);
  const ready =
    goalOK &&
    !mismatch &&
    (!!contextSource || contextSize <= 64000) &&
    sizeOK &&
    inScope &&
    (!local || (!files.length && !context && !research && !web && !computer)) &&
    files.length <= 5 &&
    !locked &&
    (!space || space === sources?.root) &&
    !current?.items.some((i) => i.state === "uncertain") &&
    !(
      current &&
      !processingCurrent(current) &&
      current.receipts?.some(
        (r) => r.state === "unknown" || r.state === "pending",
      )
    ) &&
    !(granted && work.access.error);

  function change(value: Partial<WorkDraft>) {
    if (!mounted.current) return;
    const updated = { ...draft, ...value };
    if (id) work.drafts.current.set(id, updated);
    else work.draft.current = updated;
    setDraft(updated);
    setError("");
  }
  async function permissions(value: Permission) {
    if (granted && value !== "computer" && !(await work.access.revoke(id)))
      return;
    if (!mounted.current) return;
    change({ readOnly: value === "read", builtInOnly: false });
    setRequestFull(value === "computer" && !granted);
    setAuto(value === "full" ? (auto.length ? auto : [...allowedOutputs]) : []);
    if (value !== "full") close();
  }
  function clear() {
    const next = {
      ...blankDraft(),
      readOnly: readOnly && !computer,
      builtInOnly: local,
    };
    if (id) work.drafts.current.set(id, next);
    else work.draft.current = blankDraft();
    setDraft(next);
    setError("");
    setAuto([]);
    setRequestFull(false);
    setShowText(false);
    setSpace(undefined);
    setReview(false);
    setSemantic(false);
    setDeep(false);
    requestAnimationFrame(() => entry.current?.focus());
  }
  const delivery = useDelivery(
    work,
    {
      ...(!local && model?.model ? { destination: modelChoice(model) } : {}),
      locale: language,
      builtInOnly: local,
      goal: finalGoal,
      ...(selectedSkill && !local && { skillId: selectedSkill.id }),
      context: contextSource ? "" : context,
      ...(research && { research }),
      files: files.map((file) => file.id),
      web,
      readOnly: readOnly && !computer,
      full,
      auto: full ? auto : [],
      ...(computer ? { computerFull: true } : {}),
    },
    ready,
    (problem) => {
      setError(problem);
      if (problem) {
        setRequestFull(false);
        setAuto([]);
      }
    },
    clear,
  );
  const running = delivery.running;
  const sendLabel = work.starting
    ? t("正在创建…", "Starting…")
    : running
      ? t("现在调整", "Steer now")
      : current
        ? t("发送消息", "Send message")
        : local
          ? t("本机查询", "Check locally")
          : readOnly
            ? t("只读核对", "Review")
            : t("开始工作", "Start work");
  useLayoutEffect(() => {
    const node = entry.current;
    if (node) {
      node.style.height = "auto";
      node.style.height = Math.min(126, Math.max(48, node.scrollHeight)) + "px";
    }
  }, [goal]);
  function fill(text: string) {
    change({ goal: text });
    requestAnimationFrame(() => entry.current?.focus());
  }
  async function pick() {
    setPending("pick");
    setError("");
    try {
      const next = await workApi.pick();
      if (next.length + files.length > 5)
        throw new Error(
          t(
            "一次最多添加 5 个文件，请减少选择。",
            "Choose up to five files per run.",
          ),
        );
      if (next.length) change({ files: [...files, ...next] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(undefined);
    }
  }
  async function probeModel() {
    setPending("probe");
    setProbe("");
    try {
      setProbe(
        (await workApi.probe())
          ? t("模型支持调用工具", "Tool calling verified")
          : t(
              "未通过工具检测，仍可直接起草。",
              "Tool check did not pass. You can still draft directly.",
            ),
      );
    } catch (e) {
      setProbe(errorMessage(e));
    } finally {
      setPending(undefined);
    }
  }

  const addLabel = t("添加资料或工具", "Add sources or tools");
  const modelLabel = local
    ? t("仅本机", "Local only")
    : model?.model ||
      (selectedSkill
        ? t("配置模型", "Configure model")
        : t("本机查询", "Local queries"));
  const previewOnly = running && !!goal.trim();
  const withExtras = space || web || review || full;
  return (
    <div className="work-compose">
      <Queue
        delivery={delivery}
        dirty={hasDraft(draft)}
        locked={locked || computer || !!withExtras}
        onEdit={(text, read) => {
          change({ goal: text, readOnly: read });
          entry.current?.focus();
        }}
      />
      {!goal && current?.outcome === "unverified" && !retryStorage(current) && (
        <div className="work-followups">
          <button
            disabled={locked}
            title={t(
              "只将上轮要求填入输入框，不会重新执行。",
              "Copy the last goal to your draft without running it.",
            )}
            onClick={() => fill(current.goal)}
          >
            {t("调整后重试", "Edit and retry")}
          </button>
        </div>
      )}
      {!running &&
        current?.receipts?.some(
          (r) => r.state === "unknown" || r.state === "pending",
        ) && (
          <div className="wk-chip">
            <small>
              {t(
                "上轮操作仍待核对。请先检查结果，或另开新工作。",
                "Check the last action or start a new thread.",
              )}
            </small>
            <button onClick={() => work.select("")}>
              {t("另开新工作", "New thread")}
            </button>
          </div>
        )}
      {!running && !goal && current?.storage && !current.error && (
        <div className="work-followups">
          {[
            t("还能存下 30 GB 吗？", "Can I fit another 30 GB?"),
            t("重新查询本机磁盘容量", "Check disk capacity again"),
          ].map((text) => (
            <button key={text} disabled={locked} onClick={() => fill(text)}>
              {text}
            </button>
          ))}
        </div>
      )}
      {!current && !selectedSkill && !hasDraft(draft) && !withExtras && (
        <div className="work-followups work-samples">
          <button
            disabled={locked}
            onClick={() =>
              fill(
                t("本机的磁盘容量情况", "Check disk capacity on this computer"),
              )
            }
          >
            <HardDrive size={14} />
            {t("查磁盘容量", "Check disk space")}
          </button>
          {sources && (
            <button
              disabled={locked}
              onClick={() => {
                fill(
                  t(
                    "核对最近一次评审的结论和依据，列出还缺哪些资料。",
                    "Verify the latest review findings and point out any missing evidence.",
                  ),
                );
                setDialog("tools");
              }}
            >
              <FileSearch size={14} />
              {t("跨文档查证", "Check sources")}
            </button>
          )}
          <button
            disabled={locked}
            onClick={() => {
              fill(
                t(
                  "整理以下会议记录，列出结论、尚待确认的问题和跟进事项。",
                  "Summarize these meeting notes, including decisions, open questions and next steps.",
                ),
              );
              setShowText(true);
            }}
          >
            <MessageSquare size={14} />
            {t("整理纪要", "Summarize notes")}
          </button>
        </div>
      )}
      <div className="work-box">
        <div className="work-materials">
          {files.length > 0 && (
            <div className="work-files">
              {files.map((file, i) => (
                <button
                  key={file.id}
                  disabled={locked}
                  title={t("移除文件", "Remove file") + " · " + file.name}
                  onClick={() =>
                    change({ files: files.filter((_, n) => i !== n) })
                  }
                >
                  <FileText size={14} />
                  <span>{file.name}</span>
                  <small>{Math.ceil(file.size / 1024)} KB</small>
                  <X size={13} />
                </button>
              ))}
            </div>
          )}
          {showText && (
            <div className="work-context">
              <div>
                <span>{label || t("参考资料", "Reference text")}</span>
                <small>
                  {contextSize}
                  {!contextSource && " / 64000"}
                </small>
                <button
                  disabled={locked}
                  aria-label={t("移除资料", "Remove reference text")}
                  onClick={() => {
                    change({
                      context: "",
                      label: "",
                      contextSource: undefined,
                    });
                    setShowText(false);
                  }}
                >
                  <X size={14} />
                </button>
              </div>
              <textarea
                rows={4}
                aria-label={t("参考资料", "Reference text")}
                value={context}
                disabled={locked}
                placeholder={t(
                  "在这里粘贴资料或编辑引用原文",
                  "Paste or edit the reference text here",
                )}
                onChange={(e) =>
                  change({
                    context: e.target.value,
                    contextSource: undefined,
                    label: "",
                  })
                }
              />
            </div>
          )}
          {!!references.length && (
            <div className="work-references">
              <small>
                {t("只附上勾选的原文", "Include checked excerpts only")} ·{" "}
                {references.filter((r) => r.checked).length}/{references.length}
              </small>
              {references.map(({ attachment: a, checked }, i) => (
                <div className="work-reference" key={i}>
                  <input
                    type="checkbox"
                    disabled={locked}
                    checked={checked}
                    aria-label={a.label}
                    onChange={() =>
                      change({
                        references: references.map((x, j) =>
                          i === j ? { ...x, checked: !checked } : x,
                        ),
                      })
                    }
                  />
                  <details>
                    <summary>
                      <ChevronRight size={13} /> {a.label}
                    </summary>
                    <p>
                      {a.text.slice(0, 4000)}
                      {a.text.length > 4000 &&
                        t(
                          "…（仅预览前 4000 字）",
                          "… (4,000 character preview)",
                        )}
                    </p>
                  </details>
                  <button
                    aria-label={t("移除", "Remove") + " " + a.label}
                    disabled={locked}
                    onClick={() =>
                      change({
                        references: references.filter((_, j) => j !== i),
                      })
                    }
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {withExtras && (
            <div className="work-files">
              {space && (
                <button disabled={locked} onClick={() => setDialog("tools")}>
                  <FileSearch size={14} />
                  <span>
                    {deep ? t("深度查证", "Deep search") : t("检索", "Search")}{" "}
                    · {sources?.name}
                    {services ? t(" · 含检索服务", " · using services") : ""}
                  </span>
                </button>
              )}
              {web && (
                <button
                  disabled={locked}
                  onClick={() => change({ web: false })}
                >
                  <Globe2 size={14} />
                  {t("读取链接", "Read links")}
                  <X size={12} />
                </button>
              )}
              {review && (
                <button disabled={locked} onClick={() => setReview(false)}>
                  <BadgeCheck size={14} />
                  {t("独立复核", "Independent review")}
                  <X size={12} />
                </button>
              )}
              {full && (
                <button
                  disabled={locked}
                  onClick={() => setDialog("permissions")}
                >
                  {auto
                    .map((k) => kindLabel(k as WorkItem["kind"]))
                    .join(" · ")}
                </button>
              )}
            </div>
          )}
        </div>
        {selectedSkill && (
          <div className="wk-chip">
            <button
              type="button"
              title={selectedSkill.prompt}
              disabled={locked}
              onClick={() =>
                change({
                  skillId: undefined,
                  skillPrompt: undefined,
                  skillSeparate: false,
                  goal: goal === draft.skillPrompt ? "" : goal,
                })
              }
            >
              {selectedSkill.title} ×
            </button>
            {mismatch ? (
              <button
                onClick={() => setDialog("permissions")}
                disabled={locked}
              >
                {t("请核对技能权限", "Review skill permissions")}
              </button>
            ) : (
              <small>
                {draft.skillSeparate && !needsReview
                  ? selectedSkill.prompt
                  : needsReview
                    ? t(
                        "先核对变化，再选原件确认修改。",
                        "Compare first, then choose and confirm each edit.",
                      )
                    : selectedSkill.mode === "verify"
                      ? t("仅核对已选资料", "Check selected sources only")
                      : t("可准备", "Can draft") +
                        " · " +
                        allowedOutputs.map(kindLabel).join(" / ")}
              </small>
            )}
          </div>
        )}
        {local && (
          <div className="wk-chip">
            <button disabled={locked} onClick={() => setDialog("permissions")}>
              {t(
                "仅本机 · 查磁盘和电池，不发送给模型",
                "Local only · disk and battery, no model calls",
              )}
            </button>
            {(files.length > 0 || context || research || web) && (
              <small>
                {t(
                  "请移除材料并关闭检索，或切换权限。",
                  "Remove sources and search, or change permissions.",
                )}
              </small>
            )}
          </div>
        )}
        {slash && (
          <div
            className="wk-slash"
            role="listbox"
            aria-label={t("内置技能", "Built-in skills")}
          >
            {catalogue.map((s, i) => (
              <button
                role="option"
                aria-selected={i === activeSkill}
                ref={(node) => {
                  if (node && activeSkill === i)
                    node.scrollIntoView?.({ block: "nearest" });
                }}
                key={s.id}
                onClick={() => {
                  setSlash(false);
                  if (s.local) change({ goal: "" });
                  work.pickSkill(s.id);
                }}
              >
                {s.title}
              </button>
            ))}
          </div>
        )}
        <textarea
          autoFocus
          ref={entry}
          className="work-input"
          readOnly={locked}
          value={goal}
          rows={2}
          aria-label={t("工作目标", "Work goal")}
          placeholder={
            needsReview
              ? selectedSkill?.id === "reschedule"
                ? t(
                    "粘贴改期通知，或添加通知文件…",
                    "Paste the new schedule or attach the notice…",
                  )
                : t(
                    "补充需要修订的内容，或添加新资料…",
                    "Describe the change or attach the new information…",
                  )
              : running
                ? t(
                    "补充要求，或把下一步加入队列…",
                    "Steer this turn or queue a follow-up…",
                  )
                : current
                  ? t(
                      "接着问，或告诉我下一步做什么…",
                      "Ask a follow-up or tell me what to do next…",
                    )
                  : t(
                      "说说你想完成的事，输入 / 选择技能…",
                      "Describe your goal or type / for skills…",
                    )
          }
          onChange={(e) => {
            change({ goal: e.target.value });
            setSlash(
              e.target.value === "/" &&
                !isImeEvent(e.nativeEvent as KeyboardEvent),
            );
            setActiveSkill(0);
          }}
          onKeyDown={(e) => {
            if (slash && !isImeEvent(e.nativeEvent)) {
              if (e.key === "Escape") {
                e.preventDefault();
                setSlash(false);
                change({ goal: "" });
                return;
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActiveSkill(
                  (activeSkill +
                    (e.key === "ArrowDown" ? 1 : -1) +
                    catalogue.length) %
                    catalogue.length,
                );
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                if (!locked && !e.repeat) {
                  const s = catalogue[activeSkill];
                  setSlash(false);
                  if (s.local) change({ goal: "" });
                  work.pickSkill(s.id);
                }
                return;
              }
            }
            if (e.key !== "Enter" || e.shiftKey || isImeEvent(e.nativeEvent))
              return;
            e.preventDefault();
            if (e.repeat || locked) return;
            if (running && (e.ctrlKey || e.metaKey)) delivery.append();
            else delivery.send();
          }}
        />
        <div className="work-buttons work-tools">
          <button
            title={addLabel}
            aria-label={addLabel}
            disabled={locked}
            className="work-add"
            onClick={() => setDialog("tools")}
          >
            <Plus size={18} />
          </button>
          <button
            className={computer ? "work-power" : "work-permission"}
            disabled={locked}
            aria-label={
              local ? t("仅本机查询", "Local queries only") : active.label
            }
            aria-pressed="true"
            aria-haspopup="dialog"
            title={active.help}
            onClick={() => {
              void work.access.check();
              setDialog("permissions");
            }}
          >
            <active.Icon size={16} />
            {local ? t("仅本机查询", "Local queries only") : active.label}
            <ChevronDown size={13} />
          </button>
          <div className="work-tool-spacer" />
          {previewOnly ? (
            <>
              <button
                disabled={!delivery.canQueue}
                onClick={delivery.append}
                title={t(
                  "只排队普通文字 · ⌘ / Ctrl + Enter",
                  "Queue plain text · ⌘ / Ctrl + Enter",
                )}
              >
                {t("排队", "Queue")}
              </button>
              <button
                className="work-primary work-steer"
                disabled={!ready}
                onClick={delivery.send}
                title={t(
                  "停止本轮并带入新要求 · Enter",
                  "Stop and continue with the new request · Enter",
                )}
              >
                {sendLabel}
              </button>
            </>
          ) : (
            <>
              {goalSize > 7400 && (
                <small aria-live="polite">{goalSize} / 8000</small>
              )}
              <button
                className="work-model-button"
                aria-label={modelLabel}
                disabled={locked}
                onClick={() =>
                  selectedSkill && !model?.model && !local
                    ? configure()
                    : setDialog(local ? "permissions" : "model")
                }
                title={
                  local
                    ? t("不调用模型", "No model calls")
                    : model?.model
                      ? model.model + " · " + model.address
                      : t(
                          "本机容量查询无需模型，其他工作请先配置模型",
                          "Local capacity checks need no model. Set one for other work.",
                        )
                }
              >
                {!model?.model && <Monitor size={15} />}
                <span>{modelLabel}</span>
                <ChevronDown size={13} />
              </button>
            </>
          )}
          {!running && (
            <button
              className="work-primary work-send"
              aria-label={sendLabel}
              disabled={!ready}
              onClick={delivery.send}
              title={sendLabel + " · Enter"}
            >
              <ArrowUp size={17} />
            </button>
          )}
          {running && current && (
            <button
              className="work-primary work-send work-stop"
              aria-label={t("停止工作", "Stop work")}
              title={t("停止工作", "Stop work")}
              disabled={locked}
              onClick={async () => {
                work.setStarting(true);
                try {
                  work.accept(await workApi.control(current.id, "stop"));
                  void work.access.check();
                } catch (e) {
                  setError(errorMessage(e));
                  void work.refresh();
                } finally {
                  work.setStarting(false);
                }
              }}
            >
              <Square size={13} fill="currentColor" />
            </button>
          )}
        </div>
      </div>
      {requestFull && !granted && (
        <p className="work-warning">
          {t(
            "发送时还需确认完全授权。本对话可直接修改文件、运行命令并操作已授权的应用。",
            "Full access must be confirmed when sending. This thread can modify files, run commands and control permitted apps.",
          )}
        </p>
      )}
      {previewOnly && (
        <p>
          {t(
            "Enter 停止本轮并调整。⌘ / Ctrl + Enter 排队。已执行的操作会保留。",
            "Enter stops this turn and steers. ⌘ / Ctrl + Enter queues. Existing changes are kept.",
          )}
        </p>
      )}
      {!sizeOK && (
        <p role="alert">
          {t(
            "选中的原文请控制在 12 份、共 1 MiB 内。",
            "Select at most 12 excerpts totaling 1 MiB.",
          )}
        </p>
      )}
      {!inScope && (
        <p role="alert">
          {t(
            "已切换空间，请移除其他空间的材料或返回原空间。",
            "Remove sources from another space or switch back.",
          )}
        </p>
      )}
      {!goalOK && goalSize > 8000 && (
        <p role="alert">
          {t(
            "工作目标请控制在 8,000 字以内。",
            "Keep the goal within 8,000 characters.",
          )}
        </p>
      )}
      {!contextSource && contextSize > 64000 && (
        <p role="alert">
          {t(
            "参考资料请精简到 64,000 字以内。",
            "Reduce reference text to 64,000 characters or less.",
          )}
        </p>
      )}
      {error && (
        <p role="alert">
          {error}
          {!model?.model && (
            <button onClick={configure}>
              {t("配置模型", "Configure model")}
            </button>
          )}
        </p>
      )}
      {work.access?.error && granted && (
        <p role="alert">
          {work.access.error}
          <button onClick={() => void work.access.check()}>
            {t("重新检查", "Check again")}
          </button>
        </p>
      )}

      {dialog === "tools" && (
        <WorkDialog title={addLabel} close={close}>
          <div className="work-buttons work-tools">
            <button
              onClick={() => {
                close();
                void pick();
              }}
              disabled={locked || files.length >= 5}
              title={t(
                "最多 5 个 UTF-8 文件，单个不超过 256 KB",
                "Up to 5 UTF-8 files, 256 KB each",
              )}
            >
              <Paperclip size={15} />
              {t("本机文件", "Files")}
            </button>
            {sources && (
              <button
                disabled={locked}
                onClick={() => {
                  close();
                  setPicker(true);
                }}
              >
                <BookOpen size={15} />
                {t("空间文档", "Documents")}
              </button>
            )}
            {!showText && (
              <button
                disabled={locked}
                onClick={() => {
                  close();
                  setShowText(true);
                }}
              >
                <Clipboard size={15} />
                {t("粘贴资料", "Paste text")}
              </button>
            )}
            <button
              aria-pressed={web}
              disabled={locked}
              onClick={() => change({ web: !web })}
            >
              <Globe2 size={15} />
              {t("读取链接", "Read links")}
              {web && <Check size={13} />}
            </button>
          </div>
          {web && (
            <p>
              {t(
                "请把公开网页地址写在工作目标中。读取时会访问这些网站。",
                "Include public URLs in your goal. These websites will be contacted.",
              )}
            </p>
          )}
          {!!files.length && (
            <p>
              {t(
                "支持 UTF-8 的 MD、TXT、CSV。长文先读片段，按需检索全文。",
                "UTF-8 MD, TXT or CSV. The model can search beyond the opening excerpts.",
              )}
            </p>
          )}
          <div className="work-research">
            {sources && (
              <label title={sources.name}>
                <input
                  type="checkbox"
                  checked={!!space}
                  disabled={locked}
                  onChange={(e) => {
                    setSpace(e.target.checked ? sources.root : undefined);
                    setSemantic(false);
                    setDeep(false);
                  }}
                />
                {t("检索当前空间", "Search this space")}
              </label>
            )}

            {!!space && (
              <label>
                <input
                  type="checkbox"
                  checked={deep}
                  disabled={locked}
                  onChange={(e) => setDeep(e.target.checked)}
                />
                {t("深度查证", "Deep search")}
              </label>
            )}
            {space && sources?.services && (
              <label>
                <input
                  type="checkbox"
                  checked={semantic}
                  disabled={locked}
                  onChange={(e) => setSemantic(e.target.checked)}
                />
                {t("沿用空间检索服务", "Use space search services")}
              </label>
            )}
            <label>
              <input
                type="checkbox"
                checked={review}
                disabled={locked}
                onChange={(e) => setReview(e.target.checked)}
              />
              {t("独立复核", "Independent review")}
            </label>
          </div>
          {space && (
            <p>
              {t("仅本次工作可检索", "For this run only, search")}「
              {sources?.name}」
              {t(
                "，命中片段会发送至所选模型。",
                " and send matching excerpts to the selected model.",
              )}
            </p>
          )}

          {space && deep && (
            <p>
              {t(
                "沿问题编号、名称等线索再查最多两轮。",
                "Follow names and identifiers for up to two extra rounds.",
              )}{" "}
              {services?.rerank
                ? t(
                    "将问题与候选原文分轮发给下方重排服务做证据评分，可能增加用量。",
                    "Questions and candidate text will be sent to the reranker below in multiple rounds, which may incur extra charges.",
                  )
                : t(
                    "未启用重排服务时，仅沿本地词项扩展查找。",
                    "Without a reranker, expansion uses local terms only.",
                  )}
            </p>
          )}
          {services && (
            <p>
              {t(
                "按空间规则最多检索 12 条线索，可能产生额外用量。",
                "Up to 12 queries using space settings. Extra usage may apply.",
              )}
              {services.embedding && (
                <>
                  {" "}
                  {t(
                    "查询词发送至向量服务",
                    "Queries to embedding service",
                  )}{" "}
                  {services.embeddingModel} · {services.embedding}
                </>
              )}
              {services.rerank && (
                <>
                  {" "}
                  {t(
                    "查询词与候选片段发送至重排服务",
                    "Queries and candidate excerpts to reranker",
                  )}{" "}
                  {services.rerankModel} · {services.rerank}
                </>
              )}
            </p>
          )}
          {review && (
            <p>
              {t(
                "由同一模型分别核对事实和反例，另用至多 2 次复核请求。",
                "The same model reviews facts and counterexamples in up to two separate requests.",
              )}
            </p>
          )}

          <div className="work-buttons work-end">
            <button className="work-primary" onClick={close}>
              {t("完成", "Done")}
            </button>
          </div>
        </WorkDialog>
      )}
      {dialog === "permissions" && (
        <WorkDialog
          title={t("本次权限", "Permissions")}
          close={close}
          busy={work.access.revoking}
        >
          <div className="work-grant-options">
            <button
              type="button"
              aria-pressed={local}
              disabled={locked || !!selectedSkill}
              onClick={async () => {
                if (granted && !(await work.access.revoke(id))) return;
                if (!mounted.current) return;
                setAuto([]);
                setRequestFull(false);
                setDeep(false);
                setReview(false);
                setSemantic(false);
                setSpace(undefined);
                change({ builtInOnly: true, web: false, readOnly: true });
                close();
              }}
            >
              <Monitor size={16} />
              <span>
                <strong>{t("仅本机查询", "Local queries only")}</strong>
                <small>
                  {t(
                    "只读取磁盘容量和电池健康度。其他请求留在草稿中，不联系模型或网站。",
                    "Check disk space and battery health. Other requests stay in your draft, with no model or web traffic.",
                  )}
                </small>
              </span>
            </button>
            {selectedSkill && (
              <p>
                {t(
                  "此技能不操作电脑。移除技能后可使用完全授权。",
                  "This skill does not control the computer. Remove it to use full access.",
                )}
              </p>
            )}
            {(["read", "ask", "computer", "full"] as const)
              .filter(
                (k) =>
                  !selectedSkill ||
                  (k === "read" && !needsReview) ||
                  (k === "ask" && !selectedSkill.readOnly) ||
                  (k === "full" && !!allowedOutputs.length),
              )
              .map((k) => {
                const { Icon, label, help } = options[k];
                return (
                  <button
                    key={k}
                    disabled={
                      locked ||
                      (k === "computer" && work.access.supported === false)
                    }
                    aria-pressed={k === permission}
                    aria-label={label}
                    onClick={() => void permissions(k)}
                  >
                    <Icon size={17} />
                    <span>
                      {label}
                      <small>
                        {k === "computer" && work.access.supported === false
                          ? t(
                              "完全授权目前仅支持 macOS。",
                              "Full access currently requires macOS.",
                            )
                          : help}
                      </small>
                    </span>
                    {k === permission && <Check size={16} />}
                  </button>
                );
              })}
          </div>
          {full && (
            <div className="work-checks">
              {allowedOutputs.map((kind) => (
                <label key={kind}>
                  <input
                    type="checkbox"
                    checked={auto.includes(kind)}
                    disabled={locked}
                    onChange={(e) =>
                      setAuto(
                        e.target.checked
                          ? [...auto, kind]
                          : auto.filter((it) => it !== kind),
                      )
                    }
                  />
                  {kindLabel(kind)}
                </label>
              ))}
            </div>
          )}

          <p>
            {t(
              "完全授权需在发送时确认。只对本机这条对话生效，锁屏、退出或撤销后失效。系统授权和登录仍由你处理。",
              "Full access requires confirmation on send and ends on lock, quit or revocation. System permissions and sign-in remain yours.",
            )}
          </p>
          {work.access.system && (
            <p className="work-system">{work.access.system}</p>
          )}
          {work.access.error && <p role="alert">{work.access.error}</p>}
          <div className="work-buttons work-end">
            <button onClick={() => void work.access.check()}>
              {t("重新检查", "Check again")}
            </button>
            {granted && (
              <button onClick={() => void permissions("ask")} disabled={locked}>
                {t("收回授权", "Revoke access")}
              </button>
            )}
            <button className="work-primary" disabled={locked} onClick={close}>
              {t("完成", "Done")}
            </button>
          </div>
        </WorkDialog>
      )}
      {dialog === "model" && (
        <WorkDialog
          title={t("本次模型", "Model for this turn")}
          close={close}
          busy={!!pending}
        >
          <p>
            {t(
              "磁盘容量等本机直查无需模型。其他工作可能将目标、对话上下文、所选资料和工具返回内容发给默认问答模型。",
              "Disk capacity queries work locally. Other requests may send goals, conversation context, selected materials and tool results to the default chat model.",
            )}
          </p>
          {model?.model ? (
            <>
              <strong>{model.model}</strong>
              <p>
                {model.name} {model.address}
              </p>
              <div className="work-buttons">
                <button disabled={locked} onClick={() => void probeModel()}>
                  <BadgeCheck size={15} />
                  {pending === "probe"
                    ? t("检测中…", "Checking…")
                    : t("检测工具调用", "Check tools")}
                </button>
                <button
                  disabled={locked}
                  onClick={() => {
                    close();
                    configure();
                  }}
                >
                  {t("模型设置", "Model settings")}
                </button>
              </div>
              <p>
                {t(
                  "检测最多发起 2 次模型请求，可能消耗额度。只发送随机校验值，不含文档。",
                  "The check may use up to two billable requests with a random test value. No documents are sent.",
                )}
              </p>
              {probe && <p role="status">{probe}</p>}
            </>
          ) : (
            <div className="work-buttons">
              <p>{t("先设置默认问答模型", "Set a default chat model first")}</p>
              <button
                disabled={locked}
                className="work-secondary"
                onClick={() => {
                  close();
                  configure();
                }}
              >
                {t("配置模型", "Configure model")}
              </button>
            </div>
          )}

          {error && <p role="alert">{error}</p>}
        </WorkDialog>
      )}
      {picker && sources && (
        <SourcePicker
          sources={sources}
          close={() => setPicker(false)}
          add={(attachment) => {
            if (!context) {
              change({
                context: attachment.text,
                label: attachment.label,
                contextSource: attachment,
              });
              setShowText(true);
            } else {
              change({
                references: mergePassages(references, [
                  { attachment, checked: true },
                ]),
              });
            }
            setPicker(false);
          }}
        />
      )}
    </div>
  );
}
