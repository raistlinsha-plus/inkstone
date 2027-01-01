import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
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
  errorMessage,
  type WorkController,
  type WorkDraft,
} from "./useWork";
import WorkDialog from "./WorkDialog";
import "./research.css";
import { mergePassages } from "./research";

export interface Sources {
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

type Permission = "ask" | "full" | "read";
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
  const [draft, setDraft] = useState(work.draft.current);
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
      ? { space, attachments, review, services }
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
    setAuto([]);
    setSpace(undefined);
    setReview(false);
    setSemantic(false);
  }, [
    model?.address,
    model?.model,
    sources?.root,
    sources?.services?.embedding,
    sources?.services?.embeddingModel,
    sources?.services?.rerank,
    sources?.services?.rerankModel,
  ]);
  const locked = !!pending || work.starting;
  const full = auto.length > 0;
  const permission: Permission = readOnly ? "read" : full ? "full" : "ask";
  const goalOK = !!goal.trim() && goal.length <= 8000;
  const ready =
    goalOK &&
    (contextSource || context.length <= 64000) &&
    sizeOK &&
    inScope &&
    files.length <= 5 &&
    !locked &&
    !!model?.model;
  function change(value: Partial<WorkDraft>) {
    if (!mounted.current) return;
    const updated = { ...draft, ...value };
    work.draft.current = updated;
    setDraft(updated);
    setError("");
  }
  function permissions(value: Permission) {
    change({ readOnly: value === "read" });
    setAuto(value === "full" ? [...types] : []);
  }
  async function start() {
    if (!ready || !model) return;
    work.setStarting(true);
    setError("");
    try {
      const run = await workApi.create({
        destination: modelChoice(model),
        goal: goal.trim(),
        context: contextSource ? "" : context,
        ...(research && { research }),
        files: files.map((file) => file.id),
        web,
        readOnly,
        full,
        auto,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      work.accept(run);
      work.replace(blankDraft());
      work.select(run.id);
    } catch (e) {
      setError(errorMessage(e));
      setAuto([]);
    } finally {
      work.setStarting(false);
    }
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
  return (
    <div className="work-compose">
      <h1>{t("要我帮你完成什么？", "What would you like to get done?")}</h1>
      <p>
        {t(
          "说明目标和交付方式。可整理资料、创建任务与日程，或把文字填入指定窗口。",
          "Describe your goal. I can compare sources, add tasks and events, or fill a window you select.",
        )}
      </p>
      <div className="work-box">
        <textarea
          autoFocus
          disabled={locked}
          value={goal}
          aria-label={t("工作目标", "Work goal")}
          rows={4}
          placeholder={t(
            "例如，核对这两份会议纪要，整理变更并创建待办…",
            "Compare these meeting notes and create tasks for the changes…",
          )}
          onChange={(e) => change({ goal: e.target.value })}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              (e.metaKey || e.ctrlKey) &&
              !isImeEvent(e.nativeEvent) &&
              !e.repeat
            ) {
              e.preventDefault();
              void start();
            }
          }}
        />
        {goal.length > 7400 && <p aria-live="polite">{goal.length} / 8000</p>}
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
                {context.length}
                {!contextSource && " / 64000"}
              </small>
              <button
                disabled={locked}
                aria-label={t("移除资料", "Remove reference text")}
                onClick={() => {
                  change({ context: "", label: "", contextSource: undefined });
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
                      t("…（仅预览前 4000 字）", "… (4,000 character preview)")}
                  </p>
                </details>
                <button
                  aria-label={t("移除", "Remove") + " " + a.label}
                  disabled={locked}
                  onClick={() =>
                    change({ references: references.filter((_, j) => j !== i) })
                  }
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="work-buttons work-tools">
          <button
            onClick={() => void pick()}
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
            <button disabled={locked} onClick={() => setPicker(true)}>
              <BookOpen size={15} />
              {t("空间文档", "Documents")}
            </button>
          )}
          {!showText && (
            <button disabled={locked} onClick={() => setShowText(true)}>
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
          <button
            className="work-primary"
            disabled={!ready}
            onClick={() => void start()}
            title={t("开始工作 · ⌘ / Ctrl + Enter", "Start · ⌘ / Ctrl + Enter")}
          >
            {work.starting
              ? t("正在创建…", "Starting…")
              : readOnly
                ? t("只读核对", "Review")
                : t("开始工作", "Start work")}
            <ArrowUp size={15} />
          </button>
        </div>
      </div>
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
              }}
            />
            {t("检索当前空间", "Search this space")}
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
          {t("仅本次工作可检索", "For this run only, search")}「{sources?.name}
          」
          {t(
            "，命中片段会发送至所选模型。",
            " and send matching excerpts to the selected model.",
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
              {t("查询词发送至向量服务", "Queries to embedding service")}{" "}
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
      {!goalOK && goal.length > 8000 && (
        <p role="alert">
          {t(
            "工作目标请控制在 8,000 字以内。",
            "Keep the goal within 8,000 characters.",
          )}
        </p>
      )}
      {!contextSource && context.length > 64000 && (
        <p role="alert">
          {t(
            "参考资料请精简到 64,000 字以内。",
            "Reduce reference text to 64,000 characters or less.",
          )}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <section className="work-access">
        <div className="work-buttons">
          <strong>
            <ShieldCheck size={16} />
            {t("本次权限", "Permissions")}
          </strong>
          <div
            className="work-choice"
            role="group"
            aria-label={t("本次权限", "Permissions")}
          >
            {(["read", "ask", "full"] as const).map((mode, i) => (
              <button
                key={mode}
                disabled={locked}
                aria-pressed={mode === permission}
                onClick={() => permissions(mode)}
              >
                {
                  [
                    t("仅分析", "Analyze only"),
                    t("确认后执行", "Review first"),
                    t("授权自动执行", "Allow automation"),
                  ][i]
                }
              </button>
            ))}
          </div>
        </div>
        {full && (
          <div className="work-checks">
            {types.map((kind) => (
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
          {readOnly
            ? t(
                "仅分析资料，返回结论和依据。",
                "Only analyze sources and return findings.",
              )
            : full
              ? t(
                  "仅限本次工作。授权后可自动执行勾选的操作，不逐项询问。保存位置和窗口仍由你选择，系统权限另行申请。可随时撤回，已完成的操作会保留。",
                  "For this run only. After confirmation, checked actions may run automatically. Choose save destinations and windows yourself. System permissions are separate. You can revoke access at any time. Completed changes remain.",
                )
              : t(
                  "写入前可逐项预览和修改，确认后才执行。电脑操作需另选窗口。",
                  "Review and edit changes before applying them. Desktop actions require a separate window selection.",
                )}
        </p>
      </section>
      {model?.model ? (
        <details className="work-model">
          <summary>
            <ChevronRight size={14} />
            {t(
              "目标和所附资料可能发送至",
              "Goal and sources may be sent to",
            )}{" "}
            <b>{model.model}</b>
          </summary>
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
            <button disabled={locked} onClick={configure}>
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
        </details>
      ) : (
        <div className="work-buttons">
          <p>{t("先设置默认问答模型", "Set a default chat model first")}</p>
          <button
            disabled={locked}
            className="work-secondary"
            onClick={configure}
          >
            {t("配置模型", "Configure model")}
          </button>
        </div>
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
