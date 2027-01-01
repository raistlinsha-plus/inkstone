import { chunkApi } from "../space/chunkApi";
import { useRead } from "../space/state";
import QuestionPreview, { parseQuestion as checkParts } from "./QuestionPreview";
import { ModelQuickPick } from "./ModelQuickPick";
import { useState, useEffect, useRef } from "react";
import { invoke as invokeOther } from "@tauri-apps/api/core";
import { invoke } from "../platform/ipc";
import {
  BookOpen,
  Check,
  ChevronDown,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { translate as t, systemMessage } from "../i18n";
import type { Settings, SearchResponse, SearchResult, Workspace } from "../types";
import { retrievalLabel, rerankLabel } from "./retrievalLabels";
import "./space-rules.css";
import {chatTarget,modelsFor} from "../modelCatalog";

export type Mode = "keyword" | "hybrid" | "rerank" | "bridges" | "deep";
export type ReadingMode = "auto" | "grounded" | "mixed" | "general";
export type Excerpt = {
  hash: string;
  startLine: number;
  endLine: number;
  startColumn: number;
  endColumn: number;
};
export interface Rules {
  model: string;
  prompt: string;
  mode: Mode | "";
  readingMode: Exclude<ReadingMode, "general">;
  allowWeb: boolean;
  recall: number;
  limit: number;
  perDocument: number;
  wiki: boolean;
  localLookup?: boolean;
  gapLookup?: boolean;
  expandParents: boolean;
  deduplicate: boolean;
  minScore: number | null;
  templates: string[];
  testQuestions: string[];
}
export interface RuleSnapshot {
  revision: number;
  rules: Rules;
  previous: Rules | null;
}
export const defaults: Rules = {
  model: "",
  prompt: "",
  mode: "",
  readingMode: "auto",
  allowWeb: true,
  recall: 60,
  limit: 12,
  perDocument: 12,
  wiki: true,
  localLookup: true,
  gapLookup: false,
  expandParents: true,
  deduplicate: true,
  minScore: null,
  templates: [],
  testQuestions: [],
};
const fallback: RuleSnapshot = { revision: 0, rules: defaults, previous: null };
// Keep display-only metadata out of the serialised rule payload. The graph
// endpoint independently verifies the active space before returning its state.
const ruleProjects=new WeakMap<Rules,string>();
export function managedRulesProject(root?:string,selected?:string) {
  if(selected) return selected;
  return root?.replaceAll("\\","/").match(/\/library\/projects\/(inbox|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/?$/i)?.[1];
}
export function useSpaceRules(
  enabled: boolean,
  root?: string,
  projectId?: string,
  revision = 0,
) {
  const key =
    enabled && (projectId || root)
      ? JSON.stringify([root, projectId, revision])
      : "";
  const [state, set] = useState<{
    key: string;
    value?: RuleSnapshot;
    error?: string;
  }>();
  useEffect(() => {
    if (!key) {
      set(undefined);
      return;
    }
    let alive = true;
    invoke("space_answer_rules", {
      root: root ?? null,
      projectId: projectId ?? null,
    }).then(
      (value) => {
        const scope=managedRulesProject(root,projectId);
        if(alive && scope && value?.rules) ruleProjects.set(value.rules,scope);
        if (alive) set({ key, value: value?.rules ? value : {
          ...fallback, rules: { ...defaults, allowWeb: false },
        } });
      },
      (err) => {
        if (alive) set({ key, error: String(err) });
      },
    );
    return () => {
      alive = false;
    };
  }, [key, root, projectId]);
  const current = key && state?.key === key ? state : null;
  return {
    key,
    snapshot: current?.value ?? fallback,
    loading: !!key && !current,
    error: current?.error,
    update: (value: RuleSnapshot) => set({ key, value }),
  };
}

function ReadingChoices({ general = true }: { general?: boolean }) {
  return (
    <>
      <option value="auto">{t("自动判断", "Auto")}</option>
      <option value="grounded">{t("仅依据资料", "Sources only")}</option>
      <option value="mixed">{t("资料与建议", "Sources + advice")}</option>
      {general && (
        <option value="general">
          {t("普通问答 · 不带资料", "Chat without sources")}
        </option>
      )}
    </>
  );
}
function HopHint({ mode, settings }: { mode: string; settings: Settings | null }) {
  if (mode === "deep") return <small>
    {t("最多扩展两轮。问题与候选原文将发送给重排服务，最多请求 18 次，可能计费。", "Up to two expansions. The reranker receives your question and candidate passages in up to 18 billable requests.")}
    {" "}<Service url={settings?.rerank.endpoint} />
  </small>;
  if (mode === "bridges") return <small>
    {t("沿编号和关键词在本机继续查找，关联命中仅作线索。", "Follow identifiers and keywords on this device. Related passages are leads.")}
  </small>;
  return null;
}
function ModeChoices({
  settings,
  inherit = false,
}: {
  settings: Settings | null;
  inherit?: boolean;
}) {
  return (
    <>
      {inherit && (
        <option value="">{t("继承默认 · 混合", "Inherit · hybrid")}</option>
      )}
      <option value="keyword">{t("本地关键词", "Keywords")}</option>
      <option value="hybrid">{t("关键词 + 向量", "Hybrid")}</option>
      <option value="rerank" disabled={!settings?.rerank.enabled}>
        {t("混合 + 重排", "Hybrid + rerank")}
      </option>
      <option value="bridges">{t("本地多跳", "Local multi-hop")}</option>
      <option value="deep" disabled={!settings?.rerank.enabled}>
        {t("深度查证 · 多轮重排", "Deep search · rerank")}
      </option>
    </>
  );
}
function modelName(value: string, settings: Settings | null) {
  return (
    chatTarget(settings,value).model || t("默认问答模型", "Default chat model")
  );
}
function ChatChoices({settings,value,onChange,disabled}:{settings:Settings;value:string;onChange:(v:string)=>void;disabled?:boolean}) {
  return <select value={value} onChange={e=>onChange(e.target.value)} disabled={disabled}>
    <option value="">{t("继承默认模型","Inherit default model")}</option>
    {value && !modelsFor(settings.modelCatalog,"chat").some(x=>x.model.reference===value)&&<option value={value}>{value.startsWith("ink:model:")?t("原服务不可用","Previous provider unavailable"):value}</option>}
    {modelsFor(settings.modelCatalog,"chat").map(({service,model})=><option key={model.reference} value={model.reference}>{service.name} · {model.id}</option>)}
  </select>
}
const explain = (e: unknown) =>
  systemMessage(e instanceof Error ? e.message : String(e));
const lines = (v: string) =>
  v
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
function Service({ url }: { url?: string }) {
  try {
    return <>{new URL(url ?? "").host}</>;
  } catch {
    return <>{t("未配置", "Not configured")}</>;
  }
}
function InlinePassage({root, hit}:{root:string;hit:SearchResult}) {
  const [open,setOpen] = useState(false);
  const page = useRead(open ? JSON.stringify([root,hit.path,hit.hash,hit.startLine,hit.endLine]) : null, async () => {
    const request = {root,path:hit.path};
    const list = await chunkApi.page({...request,line:hit.startLine,limit:24});
    const piece = list.items.find(p=>p.startLine===hit.startLine && p.endLine===hit.endLine && !p.excluded)
      ?? list.items.find(p=>p.startLine<=hit.startLine && hit.startLine<=p.endLine && !p.excluded);
    const stale = t("检索结果已变化，请重新试问。","Search results changed. Run the test again.");
    if(!piece || list.stale || (hit.hash && list.indexedHash !== hit.hash)) throw stale;
    const [detail, nearby] = await Promise.all([
      chunkApi.page({...request,detail:piece.index}),
      chunkApi.page({...request,offset:Math.max(0,piece.index-1),limit:3}),
    ]);
    if([detail, nearby].some(p=>p.stale || p.revision!==list.revision)) throw stale;
    const full = detail.items.find(p=>p.index===piece.index);
    if(!full?.text) throw stale;
    return nearby.items.filter(p=>Math.abs(p.index-piece.index)<=1 && !p.excluded).map(p=>({...p,current:p.index===piece.index,text:p.index===piece.index?full.text:p.preview}));
  });
  return <>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {open?t("收起上下文","Hide context"):t("只读预览切片与上下文","Preview chunk and context")}
    </button>
    {open && <div className="sr-passages" role="region" aria-label={t("切片上下文","Chunk context")}>
      {!page ? <small role="status">{t("正在读取…","Loading…")}</small> : page.error ? <small role="status">{page.error}</small> :
        page.value?.map(p=><div key={p.index}><b>{p.current ? t("命中切片","Matched chunk"):t("相邻摘录","Adjacent excerpt")} · L{p.startLine}–{p.endLine}</b>
          <div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"18rem",overflow:"auto"}} tabIndex={0}>{p.text}</div></div>)}
    </div>}
  </>;
}

