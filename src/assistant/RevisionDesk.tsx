import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  FilePlus2,
  History,
  PenLine,
  Send,
  Square,
  X,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t, systemMessage } from "../i18n";
import { imeBoundary, isImeEvent } from "../platform/ime";
import type { RevisionProvider } from "./AnswerFollowup";
import {
  changedPassages,
  charCount,
  constraintWarning,
  detectRequirements,
  lockedLines,
  newDraft,
  nextVersion,
  openRevisions,
  revisionInstructions,
  RevisionWriter,
  type RevisionDraft,
  type RevisionTarget,
  type StoredDraft,
} from "./revisionDraft";
import { checkDraftSources, citationIds, plainBody, EvidencePicker, type DraftSource } from "./DraftEvidence";
import "./revision-desk.css";

interface Props {
  question: string;
  text: string;
  target: RevisionTarget;
  provider?: RevisionProvider;
  disabled: boolean;
  evidence?: DraftSource[];
  onSave: (text: string, selected?: number[]) => void;
  onInsert?: (text: string, selected?: number[]) => void;
  onIllustrate?: (text: string) => void;
}

export default function RevisionDesk(props: Props) {
  const [stored, setStored] = useState<StoredDraft>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const loadingLock = useRef(false);
  async function open() {
    if (loadingLock.current) return;
    loadingLock.current = true;
    setLoading(true);
    setError("");
    try {
      const data = await invoke<StoredDraft>("assistant_load_revision", {
        target: props.target,
      });
      if (!data || !Number.isInteger(data.revision))
        throw Error(t("无法打开本机改稿。", "Could not open the local draft."));
      setStored(data);
    } catch (e) {
      setError(systemMessage(String(e)));
    } finally {
      loadingLock.current = false;
      setLoading(false);
    }
  }
  async function begin(text: string, selection: number[], origin: number[]) {
    if (loadingLock.current || !stored) return;
    loadingLock.current = true;
    setLoading(true);
    setError("");
    try {
      const draft = {...newDraft(text, props.question), evidence: selection, origin};
      await checkDraftSources(props.evidence!.filter(item=>selection.includes(item.number)));
      const revision = await invoke<number>("assistant_save_revision", {target: props.target, expectedRevision: stored.revision, draft});
      setStored({revision, draft});
    } catch (e) { setError(systemMessage(String(e))); }
    finally { setLoading(false); loadingLock.current = false; }
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="organize-answer revise-answer"
        disabled={loading || props.disabled}
        onClick={open}
        aria-haspopup="dialog"
      >
        <PenLine size={15} aria-hidden="true" />
        {loading
          ? t("打开中…", "Opening…")
          : props.evidence ? t("基于回答起草","Draft from answer") : t("继续改这版", "Continue editing")}
      </button>
      {error && !stored && (
        <span role="alert" className="revision-launch-error">
          {error}
        </span>
      )}
      {stored &&
        createPortal(
          props.evidence && !stored.draft ? <EvidencePicker text={props.text} sources={props.evidence}
            saving={loading} error={error} close={()=>{if (!loadingLock.current) setStored(undefined);}} begin={(text,selection,origin)=>void begin(text,selection,origin)}/> :
          <Editor
            {...props}
            stored={stored}
            trigger={trigger.current ?? undefined}
            close={() => setStored(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

function Difference({ before, after }: { before: string; after: string }) {
  const changes = changedPassages(before, after);
  return (
    <div
      className="revision-diffs"
      tabIndex={0}
      role="region"
      aria-label={t("变化的段落", "Changed paragraphs")}
    >
      {!changes.length && (
        <p>{t("两版正文相同。", "No changes to the text.")}</p>
      )}
      {changes.map(({ before: prior, after: next }, i) => (
        <div key={i}>
          {prior && (
            <div className="revision-before">
              <b>{t("原文", "Before")}</b>
              <pre>{prior}</pre>
            </div>
          )}
          {next && (
            <div className="revision-after">
              <b>{t("修改后", "After")}</b>
              <pre>{next}</pre>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Editor({
  question,
  text,
  target,
  provider,
  stored,
  evidence,
  close,
  trigger,
  onSave,
  onInsert,
  onIllustrate,
}: Props & { stored: StoredDraft; trigger?: HTMLElement; close: () => void }) {
  const [writer] = useState(() => new RevisionWriter(target, stored.revision));
  const [d, setDraft] = useState(
    () => stored.draft ?? newDraft(text, question),
  );
  const latest = useRef(d);
  const edit = useRef<HTMLTextAreaElement>(null);
  const suggested = useRef<HTMLTextAreaElement>(null);
  const instruction = useRef<HTMLTextAreaElement>(null);
  const settings = useRef<HTMLDetailsElement>(null);
  const [notice, announce] = useState(
    stored.draft ? t("已恢复本机改稿", "Local draft restored") : "",
  );
  const [error, fail] = useState("");
  const [saveError, failSave] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showLeft, setLeft] = useState(false);
  const [closing, setClosing] = useState(false);
  const [diff, setDiff] = useState(false);
  const [history, setHistory] = useState<number>();
  const [discardLocal, setDiscard] = useState(false);
  const [stopPrompt, setStopPrompt] = useState(false);
  const overrides = d.overrides ?? { audience: false, limit: false };
  const run = useRef("");
  const exiting = useRef(false);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const last = d.versions.at(-1)!;
  const prior = d.versions.find((v) => v.number === history);
  const original = d.text !== last.text ? last : d.versions.at(-2);
  const proposal = d.proposal;
  const inferred = detectRequirements(d.instruction);
  const fields = {
    audience:
      (!proposal && !overrides.audience && inferred.audience) || d.audience,
    limit: (!proposal && !overrides.limit && inferred.limit) || d.limit,
  };
  const prepared = { ...d, ...fields };
  const stale = !!proposal && proposal.base !== d.text;
  const warning = constraintWarning(prepared, proposal?.text);
  const locked = lockedLines(d.locked);
  // Older drafts did not preserve which passages the author selected.
  // Preserve their local edits, but never present detached sources as verified.
  const legacy = !!evidence && !d.origin?.length;
  const grounded = !legacy && !!d.evidence?.length;
  const selected = grounded ? (evidence ?? []).filter(item=>d.evidence?.includes(item.number)) : [];
  const invalidRefs = (value: string) => {
    if (!grounded) return false;
    const ids = citationIds(value);
    return ids.length !== selected.length || ids.some((id, i) => id !== i + 1);
  };
  const brokenMapping = grounded && (selected.length !== d.evidence?.length || selected.some(item=>item.flagged));
  const context = selected.map(({number, source, excerpt}, i)=>`[${i+1}] ${source.title || source.path} · ${t("原回答","Original")} [${number}]\n${excerpt}`).join("\n\n");
  // Only the document-local numbering is relevant to the model. The original
  // answer numbers stay in the review panel so users can trace the source.
  const excerpts = selected.map(({source, excerpt}, i) =>
    `[${i + 1}] ${source.title || source.path}\n${excerpt}`
  ).join("\n\n");
  const passage = excerpts ? JSON.stringify({draft: d.text, verifiedExcerpts: excerpts}) : legacy ? plainBody(d.text) : d.text;
  const tooLong = Array.from(passage).length > 12000;
  const invalid =
    !d.instruction.trim() ||
    !d.text.trim() ||
    tooLong ||
    brokenMapping || invalidRefs(d.text) ||
    !provider ||
    !!warning;
  const heading = evidence ? t("基于回答起草","Draft from answer") : t("继续改这版", "Continue editing");
  function update(patch: Partial<RevisionDraft>) {
    if (exiting.current || !mounted.current) return;
    const next = { ...latest.current, ...patch };
    latest.current = next;
    writer.queue(next);
    setDraft(next);
    setSaving(true);
    announce("");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flush().catch(() => {});
    }, 140);
  }
  async function flush() {
    clearTimeout(timer.current);
    try {
      await writer.flush();
      if (mounted.current) {
        failSave("");
        setSaving(false);
      }
    } catch (e) {
      if (mounted.current) {
        failSave(systemMessage(String(e)));
        setSaving(false);
      }
      throw e;
    }
  }
  function stop() {
    const requestId = run.current;
    if (!requestId) return;
    run.current = "";
    setBusy(false);
    setStopPrompt(false);
    void invoke("assistant_cancel_revision", { requestId }).catch(() =>
      fail(
        t(
          "已忽略返回结果，服务可能仍在处理。",
          "Result ignored. The service may still be processing the request.",
        ),
      ),
    );
    announce(
      t("已停止，手稿和要求已保留。", "Stopped. Draft and instructions kept."),
    );
  }
  useEffect(() => {
    mounted.current = true;
    const checkpoint = async () => {
      if (run.current)
        throw Error(
          t(
            "请先停止改稿或等待结果，再退出。",
            "Stop the revision or wait for the result before quitting.",
          ),
        );
      await flush();
    };
    openRevisions.add(checkpoint);
    return () => {
      mounted.current = false;
      openRevisions.delete(checkpoint);
      clearTimeout(timer.current);
      void writer.flush().catch(() => {});
      if (run.current) {
        void invoke("assistant_cancel_revision", {
          requestId: run.current,
        }).catch(() => {});
        run.current = "";
      }
    };
  }, [writer]);
  async function leave(after?: (text: string) => void) {
    if (run.current) {
      setStopPrompt(true);
      return;
    }
    if (exiting.current) return;
    exiting.current = true;
    setClosing(true);
    try {
      await flush();
      close();
      after?.(latest.current.text);
    } catch {
      exiting.current = false;
      setClosing(false);
      setDiscard(true);
    }
  }
  const [detached, detach] = useState(false);
  async function transfer(after: Props["onSave"]) {
    if (!evidence) return leave(after);
    if (!grounded || detached) {
      return leave(text => after(plainBody(text)));
    }
    if (exiting.current || run.current || closing) return;
    setClosing(true);
    try {
      if (brokenMapping || invalidRefs(d.text)) throw Error(t("引用编号已不匹配。", "Citation numbers no longer match."));
      await checkDraftSources(selected);
    } catch (e) {
      setClosing(false);
      fail(systemMessage(String(e)) + " " + t("再次操作将只转存正文，不附引文。", "Try again to transfer plain text without citations."));
      detach(true);
      return;
    }
    await leave(text => after(text, d.evidence));
  }
  function escape() {
    if (stopPrompt) {
      setStopPrompt(false);
      return;
    }
    if (discardLocal) {
      setDiscard(false);
      return;
    }
    if (diff) {
      setDiff(false);
      return;
    }
    if (prior) {
      setHistory(undefined);
      return;
    }
    if (settings.current?.open) {
      settings.current.open = false;
      return;
    }
    if (showLeft) {
      setLeft(false);
      return;
    }
    void leave();
  }
  async function generate() {
    if (run.current || invalid || exiting.current || proposal || !provider)
      return;
    const requestId = crypto.randomUUID();
    run.current = requestId;
    setBusy(true);
    fail("");
    setDiff(false);
    setLeft(false);
    // This state also survives an abrupt shutdown. Reopening never repeats a request.
    update({ interrupted: true });
    try {
      await flush();
      if (run.current !== requestId) return;
      if (grounded) await checkDraftSources(selected);
      if (run.current !== requestId) return;
      const result = await invoke<string>("assistant_revise_passage", {
        passage,
        instruction: (grounded ? t("只改写 draft，依据 verifiedExcerpts 核实事实。未给出的事项保持未说明。保留原有引文与事实的对应关系，使用段首的稿件编号。","Rewrite draft only. Ground facts in verifiedExcerpts and preserve uncertainty. Retain each claim’s draft citation number at the start of its excerpt.") + "\n" : "") + revisionInstructions(prepared),
        maxChars: fields.limit ? Number(fields.limit) : null,
        ...provider,
        requestId,
      });
      if (run.current !== requestId) return;
      if (!result?.trim())
        throw Error(
          t("没有收到可核对的稿件。", "No reviewable draft was returned."),
        );
      if (grounded) await checkDraftSources(selected);
      if (run.current !== requestId) return;
      update({
        ...fields,
        overrides: { audience: false, limit: false },
        proposal: { base: d.text, text: result, request: d.instruction },
        interrupted: false,
      });
      announce(
        t(
          "新稿已就绪，请核对后采用。",
          "Suggestion ready. Review before you accept.",
        ),
      );
      requestAnimationFrame(() => suggested.current?.focus());
    } catch (e) {
      if (run.current === requestId) fail(systemMessage(String(e)));
    } finally {
      if (run.current === requestId) {
        run.current = "";
        setBusy(false);
        setStopPrompt(false);
      }
    }
  }
  function accept(value: string, label: string, restore = false) {
    if (exiting.current || run.current) return;
    const next = nextVersion(d, value, label);
    if (!restore) {
      next.overrides = { audience: false, limit: false };
      next.instruction = "";
      next.interrupted = false;
    }
    setHistory(undefined);
    setDiff(false);
    setLeft(false);
    fail("");
    update(next);
    const n = next.versions.at(-1)!.number;
    announce(
      t(
        "已采用第 " + n + " 版 · " + charCount(value) + " 字",
        "Version " + n + " accepted · " + charCount(value) + " characters",
      ),
    );
    requestAnimationFrame(() => instruction.current?.focus());
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      announce(t("已复制正文", "Text copied"));
    } catch {
      fail(
        t(
          "复制失败，请手动选取正文。",
          "Copy failed. Select the text to copy manually.",
        ),
      );
    }
  }
  const secondary = proposal || prior;
  const compareTo = proposal?.text ?? prior?.text ?? d.text;
  const compareFrom =
    proposal?.base ?? (prior ? d.text : (original?.text ?? d.text));
  const badge = [
    fields.audience,
    fields.limit &&
      t(fields.limit + " 字以内", fields.limit + " characters max"),
    locked.length
      ? t("逐字保留 " + locked.length + " 项", locked.length + " verbatim")
      : null,
    d.notes.trim() ? t("已设要求", "Notes set") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <ModalDialog
      className="revision-desk"
      label={heading}
      returnFocus={trigger}
      onClose={() => void leave()}
      onEscape={escape}
      busy={closing}
      dismissOnBackdrop={false}
    >
      <div className="revision-inner" {...imeBoundary}>
        <header className="revision-toolbar">
          <h2>
            <PenLine size={18} aria-hidden="true" />
            {heading}
          </h2>
          <span className="revision-status" role="status" aria-live="polite">
            {notice ||
              (saving
                ? t("正在保存…", "Saving…")
                : saveError
                  ? t("未保存", "Not saved")
                  : t("本机草稿", "Local draft"))}
          </span>
          <button
            type="button"
            className="revision-close"
            disabled={closing}
            onClick={() => void leave()}
            aria-label={t("返回对话", "Back to chat")}
          >
            <X size={18} />
          </button>
        </header>
        <div className="revision-tabs">
          <button aria-pressed={showLeft} onClick={() => setLeft(true)}>
            {secondary
              ? t("当前稿", "Current draft")
              : t("对话", "Conversation")}
          </button>
          <button aria-pressed={!showLeft} onClick={() => setLeft(false)}>
            {proposal
              ? t("修改建议", "Suggestion")
              : prior
                ? t("历史版本", "Earlier version")
                : t("稿件", "Draft")}
          </button>
        </div>
        <div
          className="revision-grid"
          data-side={showLeft ? "left" : "right"}
          data-review={!!secondary}
        >
          <aside className="revision-context">
            <div className="revision-row">
              <strong>
                {secondary
                  ? t("当前稿", "Current draft")
                  : t("本轮对话", "Conversation")}
              </strong>
              {secondary && (
                <small>
                  {t("第 " + last.number + " 版", "Version " + last.number)}
                </small>
              )}
            </div>
            {secondary ? (
              <>
                <pre>{d.text}</pre>
                {stale && (
                  <details>
                    <summary>
                      {t("查看发送时的版本", "View submitted draft")}
                    </summary>
                    <pre>{proposal?.base}</pre>
                  </details>
                )}
              </>
            ) : (
              <>
                <p className="revision-question">{question}</p>
                {evidence && !grounded && <p className="revision-note">{legacy
                  ? t("旧稿缺少段落与引文的对应记录。保留手改，改稿和转存仅使用正文。","This older draft lacks citation links. Edits are preserved. Only plain text will be revised or transferred.")
                  : t("普通草稿，未附来源。","Plain draft without citations.")}</p>}
                {context && <details open><summary>{t("本稿采用的原句","Source excerpts for this draft")}</summary><pre>{context}</pre></details>}
                <pre>{text}</pre>
                {d.versions.length > 1 && (
                  <div className="revision-log">
                    <strong>{t("已采用的修改", "Accepted changes")}</strong>
                    {d.versions
                      .slice(1)
                      .reverse()
                      .map((v) => (
                        <p key={v.number}>
                          {t(
                            "第 " + v.number + " 版 · ",
                            "v" + v.number + " · ",
                          )}
                          {v.label}
                        </p>
                      ))}
                  </div>
                )}
              </>
            )}
          </aside>
          <main className="revision-main">
            <div className="revision-row">
              <strong>
                {proposal
                  ? t("修改建议", "Suggestion")
                  : prior
                    ? t("历史版本", "Earlier version")
                    : t(
                        "当前稿 · 第 " + last.number + " 版",
                        "Draft · Version " + last.number,
                      )}
              </strong>
              {!proposal && (
                <label
                  className="revision-history"
                  title={t("保留最近 20 版", "Last 20 versions kept")}
                >
                  <History size={15} aria-hidden="true" />
                  <select
                    disabled={busy || closing}
                    aria-label={t("查看历史版本", "Review version history")}
                    value={history ?? ""}
                    onChange={(e) => {
                      setHistory(+e.target.value || undefined);
                      setDiff(false);
                    }}
                  >
                    <option value="">{t("历史版本", "History")}</option>
                    {[...d.versions].reverse().map((v) => (
                      <option key={v.number} value={v.number}>
                        {t("第 " + v.number + " 版", "Version " + v.number)} ·{" "}
                        {v.label.slice(0, 25)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(secondary || original) && (
                <button
                  className="revision-link"
                  aria-pressed={diff}
                  onClick={() => setDiff(!diff)}
                >
                  {diff
                    ? t("查看全文", "Full text")
                    : t("只看变化", "Show changes")}
                </button>
              )}
            </div>
            {diff ? (
              <Difference before={compareFrom} after={compareTo} />
            ) : prior ? (
              <pre className="revision-prev" tabIndex={0}>
                {prior.text}
              </pre>
            ) : (
              <textarea
                className="revision-paper"
                key={proposal ? "suggestion" : "manual"}
                ref={proposal ? suggested : edit}
                aria-label={
                  proposal
                    ? t("修改建议，可编辑", "Edit suggestion")
                    : t("当前稿，可编辑", "Edit current draft")
                }
                data-autofocus={proposal ? "" : undefined}
                spellCheck={false}
                readOnly={closing}
                value={proposal?.text ?? d.text}
                maxLength={24000}
                onChange={(e) =>
                  proposal
                    ? update({
                        proposal: { ...proposal, text: e.target.value },
                      })
                    : update({ text: e.target.value })
                }
              />
            )}
            <div className="revision-row revision-count">
              <small>
                {t(
                  charCount(compareTo) + " 字",
                  charCount(compareTo) + " characters",
                )}
                {!secondary &&
                  d.text !== last.text &&
                  t(" · 有手改", " · Manually edited")}
              </small>
              {secondary ? (
                <button
                  className="revision-link"
                  onClick={() => void copy(compareTo)}
                >
                  <Copy size={14} />
                  {t("复制这版", "Copy this version")}
                </button>
              ) : (
                d.text !== last.text && (
                  <button
                    className="revision-link"
                    disabled={!d.text.trim() || busy || closing}
                    onClick={() => accept(d.text, "", true)}
                  >
                    <Check size={14} />
                    {t("保存手改为新版", "Keep manual changes as a version")}
                  </button>
                )
              )}
            </div>
            {!prior && (
              <details ref={settings} className="revision-settings">
                <summary>
                  {t("写作要求", "Requirements")}
                  <span>
                    {badge ||
                      t(
                        "读者、字数、必留原句",
                        "Audience, length, required phrases",
                      )}
                  </span>
                </summary>
                <fieldset disabled={busy || closing}>
                  <label>
                    {t("写给谁", "Audience")}
                    <input
                      value={fields.audience}
                      maxLength={160}
                      placeholder={t("例如客户", "For example, clients")}
                      onChange={(e) => {
                        update({
                          audience: e.target.value,
                          overrides: { ...overrides, audience: true },
                        });
                      }}
                    />
                  </label>
                  <label>
                    {t("字数上限", "Character limit")}
                    <input
                      inputMode="numeric"
                      maxLength={5}
                      value={fields.limit}
                      placeholder={t("不限", "No limit")}
                      onChange={(e) => {
                        update({
                          limit: e.target.value,
                          overrides: { ...overrides, limit: true },
                        });
                      }}
                    />
                  </label>
                  <label>
                    {t("持续保留的要求", "Persistent instructions")}
                    <textarea
                      rows={2}
                      value={d.notes}
                      maxLength={1200}
                      placeholder={t(
                        "如仅讲者提前 10 分钟到场",
                        "Only speakers should arrive 10 minutes early",
                      )}
                      onChange={(e) => update({ notes: e.target.value })}
                    />
                  </label>
                  <label>
                    {t(
                      "原句逐字保留，每行一句",
                      "Keep verbatim, one phrase per line",
                    )}
                    <textarea
                      rows={2}
                      value={d.locked}
                      maxLength={1200}
                      onChange={(e) => update({ locked: e.target.value })}
                    />
                  </label>
                </fieldset>
              </details>
            )}
            {prior ? (
              <p>
                {t(
                  "恢复会新增一个版本，并保留当前的手改和要求。",
                  "Restore as a new version while keeping current edits and requirements.",
                )}
              </p>
            ) : proposal ? (
              <p className="revision-note">
                {stale
                  ? t(
                      "生成期间你改过原稿。已保留手改，请用当前稿重新生成。",
                      "The draft changed while generating. Your edits are safe. Regenerate from the current text.",
                    )
                  : t(
                      "请核对行动人、时间和语气。采用只会更新这份稿件。",
                      "Check responsibilities, dates and tone. Accepting only changes this draft.",
                    )}
              </p>
            ) : (
              <>
                {d.interrupted && !busy && (
                  <div className="revision-interrupted">
                    <span>
                      {t(
                        "上次改稿未完成。可在下方补充原要求，再次生成可能计费。",
                        "The last revision did not finish. Append to the request below. Trying again may incur a charge.",
                      )}
                    </span>
                    <button
                      className="revision-link"
                      onClick={() => {
                        update({
                          instruction: "",
                          interrupted: false,
                          overrides: { audience: false, limit: false },
                        });
                        fail("");
                        instruction.current?.focus();
                      }}
                    >
                      {t("放弃上次要求", "Discard previous request")}
                    </button>
                  </div>
                )}
                {!d.instruction && <div className="revision-presets" aria-label={t("将这份回答整理成", "Turn this answer into")}>
                  {[
                    [t("通知", "Notice"), t("写成可直接发送的通知，交代受众、变动和行动要求。", "Write a ready-to-send notice with the audience, changes and required actions.")],
                    [t("邮件", "Email"), t("写成一封简洁邮件，给出主题、正文和必要的下一步，不编造称呼与署名。", "Write a concise email with a subject, body and next steps. Do not invent names or signatures.")],
                    [t("清单", "Checklist"), t("整理成按执行顺序排列的 Markdown 清单，保留原有条件、责任人和期限。", "Write a Markdown checklist in execution order, retaining conditions, owners and deadlines.")],
                    [t("简报", "Brief"), t("整理成简报，先写结论，再列关键事实和待确认事项。", "Write a brief with the conclusion first, then facts and open questions.")],
                  ].map(([label, value]) => <button key={label} type="button" disabled={busy} onClick={() => {
                    update({instruction: value}); instruction.current?.focus();
                  }}>{label}</button>)}
                </div>}
                <label className="revision-request">
                  {t("本次修改", "What should change?")}
                  <textarea
                    ref={instruction}
                    data-autofocus=""
                    rows={2}
                    value={d.instruction}
                    maxLength={1500}
                    disabled={busy || closing}
                    onChange={(e) =>
                      update({
                        instruction: e.target.value,
                        ...(!e.target.value && {
                          overrides: { audience: false, limit: false },
                        }),
                      })
                    }
                    onKeyDown={(e) => {
                      if (
                        (e.metaKey || e.ctrlKey) &&
                        e.key === "Enter" &&
                        !isImeEvent(e.nativeEvent)
                      ) {
                        e.preventDefault();
                        void generate();
                      }
                    }}
                    placeholder={t(
                      "改给客户，保留讲者提前到场的要求，压到 70 字内",
                      "Rewrite for clients. Keep speaker instructions and shorten the text.",
                    )}
                  />
                </label>
                {provider ? (
                  <details className="revision-send">
                    <summary>
                      {grounded ? t("发送当前稿、勾选的原句与要求","Send the draft, selected excerpts and instructions") : t(
                        "仅发送当前稿与要求",
                        "Send draft and instructions only",
                      )}{" "}
                      · {provider.model}
                    </summary>
                    <small>
                      {provider.baseUrl} ·{" "}
                      {t(
                        "一次文本请求，可能计费。",
                        "One text request. Charges may apply.",
                      )}
                    </small>
                    <pre>
                      {revisionInstructions(prepared)}
                      {fields.limit &&
                        "\n" +
                          t("字数上限 ", "Maximum characters ") +
                          fields.limit}
                    </pre>
                  </details>
                ) : (
                  <small>
                    {t(
                      "可在本机编辑。生成前请先启用问答模型。",
                      "Local editing is available. Enable a chat model to generate a revision.",
                    )}
                  </small>
                )}
              </>
            )}
          </main>
        </div>
        {(brokenMapping || invalidRefs(proposal?.text ?? d.text)) && (
           <p className="revision-error" role="alert">{t("引文编号与已选原句不符，请补齐缺少的编号并移除多余编号。", "Check citation numbers against the selected excerpts. Restore missing references and remove extra ones.")}</p>
        )}
        {(error ||
          saveError ||
          (!prior && warning) ||
          (!secondary && tooLong)) && (
          <div className="revision-error" role="alert">
            {saveError ||
              error ||
              warning ||
              (grounded ? t("当前稿和原句合计超过 12,000 字，请缩短稿件。", "The draft and excerpts exceed 12,000 characters. Shorten the draft to send.") : t(
                "每次最多发送 12,000 字。请缩短原稿。",
                "Shorten the draft to 12,000 characters to send.",
              ))}
            {saveError && (
              <button onClick={() => void flush().catch(() => {})}>
                {t("重试本机保存", "Retry local save")}
              </button>
            )}
          </div>
        )}
        <footer className="revision-footer">
          {stopPrompt ? (
            <>
              <span>
                {t(
                  "停止后保留当前稿，已发送的请求可能计费。",
                  "Keep this draft and stop? A submitted request may incur charges.",
                )}
              </span>
              <button onClick={() => setStopPrompt(false)}>
                {t("继续等待", "Keep waiting")}
              </button>
              <button className="primary" onClick={stop}>
                {t("确认停止", "Stop now")}
              </button>
            </>
          ) : discardLocal ? (
            <>
              <span>
                {t(
                  "本机保存失败，请复制手稿后再离开。",
                  "Local save failed. Copy the draft before leaving.",
                )}
              </span>
              <button onClick={() => setDiscard(false)}>
                {t("返回编辑", "Keep editing")}
              </button>
              <button
                onClick={() => {
                  writer.discardPending();
                  close();
                }}
              >
                {t("放弃未保存修改", "Discard unsaved edits")}
              </button>
            </>
          ) : prior ? (
            <>
              <button
                onClick={() => {
                  setHistory(undefined);
                  setDiff(false);
                }}
              >
                <ArrowLeft size={15} />
                {t("返回当前稿", "Current draft")}
              </button>
              <button
                className="primary"
                disabled={prior.text === d.text || closing}
                onClick={() =>
                  accept(
                    prior.text,
                    t(
                      "恢复第 " + prior.number + " 版",
                      "Restore version " + prior.number,
                    ),
                    true,
                  )
                }
              >
                {t("恢复为新版", "Restore as new version")}
              </button>
            </>
          ) : proposal ? (
            <>
              <button
                onClick={() => {
                  update({ proposal: null });
                  setDiff(false);
                  setLeft(false);
                  requestAnimationFrame(() => instruction.current?.focus());
                }}
              >
                {t("保留当前稿", "Keep current draft")}
              </button>
              <button
                className="primary"
                disabled={
                  stale || !!warning || !proposal.text.trim() || closing || invalidRefs(proposal.text)
                }
                onClick={() => accept(proposal.text, proposal.request)}
              >
                <Check size={15} />
                {t("采用这版", "Accept this version")}
              </button>
            </>
          ) : (
            <>
              <button
                disabled={!d.text.trim() || closing}
                onClick={() => void copy(d.text)}
              >
                <Copy size={15} />
                {t("复制正文", "Copy text")}
              </button>
              <button
                disabled={!d.text.trim() || busy || closing}
                onClick={() => void transfer(onSave)}
              >
                <FilePlus2 size={15} />
                {detached ? t("仅另存正文","Save plain text") : t("另存为文档", "Save as document")}
              </button>
              {onInsert && <button disabled={!d.text.trim() || busy || closing}
                onClick={()=>void transfer(onInsert)}>{detached ? t("仅写入正文…","Insert plain text…") : t("写入当前文档…","Insert into current document…")}</button>}
              {onIllustrate && <button disabled={busy || closing || !d.text.trim()}
                onClick={() => void leave(onIllustrate)}>{t("为这稿配图…", "Illustrate draft…")}</button>}
              <span className="revision-space" />
              {busy ? (
                <button className="primary" onClick={stop}>
                  <Square size={13} />
                  {t("停止生成", "Stop generating")}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={invalid || closing}
                  onClick={() => void generate()}
                >
                  <Send size={15} />
                  {t("生成修改稿", "Generate revision")}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </ModalDialog>
  );
}
