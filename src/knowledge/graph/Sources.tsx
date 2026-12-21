import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  FileText,
  ScanText,
  Sparkles,
  FileDiff,
  RotateCcw,
  CircleAlert,
} from "lucide-react";
import type { LibraryDocument as Doc } from "../../library";
import { translate as t } from "../../i18n";
import {
  type Graph,
  combine,
  removeSource,
  type Input,
  type Proposal,
} from "./model";
import { useGraph } from "./context";

type ChangeSummary = {
  kept: number;
  added: number;
  changed: number;
  retired: number;
};
type Diff = { title: string; summary: ChangeSummary; issues?: string[] };
type Incoming = {
  model: Graph;
  base: Graph;
  diffs: Diff[];
  remaining: Set<string>;
};
export default function Sources({
  selection,
  choose,
}: {
  selection: Set<string>;
  choose: (s: Set<string>) => void;
}) {
  const {
    g,
    projectId,
    docs,
    run,
    change,
    go,
    notify,
    stale,
    alive,
    revision,
  } = useGraph();
  const [preview, show] = useState<Input>(),
    [filter, search] = useState(""),
    [limit, more] = useState(60);
  const [incoming, previewChanges] = useState<Incoming>();
  const [retry, preserve] = useState<Set<string>>(new Set());
  const [confirm, prompt] = useState(""),
    [report, showReport] = useState<string[]>([]);
  const [progress, setProgress] = useState(""),
    stop = useRef(false);
  const list = Array.from(docs.values()),
    filtered = list.filter((d) =>
      (d.title + " " + d.path)
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    );
  const map = new Map(g.sources.map((s) => [s.doc, s]));
  const items = list.filter((d) => selection.has(d.id));
  const tooMany =
    new Set([...map.keys(), ...items.map((d) => d.id)]).size > 1000;
  const schema = { types: g.schema.types, fields: g.schema.fields };
  const shown = incoming?.base === g ? incoming : undefined;
  const problems = g.sources.filter(
    (s) => !stale.has(s.doc) && s.issues?.length,
  );
  const read = (d: Doc, local: boolean) =>
    invoke<Input>("graph_source", { projectId, id: d.id, local });
  const scan = (input: Input, local: boolean) =>
    invoke<Proposal>("graph_extract", {
      projectId,
      id: input.doc,
      local,
      hash: input.hash,
      target: input.target,
      schema,
    });
  async function compare(input: Input, proposal: Proposal) {
    const old = map.get(input.doc);
    if (!old || old.hash === input.hash) return;
    const summary = await invoke<ChangeSummary>("graph_changes", {
      projectId,
      id: input.doc,
      hash: input.hash,
      proposal: {
        facts: proposal.facts,
        entities: proposal.entities,
        issues: proposal.issues ?? [],
      },
      expected: revision,
    });
    return {
      title: input.title || docs.get(input.doc)?.title || input.doc,
      summary,
      issues: proposal.issues,
    };
  }
  function stage(next: Incoming) {
    previewChanges(undefined);
    if (next.model === g) return;
    choose(next.remaining);
    change(
      next.model,
      next.remaining.size
        ? t(
            "成功项已放入草稿。可重试失败项，或先核对草稿。",
            "Successful notes are in the draft. Retry failures or review the draft.",
          )
        : t(
            "已在本机提取，核对后保存。",
            "Local extraction complete. Review before saving.",
          ),
    );
    if (
      !next.remaining.size &&
      next.model.facts.length > 0 &&
      !next.model.sources.some((s) => s.issues?.length)
    )
      go("review");
  }
  function extract(queue: Doc[]) {
    run(
      async () => {
        const failed: string[] = [],
          remaining = new Set<string>(),
          diffs: Diff[] = [];
        let model = g;
        stop.current = false;
        show(undefined);
        showReport([]);
        previewChanges(undefined);
        try {
          for (const [i, d] of queue.entries()) {
            if (!alive()) return;
            if (stop.current) break;
            setProgress(i + 1 + " / " + queue.length + " · " + d.title);
            try {
              const input = await read(d, true);
              if (!alive() || stop.current) break;
              const p = await scan(input, true);
              if (!alive() || stop.current) break;
              const proposal = { ...p, partial: p.partial || !p.facts.length };
              const diff = await compare(input, proposal);
              if (!p.facts.length)
                failed.push(
                  d.title +
                    " · " +
                    t(
                      "没有匹配项，已标记为未完整处理。",
                      "No match. Marked incomplete.",
                    ),
                );
              model = combine(model, input, proposal, true);
              if (diff) diffs.push(diff);
            } catch (e) {
              remaining.add(d.id);
              failed.push(d.title + " · " + String(e));
            }
          }
          if (!alive()) return;
          if (stop.current) {
            notify(
              t(
                "已停止。本批次未写入，可直接重试。",
                "Stopped. No changes from this batch. Retry when ready.",
              ),
            );
            return;
          }
          showReport(failed);
          preserve(remaining);
          const next = { model, base: g, diffs, remaining };
          if (diffs.length) previewChanges(next);
          else if (model === g)
            notify(
              t(
                "没有可添加的资料。检查下方原因后重试。",
                "No notes added. Check the errors below before retrying.",
              ),
            );
          else stage(next);
        } finally {
          if (alive()) setProgress("");
        }
      },
      () => {
        stop.current = true;
      },
    );
  }
  function send(input: Input) {
    show(undefined);
    run(async () => {
      const p = await scan(input, false);
      if (!alive()) return;
      if (!p.facts.length) {
        notify(
          t("没有找到有原句的候选。", "No candidates with supporting text."),
        );
        return;
      }
      const diff = await compare(input, p);
      if (!alive()) return;
      const model = combine(g, input, p);
      if (diff)
        previewChanges({ model, base: g, remaining: new Set(), diffs: [diff] });
      else {
        change(model);
        go("review");
      }
    });
  }
  return (
    <div className="kg-wrap">
      <div className="kg-split">
        <section className="kg-select">
          <div className="kg-line">
            <h3>{t("选择本空间的笔记", "Choose notes in this space")}</h3>
            <small>
              {t("已选", "Selected")} {items.length} / {list.length}
            </small>
          </div>
          {!list.length && (
            <p>
              {t(
                "请先在本空间保存或导入 Markdown、TXT 笔记。",
                "Save or import Markdown or TXT notes in this space first.",
              )}
            </p>
          )}
          <input
            type="search"
            aria-label={t("筛选来源", "Filter notes")}
            placeholder={t("按标题筛选", "Filter by title")}
            value={filter}
            onChange={(e) => {
              search(e.target.value);
              more(60);
            }}
          />
          <div className="kg-line">
            <button
              type="button"
              disabled={!!shown}
              onClick={() =>
                choose(new Set(filtered.slice(0, 3).map((d) => d.id)))
              }
            >
              {t("试前三篇", "Try first three")}
            </button>
            <button
              type="button"
              disabled={!!shown}
              onClick={() => choose(new Set(filtered.map((d) => d.id)))}
            >
              {t("全选匹配项", "Select matches")}
            </button>
            <button
              type="button"
              disabled={!items.length || !!shown}
              onClick={() => choose(new Set())}
            >
              {t("取消全选", "Clear")}
            </button>
          </div>
          <div className="kg-scroll">
            {filtered.slice(0, limit).map((d) => (
              <label key={d.id} className="kg-doc">
                <input
                  type="checkbox"
                  checked={selection.has(d.id)}
                  disabled={!!shown}
                  onChange={(e) => {
                    const next = new Set(selection);
                    if (e.target.checked) next.add(d.id);
                    else next.delete(d.id);
                    choose(next);
                  }}
                />
                <span>{d.title}</span>
                {map.has(d.id) && (
                  <small>
                    {stale.has(d.id)
                      ? t("已变更", "Changed")
                      : map.get(d.id)?.partial
                        ? t("部分", "Partial")
                        : t("已提取", "Extracted")}
                  </small>
                )}
              </label>
            ))}
            {filtered.length > limit && (
              <button type="button" onClick={() => more(limit + 60)}>
                {t("更多笔记", "More notes")}
              </button>
            )}
          </div>
        </section>
        <section className="kg-stack">
          <h3>{t("先在本机试提取", "Start with local extraction")}</h3>
          <p>
            {t(
              "识别标题、字段、编号和明确关系。只处理已保存的文字，候选需核对。原文有改动时，先预览差异再决定是否更新。",
              "Read headings, fields, IDs and explicit relationships in saved text. Review candidates. Preview changes before updating revised notes.",
            )}
          </p>
          {tooMany && (
            <div className="kg-alert">
              {t(
                "每个空间上限 1000 篇，请减少选择。",
                "Up to 1,000 sources per space. Reduce the selection.",
              )}
            </div>
          )}
          <div className="kg-line">
            <button
              type="button"
              className="kg-primary"
              disabled={!items.length || tooMany || !!shown}
              onClick={() => extract(items)}
            >
              <ScanText />
              {t("本地提取", "Extract locally")} · {items.length}
            </button>
            <button
              type="button"
              disabled={items.length !== 1 || tooMany || !!shown}
              onClick={() =>
                run(async () => {
                  show(undefined);
                  const s = await read(items[0], false);
                  if (alive()) show(s);
                })
              }
            >
              <Sparkles />
              {t("预览模型提取", "Preview model extraction")}
            </button>
          </div>
          {progress && (
            <div role="status" className="kg-paper">
              {progress}
            </div>
          )}
          {shown && (
            <section className="kg-decision">
              <header className="kg-line">
                <FileDiff />
                <strong>
                  {t("核对来源变化", "Review source changes")} ·{" "}
                  {shown.diffs.length}
                </strong>
              </header>
              <div className="kg-log">
                {shown.diffs.map(({ title, summary, issues }, i) => (
                  <div key={i}>
                    <strong>{title}</strong>
                    <div className="kg-diff">
                      <span>
                        {t("保留", "Kept")}
                        <strong>{summary.kept}</strong>
                      </span>
                      <span>
                        {t("变化", "Changed")}
                        <strong>{summary.changed}</strong>
                      </span>
                      <span>
                        {t("新增", "New")}
                        <strong>{summary.added}</strong>
                      </span>
                      <span>
                        {t("失去依据", "Unverified")}
                        <strong>{summary.retired}</strong>
                      </span>
                    </div>
                    {!!issues?.length && (
                      <ul>
                        {issues.map((issue, n) => (
                          <li key={n}>{issue}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
              <small>
                {t(
                  "核对整批预览后加入草稿。保存时仅沿用能够重新定位的原有裁决，变化项需重新核对。",
                  "Apply the batch to your draft. Saving retains prior decisions with matching evidence. Review changed items again.",
                )}
              </small>
              <div className="kg-line">
                <button
                  type="button"
                  className="kg-primary"
                  onClick={() => stage(shown)}
                >
                  {t("将本批加入草稿", "Add batch to draft")}
                </button>
                <button type="button" onClick={() => previewChanges(undefined)}>
                  {t("取消更新", "Cancel update")}
                </button>
              </div>
            </section>
          )}

          {!!report.length && !shown && (
            <div className="kg-stack">
              <div className="kg-alert" role="status">
                {report.map((s, i) => (
                  <div key={i}>{s}</div>
                ))}
              </div>
              {!!retry.size && (
                <div className="kg-line">
                  <button
                    type="button"
                    onClick={() => extract(list.filter((d) => retry.has(d.id)))}
                  >
                    <RotateCcw />
                    {t("仅重试失败项", "Retry failed notes")} · {retry.size}
                  </button>
                  {!!g.facts.length && (
                    <button type="button" onClick={() => go("review")}>
                      {t("核对草稿", "Review draft")}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {!!problems.length && !shown && (
            <section className="kg-decision kg-choice">
              <header className="kg-line">
                <CircleAlert />
                <strong>
                  {t("提取不完整", "Incomplete extraction")} · {problems.length}
                </strong>
              </header>
              <small>
                {t(
                  "请核对这些行，避免遗漏影响统计。",
                  "Check these rows before using totals.",
                )}
              </small>
              <div className="kg-log">
                {problems.map((s) => (
                  <div key={s.doc}>
                    <strong>
                      {docs.get(s.doc)?.title || t("来源不可用", "Unavailable")}
                    </strong>
                    <ul>
                      {s.issues?.map((v, i) => (
                        <li key={i}>{v}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => go("review")}>
                {t("核对已提取项", "Review extracted facts")}
              </button>
            </section>
          )}
          {preview && items.length === 1 && items[0].id === preview.doc ? (
            <div className="kg-paper">
              <strong>{preview.title}</strong>
              <p>
                {preview.host} ·{" "}
                {preview.model || t("模型未配置", "No model configured")}
              </p>
              <p>
                {t(
                  "将本次预览文字和以下本体字段发送给模型，可能产生费用。请核对内容。",
                  "Send the preview and the schema below to the model. Check the content. Charges may apply.",
                )}
              </p>
              {preview.partial && (
                <strong>
                  {t("仅发送下列节选", "Only the excerpt below will be sent")}
                </strong>
              )}
              <pre>{preview.text}</pre>
              <details>
                <summary>
                  {t("核对本体字段与提示", "Review schema and hints")}
                </summary>
                <pre>{JSON.stringify(schema, null, 2)}</pre>
              </details>
              <div className="kg-line">
                <button
                  type="button"
                  className="kg-primary"
                  disabled={
                    !preview.target || !preview.model || !preview.text.trim()
                  }
                  onClick={() => send(preview)}
                >
                  {t("确认发送本篇", "Send this note")}
                </button>
                <button type="button" onClick={() => show(undefined)}>
                  {t("取消", "Cancel")}
                </button>
              </div>
            </div>
          ) : (
            <>
              <small>
                {t(
                  "模型提取限单篇，先预览，确认后才会发送。",
                  "Select one note to preview. Nothing is sent until you confirm.",
                )}
              </small>
              <details className="kg-paper" open={!g.entities.length}>
                <summary>
                  {t("可识别的笔记示例", "Example note format")}
                </summary>
                <pre>
                  {t(
                    "# 项目：砚台\n负责人：许青\n\n# 活动：春季导览\n活动编号：YH-0505\n登记人数：33人\n活动日期：2026-04-08",
                    "# Project: Atlas\nOwner: Anna\n\n# Event: Spring tour\nEvent ID: YH-0505\nRegistrations: 33\nEvent date: 2026-04-08",
                  )}
                </pre>
                <button type="button" onClick={() => go("schema")}>
                  {t("查看本体定义", "See schema")}
                </button>
              </details>
            </>
          )}
        </section>
      </div>
      {g.sources.length > 0 && (
        <section className="kg-stack">
          <h3>
            {t("图谱来源", "Graph sources")} · {g.sources.length}
          </h3>
          <small>
            {t(
              "移除会清除本篇的事实和失去全部关联的主体。共享主体仅保留其余原句支持的名称，清空别名，相关事实需重新核对。保存前可撤销，原笔记保留。",
              "Removing a source clears its facts and orphaned entities. Shared entities keep only a name supported by remaining evidence, lose aliases and require renewed review. Undo before saving. The note stays intact.",
            )}
          </small>
          <div className="kg-scroll">
            {g.sources.map((s) => (
              <div key={s.doc} className="kg-line kg-entry">
                <FileText />
                <span className="kg-grow">
                  {docs.get(s.doc)?.title ||
                    t("来源不可用", "Unavailable source")}
                </span>
                <small>
                  {stale.has(s.doc)
                    ? t("来源已变更", "Changed")
                    : s.partial
                      ? t("部分处理", "Partial")
                      : t("已处理", "Processed")}
                </small>
                {confirm === s.doc ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        show(undefined);
                        change(removeSource(g, s.doc));
                        prompt("");
                      }}
                    >
                      {t("确认移除", "Confirm removal")}
                    </button>
                    <button type="button" onClick={() => prompt("")}>
                      {t("取消", "Cancel")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={!!shown}
                    onClick={() => prompt(s.doc)}
                  >
                    {t("移除来源", "Remove source")}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