export function SpaceRulesPanel({
  workspace,
  settings,
  snapshot,
  section,
  onSaved,
  onTest,
  initialQuery,
  originalAnswer,
  onPreferences,
  onOpen,
  onInspect,
  disabled = false,
}: {
  workspace: Workspace;
  settings: Settings | null;
  snapshot: RuleSnapshot;
  section: "answers" | "retrieval";
  disabled?: boolean;
  onSaved: (result: RuleSnapshot) => void;
  onTest: (q: string) => void;
  initialQuery?: string;
  originalAnswer?: string;
  onPreferences: () => void;
  onOpen: (path: string, line: number) => void;
  onInspect?: (hit: SearchResult, query: string) => void;
}) {
  const [base, setBase] = useState(snapshot);
  const [draft, setDraft] = useState(snapshot.rules);
  const [prompts, setPrompts] = useState(draft.templates.join("\n"));
  const [tests, setTests] = useState(draft.testQuestions.join("\n"));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState(
    initialQuery ?? checkParts(draft.testQuestions[0] ?? "").question,
  );
  const [remote, setRemote] = useState(false);
  const [report, setReport] = useState<{
    draft: SearchResponse;
    actual?: SearchResponse;
    query: string;
  }>();
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const patch = (next: Partial<Rules>) => {
    setMessage("");
    setError("");
    setReport(undefined);
    setDraft((d) => ({ ...d, ...next }));
  };
  const answers = section === "answers";
  const pack = {
    ...draft,
    templates: lines(prompts),
    testQuestions: lines(tests),
  };
  const changed = JSON.stringify(pack) !== JSON.stringify(base.rules);
  function restore(values: Rules) {
    const { model, prompt, readingMode, allowWeb, templates, ...retrieval } =
      values;
    if (answers) {
      patch({ model, prompt, readingMode, allowWeb, templates });
      setPrompts(templates.join("\n"));
    } else {
      patch(retrieval);
      setTests(retrieval.testQuestions.join("\n"));
      setRemote(false);
    }
  }
  async function save() {
    if (busy || disabled || !changed) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await invokeOther<RuleSnapshot>("save_space_answer_rules", {
        root: workspace.root,
        revision: base.revision,
        rules: pack,
      });
      if (!alive.current) return;
      setBase(result);
      setDraft(result.rules);
      setMessage(
        t(
          "已保存，下轮生效。没有重建索引。",
          "Saved for the next turn. The index was not rebuilt.",
        ),
      );
      onSaved(result);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  const run = async () => {
    if (!query.trim() || busy) return;
    setBusy(true);
    setError("");
    setReport(undefined);
    const preview = (rules: Rules) =>
      invokeOther<SearchResponse>("preview_space_retrieval", {
        root: workspace.root,
        query: query.trim(),
        rules,
        remote,
      });
    try {
      const actual = changed ? await preview(base.rules) : undefined;
      if (!alive.current) return;
      const result = await preview(pack);
      if (alive.current)
        setReport({ query: query.trim(), draft: result, actual });
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };
  const topbar = (
    <div className="sr-toolbar">
      <b>
        {answers
          ? t("本空间问答", "Space answers")
          : t("检索规则与命中测试", "Retrieval and testing")}
      </b>
      <small>
        {base.revision
          ? t("规则版本 ", "Revision ") + base.revision
          : t("继承默认", "Default")}
      </small>
      <div className="sr-actions">
        {changed && (
          <button
            type="button"
            disabled={busy}
            onClick={() => restore(base.rules)}
          >
            {t("撤销编辑", "Discard edits")}
          </button>
        )}
        <button
          type="button"
          onClick={() => restore(defaults)}
          disabled={busy || disabled}
        >
          {t("恢复默认", "Defaults")}
        </button>
        {base.previous && (
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => restore(base.previous!)}
          >
            <RotateCcw size={13} />
            {t("载入上一版", "Load previous")}
          </button>
        )}
        <button
          type="button"
          className="sr-primary"
          disabled={!changed || busy || disabled}
          onClick={() => void save()}
        >
          <Save size={14} />
          {t("保存规则", "Save rules")}
        </button>
      </div>
    </div>
  );
  return (
    <section
      className="sr-editor"
      data-rules-dirty={changed ? "true" : undefined}
      data-rules-busy={busy ? "true" : undefined}
      aria-label={
        answers
          ? t("回答设置", "Answer settings")
          : t("检索设置与测试", "Retrieval settings and tests")
      }
    >
      {topbar}
      {message && (
        <span role="status">
          <Check size={14} />
          {message}
        </span>
      )}
      {error && <p role="alert">{error}</p>}
      {changed && (
        <small>
          {t(
            "预览中的改动尚未保存。切换页面前请保存。",
            "Unsaved preview. Save before switching tabs.",
          )}
        </small>
      )}
      <fieldset className="sr-fields" disabled={busy || disabled}>
        {answers ? (
          <>
            <label>
              {t("默认回答方式", "Default behavior")}
              <select
                value={draft.readingMode}
                onChange={(e) =>
                  patch({ readingMode: e.target.value as Rules["readingMode"] })
                }
              >
                <ReadingChoices general={false} />
              </select>
            </label>
            <label>
              {t("问答模型 ID", "Chat model ID")}
              {settings?.modelCatalog ? <ChatChoices settings={settings} value={draft.model} onChange={model=>patch({model})}/> : <input
                maxLength={256}
                placeholder={modelName("", settings)}
                value={draft.model}
                onChange={(e) => patch({ model: e.target.value })}
              />}
            </label>
            <label className="sr-wide">
              {t("回答要求与术语", "Instructions and glossary")}
              <textarea
                value={draft.prompt}
                rows={4}
                maxLength={1200}
                placeholder={t(
                  "例如：先说结论，版本信息须区分本机、公开发布和历史记录。",
                  "For example, distinguish installed, published and historical versions.",
                )}
                onChange={(e) => patch({ prompt: e.target.value })}
              />
              <small>
                {draft.prompt.length} / 1200 ·{" "}
                {t(
                  "仅调整表达，不能扩大资料范围或取消引用核对。",
                  "Style only. Source boundaries and citation checks still apply.",
                )}
              </small>
            </label>
            <label className="sr-wide">
              {t(
                "常用提问 · 每行一条，最多 8 条",
                "Saved prompts · one per line, up to 8",
              )}
              <textarea
                rows={2}
                maxLength={2408}
                value={prompts}
                onChange={(e) => {
                  setPrompts(e.target.value);
                  setMessage("");
                  setError("");
                }}
              />
            </label>
            <label className="sr-check">
              <input
                type="checkbox"
                checked={!draft.allowWeb}
                onChange={(e) => patch({ allowWeb: !e.target.checked })}
              />
              {t("禁止本库问答搜索网页", "Disable web search for this space")}
            </label>
            <button type="button" disabled={changed} onClick={onPreferences}>
              {t("语言、篇幅与回答结构", "Language, length and structure")}
            </button>
            <aside className="sr-wide">
              <b>{t("应用预览", "Effective settings")}</b>
              <p>
                <Service url={chatTarget(settings,draft.model).address} /> ·{" "}
                {modelName(draft.model, settings)} ·{" "}
                {draft.allowWeb
                  ? t("沿用本轮联网选择", "Web follows this turn")
                  : t("不搜索网页", "Web off")}
              </p>
              <p>
                {draft.prompt.trim() ||
                  t(
                    "沿用全局表达偏好。留空即恢复继承。",
                    "Inherit global preferences. Clear to inherit.",
                  )}
              </p>
              <small>
                {t(
                  "不会发送到其他模型服务。更换模型 ID 前请确认当前服务支持它。",
                  "Uses your configured service. Confirm model availability before switching.",
                )}
              </small>
            </aside>
          </>
        ) : (
          <>
            <label>
              {t("检索方式", "Retrieval mode")}
              <select
                value={draft.mode}
                onChange={(e) => {
                  patch({ mode: e.target.value as Rules["mode"] });
                  setRemote(false);
                }}
              >
                <ModeChoices settings={settings} inherit />
              </select>
              <HopHint mode={draft.mode} settings={settings} />
            </label>
            {(
              [
                ["recall", t("每路候选数", "Per-channel candidates"), 60],
                ["limit", t("最多返回片段", "Maximum hits"), 12],
                ["perDocument", t("每篇最多片段", "Hits per document"), 12],
              ] as const
            ).map(([key, label, max]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  min={1}
                  max={max}
                  value={draft[key] || ""}
                  onChange={(e) => patch({ [key]: Number(e.target.value) })}
                />
                <small>1–{max}</small>
              </label>
            ))}
            <label>
              {t("重排最低分（留空继承）", "Rerank floor (blank inherits)")}
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={draft.minScore ?? ""}
                onChange={(e) =>
                  patch({
                    minScore:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
              <small>
                {t(
                  "仅重排时有效。遵守全局严格下限。",
                  "Reranking only. Global strict floor applies.",
                )}
              </small>
            </label>
            <div className="sr-wide sr-lookup">
              <label className="sr-check">
                <input
                  type="checkbox"
                  checked={draft.localLookup !== false}
                  onChange={(e) => patch({
                    localLookup: e.target.checked,
                    gapLookup: e.target.checked && !!draft.gapLookup,
                  })}
                />
                {t("在本机查找跨篇关系和比较项目", "Look up links and compare projects locally")}
              </label>
              <small>
                {t(
                  "在本轮范围内按编号最多补查两次原文，或生成临时比较表。不会建立图谱或增加模型调用。",
                  "Check up to two more sources by ID or compare projects within this scope. No saved graph or extra model call.",
                )}
              </small>
              {draft.localLookup !== false && (
                <div>
                  <label className="sr-check">
                    <input
                      type="checkbox"
                      checked={!!draft.gapLookup}
                      onChange={(e) => patch({ gapLookup: e.target.checked })}
                    />
                    {t("同时核对决定与反对意见", "Check decisions and objections together")}
                  </label>
                  <small>
                    {t("根据评审编号补查原文。找不到反对意见时，会标明缺少的依据。", "Follow review IDs to the original notes. Missing objections are flagged.")}
                  </small>
                  {draft.gapLookup && <small className="sr-lookup-example">
                    {t("例如，松林改造的支持理由和反对意见分别是什么？", "Example in Chinese: 松林改造的支持理由和反对意见分别是什么？")}
                  </small>}
                </div>
              )}
              {draft.localLookup !== false && (draft.mode === "keyword" || draft.limit < 2 || draft.recall < 2) &&
                <small className="sr-lookup-warning" role="status">
                  {t("当前设置会跳过补查。请使用非纯关键词模式，候选数和返回数至少为 2。", "Lookup is skipped. Use a mode other than keyword-only and set both limits to at least 2.")}
                </small>}
            </div>
            <label className="sr-check">
              <input
                type="checkbox"
                checked={draft.wiki}
                onChange={(e) => patch({ wiki: e.target.checked })}
              />
              {t("一并检索知识专题线索", "Include topic hints")}
            </label>
            <label className="sr-check">
              <input
                type="checkbox"
                checked={draft.expandParents}
                onChange={(e) => patch({ expandParents: e.target.checked })}
              />
              {t("命中后补全同节切片、表格或代码块", "Expand adjacent section, table and code context")}
            </label>
            <label className="sr-check">
              <input
                type="checkbox"
                checked={draft.deduplicate}
                onChange={(e) => patch({ deduplicate: e.target.checked })}
              />
              {t("去除同一篇内的重复内容", "Deduplicate passages per document")}
            </label>
            <label className="sr-wide">
              {t(
                "本库测试题 · 每行一条，最多 12 条。可写「问题｜预期原句」",
                "Up to 12 test cases, one per line. Format: question｜expected quote",
              )}
              <textarea
                rows={2}
                maxLength={3612}
                value={tests}
                onChange={(e) => {
                  setTests(e.target.value);
                  setMessage("");
                  setReport(undefined);
                }}
              />
            </label>
            <QuestionPreview rows={lines(tests).slice(0,12).map(checkParts)} />
          </>
        )}
      </fieldset>
      {!answers && (
        <section className="sr-lab">
          <b>{t("用真实索引试查", "Test the current index")}</b>
          {originalAnswer && query === initialQuery && <details>
            <summary>{t("查看提出试查时的回答","View the original answer")}</summary>
            <p className="sr-original-answer">{originalAnswer}</p>
          </details>}
          {!!lines(tests).length && (
            <div className="sr-actions">
              {lines(tests)
                .slice(0, 12)
                .map((q, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setQuery(checkParts(q).question);
                      setReport(undefined);
                    }}
                  >
                    {checkParts(q).question}
                  </button>
                ))}
            </div>
          )}
          <div className="sr-probe">
            <input
              value={query}
              maxLength={1500}
              disabled={busy}
              aria-label={t("试查问题", "Test query")}
              placeholder={t(
                "输入希望命中的问题或原文关键词",
                "Try a question or a phrase",
              )}
              onChange={(e) => {
                setQuery(e.target.value);
                setReport(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void run();
                }
              }}
            />
            <button
              type="button"
              className="sr-primary"
              onClick={() => void run()}
              disabled={!query.trim() || busy}
            >
              <Search size={14} />
              {busy ? t("检索中…", "Searching…") : t("测试检索", "Test")}
            </button>
          </div>
          {(!["keyword", "bridges"].includes(draft.mode) ||
            (changed && !["keyword", "bridges"].includes(base.rules.mode))) && (
            <label className="sr-check">
              <input
                type="checkbox"
                checked={remote}
                disabled={busy}
                onChange={(e) => {
                  setRemote(e.target.checked);
                  setReport(undefined);
                }}
              />
              {t(
                "按所选方式测试，允许发送检索词和重排候选，可能计费",
                "Test selected modes. Query and rerank passages may be sent and billed.",
              )}
            </label>
          )}
          <small>
            {remote ? (
              <>
                {t("向量服务", "Embeddings")}{" "}
                <Service url={settings?.embedding.baseUrl} /> ·{" "}
                {t("重排", "Rerank")}{" "}
                <Service url={settings?.rerank.endpoint} /> ·{" "}
                {changed ? t("对照两次", "Two runs") : t("一次检索", "One run")}
              </>
            ) : (
              t(
                "仅在本机检索，不调用模型。结果为候选，尚未交给问答模型。",
                "Local search only. These are candidates, not generated answers.",
              )
            )}
          </small>
          {report && (
            <>
              {changed && (
                <small>
                  {t(
                    "对照仅供预览。保存或恢复原值后可离开此页查看原文。",
                    "Save or revert this preview before opening a source.",
                  )}
                </small>
              )}
              <div className="sr-columns">
                {[report.actual, report.draft].map(
                  (r, i) =>
                    r && (
                      <div key={i}>
                        <strong>
                          {!i || !report.actual
                            ? t("已生效", "Active")
                            : t("草案", "Draft")}{" "}
                          · {retrievalLabel(r.retrievalMode)}
                        </strong>
                        <p>
                          {r.candidateCount} {t("候选", "candidates")} ·{" "}
                          {r.evidenceCount} {t("可用依据", "evidence")} ·{" "}
                          {rerankLabel(r.rerankStatus)}
                        </p>
                        {lines(tests)
                          .map(checkParts)
                          .filter(
                            (c) => c.question === report.query && c.expected,
                          )
                          .map((c, i) => (
                            <small key={i}>
                              {r.results.some((hit) =>
                                hit.text.includes(c.expected),
                              )
                                ? t("命中预期原句", "Expected quote found")
                                : t(
                                    "未命中预期原句",
                                    "Expected quote missing",
                                  )}{" "}
                              · {c.expected}
                            </small>
                          ))}
                        {r.warning && <small>{r.warning}</small>}
                        {!r.results.length && (
                          <p>
                            {t(
                              "没有找到匹配片段。试试原文中的词。",
                              "No matches. Try wording from the source.",
                            )}
                          </p>
                        )}
                        {r.results.map((hit, j) => (
                          <details key={j}>
                            <summary>
                              {j + 1}. {hit.title || hit.path.split("/").at(-1)}{" "}
                              · L{hit.startLine}–{hit.endLine}
                            </summary>
                            <small>
                              {[
                                hit.evidence
                                  ? t("可用依据", "Evidence")
                                  : t("仅候选", "Candidate"),
                                hit.bm25Rank ? "BM25 #" + hit.bm25Rank : "",
                                hit.vectorRank
                                  ? "Vector #" + hit.vectorRank
                                  : "",
                                hit.rerankScore != null
                                  ? "Rerank " + hit.rerankScore.toFixed(3)
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </small>
                            <p>{hit.text}</p>
                            {!hit.external && <InlinePassage root={workspace.root} hit={hit}/>}
                            <button
                              type="button"
                              disabled={changed || busy}
                              title={
                                changed
                                  ? t(
                                      "请先保存规则或恢复原值",
                                      "Save or revert your changes first",
                                    )
                                  : undefined
                              }
                              onClick={() => onOpen(hit.path, hit.startLine)}
                            >
                              <BookOpen size={13} />
                              {t("打开原文", "Open source")}
                            </button>
                            {onInspect && !hit.external && (
                              <button type="button" disabled={changed || busy}
                                onClick={() => onInspect(hit, report.query)}>
                                {t("检查命中切片", "Inspect matched chunk")}
                              </button>
                            )}
                          </details>
                        ))}
                      </div>
                    ),
                )}
              </div>
              <button
                type="button"
                disabled={changed || disabled || busy}
                onClick={() => onTest(report.query)}
              >
                {changed
                  ? t("先保存规则，再到问答试用", "Save before trying in chat")
                  : t(
                      "带到本空间问答，确认后发送",
                      "Take to space chat for review",
                    )}
              </button>
            </>
          )}
        </section>
      )}
    </section>
  );
}

export function ReadingBar({
  webAccess,
  graphEnabled,
  mode,
  setMode,
  reading,
  setReading,
  model,
  setModel,
  manageModels,
  dismissModels,
  rules,
  settings,
  space,
  disabled,
  showRetrieval,
  openRules,
  excerpt,
  clearExcerpt,
  onPrompt,
  withSources,
  lockedSource,
  vision,
}: {
  webAccess?: "blocked" | "enabled" | "off";
  graphEnabled?: boolean;
  mode: Mode;
  setMode: (m: Mode) => void;
  reading: ReadingMode;
  setReading: (v: ReadingMode) => void;
  model: string;
  setModel: (v: string) => void;
  manageModels?:(reference?:string)=>void;
  dismissModels?:()=>void;
  rules: Rules;
  settings: Settings | null;
  space?: string;
  disabled: boolean;
  showRetrieval: boolean;
  openRules?: () => void;
  excerpt?: Excerpt | null;
  clearExcerpt: () => void;
  onPrompt: (q: string) => void;
  withSources: boolean;
  lockedSource: boolean;
  vision: boolean;
}) {
  const [open, setOpen] = useState(false);
  const scope=ruleProjects.get(rules);
  const inspectGraph=open && withSources && reading!=="general" && graphEnabled===undefined && scope;
  const graph=useRead(inspectGraph ? JSON.stringify([scope,rules.model]) : null,async()=>{
    const info=await invokeOther<{value:{enabled:boolean}}>("graph_sheet",{projectId:scope});
    return info.value.enabled;
  });
  const graphOn=graphEnabled??graph?.value;
  return (
    <div className="sr-turn">
      <div className="sr-current">
        {withSources && !lockedSource && !excerpt ? (
          <select
            aria-label={t("回答方式", "Answer mode")}
            disabled={disabled}
            value={reading}
            onChange={(e) => setReading(e.target.value as ReadingMode)}
          >
            <ReadingChoices general={!space} />
          </select>
        ) : (
          <span>
            {excerpt
              ? "L" + excerpt.startLine + "–" + excerpt.endLine
              : withSources
                ? space || t("已选资料", "Selected sources")
                : t("普通问答", "General chat")}
          </span>
        )}
        {settings?.modelCatalog && <ModelQuickPick settings={settings} model={model} inherited={reading==="general"?"":rules.model} vision={vision} onChange={setModel} disabled={disabled} onManage={manageModels} onDismiss={dismissModels}/>}
        {(!settings?.modelCatalog||showRetrieval||withSources&&reading!=="general")&&<button
          type="button"
          aria-label={settings?.modelCatalog?t("本轮问答规则","Turn rules"):undefined}
          className={settings?.modelCatalog?"sr-rules":"sr-model"}
          disabled={disabled || (vision&&!settings?.modelCatalog)}
          aria-expanded={open}
          title={t("本轮模型与规则", "Model and rules for this turn")}
          onClick={() => setOpen(!open)}
        >
          <SlidersHorizontal size={13} />
          {!settings?.modelCatalog&&<><span>
            {vision
              ? t("图片模型", "Image model")
              : modelName(
                  model || (reading === "general" ? "" : rules.model),
                  settings,
                )}
          </span>
          <ChevronDown size={12} /></>}
        </button>}
        {excerpt && (
          <button
            type="button"
            onClick={clearExcerpt}
            aria-label={t("移除选区", "Remove selection")}
          >
            <X size={14} />
          </button>
        )}
      </div>
      {open && (!settings?.modelCatalog||showRetrieval||withSources&&reading!=="general") && (
        <div className="sr-details">
          <small>
            {vision ? t("图片模型","Vision model") : modelName(model || (reading==="general" ? "" : rules.model),settings)}
            {" · "}{model ? t("本轮指定","This turn") : reading!=="general" && rules.model ? t("空间默认","Space default") : t("全局默认","Global default")}
            {webAccess && <> · {webAccess==="blocked" ? t("规则限制联网","Web blocked by rules") : webAccess==="enabled" ? t("本轮允许联网","Web allowed this turn") : t("本轮关闭联网","Web off this turn")}</>}
            {graphOn!==undefined && reading!=="general" && <> · {graphOn ? t("空间允许图谱联动","Graph enabled for space"):t("空间关闭图谱联动","Graph disabled for space")}</>}
            {inspectGraph && graphOn===undefined && <> · {graph ? t("图谱设置暂不可用，请在所属空间查看","Graph settings unavailable. Check in that space."):t("正在核对图谱设置…","Checking graph settings…")}</>}
          </small>
          {!!model && <button type="button" disabled={disabled} onClick={()=>setModel("")}>{t("恢复默认模型","Reset model")}</button>}
          {!settings?.modelCatalog&&<label>
            {t("本轮模型 ID", "Model for this turn")} ·{" "}
            <Service url={chatTarget(settings, model || (reading === "general" ? "" : rules.model)).address} />
            <input
              maxLength={256}
              value={model}
              disabled={disabled}
              placeholder={modelName(
                reading === "general" ? "" : rules.model,
                settings,
              )}
              onChange={(e) => setModel(e.target.value)}
            />
          </label>}
          {showRetrieval && (
            <label>
              {t("检索方式", "Retrieval mode")}
              <select
                value={mode}
                disabled={disabled}
                onChange={(e) => setMode(e.target.value as Mode)}
              >
                <ModeChoices settings={settings} />
              </select>
              <HopHint mode={mode} settings={settings} />
            </label>
          )}
          {withSources && reading !== "general" && (
            <div className="sr-actions">
              {openRules && (
                <button type="button" disabled={disabled} onClick={openRules}>
                  {t("本空间问答规则", "Space answer rules")}
                </button>
              )}
              {rules.templates.map((q, i) => (
                <button
                  type="button"
                  disabled={disabled}
                  key={i}
                  onClick={() => {
                    setOpen(false);
                    onPrompt(q);
                  }}
                >
                  {q}
                </button>
              ))}
            </div>
          )}
          <small>
            {!withSources || reading === "general"
              ? t(
                  "不携带当前文档与空间要求。",
                  "No current document or space instructions.",
                )
              : t(
                  "本轮规则不会扩大资料范围。",
                  "Turn rules cannot expand the source scope.",
                )}
          </small>
        </div>
      )}
    </div>
  );
}
