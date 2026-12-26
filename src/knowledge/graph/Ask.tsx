import { useEffect, useRef, useState } from "react";
import { ChooseSubject, type SubjectOption } from "./ChooseSubject";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  CircleCheck,
  CornerDownRight,
  Search,
  ShieldCheck,
  Undo2,
  BadgeHelp,
} from "lucide-react";
import { translate as t } from "../../i18n";
import { type Reply, fieldName } from "./model";
import { useGraph } from "./context";
import { Evidence } from "./Review";
import { followUp } from "./follow";

type Turn = { q: string; reply: Reply; revision: string; chosen?: string };
export type AskDraft = { q:string; turns:Turn[]; following:boolean };
export function Ask({
  cache,
  initial,
  autoAsk = false,
}: {
  cache?: {current: AskDraft | undefined};
  initial: string;
  autoAsk?: boolean;
}) {
  const {
    g,
    docs,
    entities,
    fields,
    projectId,
    revision,
    dirty,
    run,
    alive,
    go,
  } = useGraph();
  const input = useRef<HTMLInputElement>(null);
  const restored = initial ? undefined : cache?.current;
  const [q, fill] = useState(restored?.q ?? initial),
    [turns, remember] = useState<Turn[]>(restored?.turns ?? []),
    [following, follow] = useState(restored?.following ?? false),
    [limit, more] = useState(30);
  useEffect(()=>{if(cache) cache.current={q,turns,following};},[q,turns,following,cache]);
  const last = turns[turns.length - 1],
    turn = last?.revision === revision && !dirty ? last : undefined;
  const base = following ? turn : undefined;
  const result = !following && turn?.q === q.trim() ? turn.reply : undefined;
  const previous = base?.reply;
  const kind = entities.get(previous?.subject ?? "")?.kind;
  const choices = kind ? g.schema.fields.filter((p) => p.from === kind) : [];
  const expanded = base ? followUp(base.q, base.reply, q, choices) : "";
  const question = base ? expanded : q.trim();
  const ready = g.facts.filter((f) => f.status === "accepted");
  const examples: string[] = [];
  for (const f of ready) {
    const e = entities.get(f.subject),
      p = fields.get(f.predicate);
    if (!e || !p || p.identity || p.temporal || f.date) continue;
    const example = t(
      e.name + "的" + p.name + "是什么？",
      "What is the " + fieldName(p) + " of " + e.name + "?",
    );
    if (!examples.includes(example)) examples.push(example);
    if (examples.length === 3) break;
  }
  if (examples.length < 2)
    examples.push(
      t(
        "2026 年枫桥分馆春季活动登记人数合计多少？排除取消和并场记录。",
        "Total spring 2026 event registrations, excluding canceled and merged events?",
      ),
      t(
        "YH-0505 当天的场地由谁值班？",
        "Who was on duty at the venue on the day of YH-0505?",
      ),
    );
  const matched = new Map(g.facts.map((row) => [row.id, row]));
  const ambiguous = result?.status === "ambiguous";
  const subjects: SubjectOption[] = (result?.choices ?? []).flatMap(
    (option) => {
      const entity = entities.get(option.entityId);
      const row = matched.get(option.factId);
      const doc = row && docs.get(row.doc);
      if (!entity || !row || !doc) return [];
      return [
        {
          key: option.key,
          name: entity.name,
          kind: entity.kind,
          relevant: option.relevant,
          date: row.date,
          quote: row.quote,
          title: doc.title,
          line: row.line,
        },
      ];
    },
  );
  const rows = (ambiguous ? result?.candidates : result?.ids) ?? [];
  const includedIds=new Set(rows);
  const includedFacts=result?.aggregate ? g.facts.filter(f=>includedIds.has(f.id)) : [];
  const includedDates=[...new Set(includedFacts.map(f=>f.date).filter(Boolean))].sort();
  const labels: Record<string, string> = {
    full: t("已找到依据", "Verified sources"),
    conflict: t("依据冲突", "Conflicting sources"),
    missing: t("依据不足", "Missing evidence"),
    partial: t("仅覆盖部分资料", "Partial evidence"),
    ambiguous: t("需要区分主体", "Possible matches"),
    clarify: t("请补充条件", "Clarification needed"),
  };
  const ok = result?.status === "full";
  const review =
    result?.status === "conflict" || ambiguous || result?.status === "partial";
  function write(value: string) {
    fill(value);
    input.current?.focus();
  }
  function reset(value = "") {
    remember([]);
    follow(false);
    write(value);
    more(30);
  }
  function ask(chosen?: SubjectOption) {
    if (!question || dirty) return;
    run(async () => {
      const reply = await invoke<Reply>("graph_ask", {
        projectId,
        question,
        expected: revision,
        ...(chosen && { choice: chosen.key }),
      }).catch((error) => {
        // Don't keep showing potentially stale comparison lines on retry.
        if (alive()) remember([]);
        throw error;
      });
      if (!alive()) return;
      more(30);
      follow(false);
      fill(question);
      remember([
        ...(base ? turns.slice(-4) : []),
        { q: question, reply, revision, chosen: chosen?.title },
      ]);
    });
  }
  // Save-and-ask can finish in the same tick as mounting this tab. Wait for
  // the parent to release its save lock. StrictMode cancels its first timer.
  useEffect(() => {
    if (!autoAsk || dirty || !initial.trim()) return;
    const timer = window.setTimeout(() => ask(), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const evidence = (
    <>
      {!!rows.length && (
        <strong>
          {ambiguous
            ? t("待区分的原句", "Possible matches")
            : t("核对依据", "Supporting facts")}{" "}
          · {rows.length}
        </strong>
      )}
      {rows.slice(0, limit).map((id, i) => {
        const fact = matched.get(id);
        return fact ? <Evidence key={id} f={fact} number={i + 1} /> : null;
      })}
      {rows.length > limit && (
        <button type="button" onClick={() => more(limit + 30)}>
          {t("更多依据", "More evidence")}
        </button>
      )}
    </>
  );
  return (
    <div className="kg-wrap kg-stack kg-ask">
      <div className="kg-line">
        <h3>{t("本机问答", "Ask locally")}</h3>
        <small className="kg-line">
          <ShieldCheck />
          {t("仅查已保存的图谱 · 不调用模型", "Saved graph only · No model")}
        </small>
        {turn && (
          <button className="kg-link kg-right" onClick={() => reset()}>
            {t("新问题", "New question")}
          </button>
        )}
      </div>
      {base && (
        <div className="kg-line kg-source-question">
          <span className="kg-grow">
            {t("接着问", "Following up on")} · {base.q}
          </span>
          <button
            className="kg-link"
            onClick={() => {
              follow(false);
              write(base.q);
            }}
          >
            {t("取消追问", "Cancel follow-up")}
          </button>
        </div>
      )}
      <form
        className="kg-line kg-query"
        onSubmit={(ev) => {
          ev.preventDefault();
          ask();
        }}
      >
        <input
          className="kg-grow"
          ref={input}
          autoFocus={!!initial}
          aria-label={t("图谱问题", "Graph question")}
          maxLength={1500}
          placeholder={
            base
              ? t("输入下面的字段或季节", "Enter a field or season below")
              : t(
                  "输入主体名或编号，以及要核对的字段",
                  "Enter an entity or ID and a field",
                )
          }
          value={q}
          onChange={(ev) => fill(ev.target.value)}
        />
        <button
          type="submit"
          className="kg-primary"
          disabled={!question || dirty}
        >
          <Search />
          {t("查询图谱", "Query graph")}
        </button>
      </form>
      {last && last.revision !== revision && <small role="status">{t("图谱版本已更新，已隐藏旧答案。请重新查询。","This graph changed. Run the query again for a current answer.")}</small>}
      {dirty && (
        <div className="kg-alert">
          {t(
            "请先保存本次更改，再查询图谱。",
            "Save changes before querying the graph.",
          )}
        </div>
      )}
      {base ? (
        <div className="kg-stack">
          <div className="kg-line">
            {(previous?.aggregate
              ? t(
                  ["春季", "夏季", "秋季", "冬季"].join("|"),
                  "spring|summer|autumn|winter",
                ).split("|")
              : choices.filter((f) => !f.temporal).map(fieldName)
            )
              .filter((s) => followUp(base.q, base.reply, s, choices))
              .slice(0, 8)
              .map((s) => (
                <button
                  key={s}
                  onClick={() =>
                    write(t("那" + s + "呢？", "What about " + s + "?"))
                  }
                >
                  {s}
                </button>
              ))}
          </div>
          <div className="kg-line kg-paper" aria-live="polite">
            <CornerDownRight />
            {expanded ? (
              <>
                <span className="kg-grow">{expanded}</span>
                <button onClick={() => reset(expanded)}>
                  {t("编辑完整问题", "Edit full question")}
                </button>
              </>
            ) : (
              <span className="kg-grow">
                {q.trim()
                  ? t(
                      "无法唯一补全。请选择上方条件，或新开问题写明主体、字段和日期。",
                      "Choose a suggestion, or start a new question with a name, field and date.",
                    )
                  : t(
                      "查询前可核对补全后的问题。",
                      "Preview the full question before querying.",
                    )}
              </span>
            )}
          </div>
        </div>
      ) : result ? (
        <div className="kg-stack">
          {(!subjects.length || turns.length > 1) && (
            <div
              className={
                "kg-stack kg-paper kg-answer" + (ok ? "" : " kg-unresolved")
              }
              role="status"
            >
              <div className="kg-line">
                {ok ? <CircleCheck /> : <BadgeHelp />}
                <strong>
                  {labels[result.status ?? ""] ?? t("图谱结果", "Graph result")}
                </strong>
                {turns.length > 1 && (
                  <button
                    type="button"
                    className="kg-link kg-right"
                    onClick={() => {
                      remember(turns.slice(0, -1));
                      write(turns[turns.length - 2].q);
                      more(30);
                    }}
                  >
                    <Undo2 />
                    {t("上一问", "Previous question")}
                  </button>
                )}
              </div>
              {turn?.chosen && (
                <div className="kg-line">
                  <small>
                    {t("本次选自", "Selected for this question")} ·{" "}
                    {turn.chosen}
                  </small>
                  <button
                    type="button"
                    className="kg-link"
                    onClick={() => ask()}
                  >
                    {t("重新选择", "Choose again")}
                  </button>
                </div>
              )}
              <div>{result.text}</div>
              {result.aggregate && <div className="kg-paper">
                <small>{t("全图证据口径 · 本次引用 ","Graph evidence · Cited ")}{includedFacts.length}
                  {" · "}{t("未引用 ","Not cited ")}{g.facts.length-includedFacts.length}
                  {" · "}{t("其中待核 ","Pending among uncited ")}{g.facts.filter(f=>!includedIds.has(f.id)&&f.status==="pending").length}
                </small>
                <div>{t("所引事实生效日 ","Effective dates of cited facts ")}{includedDates.join(" · ")||t("未标明","Unspecified")}</div>
              </div>}
              <div className="kg-line">
                {ok &&
                  result.ids.length > 0 &&
                  (result.anchor ||
                    (result.aggregate &&
                      /春季|夏季|秋季|冬季|\b(spring|summer|fall|winter|autumn)\b/i.test(
                        q,
                      ))) && (
                    <button
                      onClick={() => {
                        follow(true);
                        write("");
                      }}
                    >
                      <CornerDownRight />
                      {t("继续追问", "Follow up")}
                    </button>
                  )}
                {result.status === "clarify" && (
                  <button
                    onClick={() => {
                      input.current?.focus();
                      input.current?.select();
                    }}
                  >
                    {t("修改问题", "Edit question")}
                  </button>
                )}
                {!ok &&
                  !subjects.length &&
                  result.status &&
                  result.status !== "clarify" && (
                    <button onClick={() => go(review ? "review" : "sources")}>
                      {review
                        ? t("前往核对", "Go to review")
                        : t("补充资料", "Add sources")}
                      <ArrowUpRight />
                    </button>
                  )}
              </div>
            </div>
          )}
          {ambiguous && subjects.length > 0 && (
            <ChooseSubject
              key={revision + q}
              choices={subjects}
              confirm={ask}
              cancel={() => reset(q)}
            />
          )}
          {ambiguous && subjects.length ? (
            <details className="kg-once-more">
              <summary>
                {t(
                  "查看所有原句或核对同名对象",
                  "Inspect sources or review matching records",
                )}
              </summary>
              <div className="kg-stack">
                {evidence}
                <button type="button" onClick={() => go("review")}>
                  {t("前往核对", "Go to review")}
                  <ArrowUpRight />
                </button>
              </div>
            </details>
          ) : (
            evidence
          )}
        </div>
      ) : (
        <>
          {!ready.length && (
            <div className="kg-line kg-paper">
              <span className="kg-grow">
                {t(
                  "先提取资料并核对原句，保存后就能在这里查询。",
                  "Extract notes, review their sources and save the graph to get started.",
                )}
              </span>
              <button onClick={() => go(g.facts.length ? "review" : "sources")}>
                {g.facts.length
                  ? t("前往核对", "Go to review")
                  : t("选择资料", "Choose notes")}
                <ArrowUpRight />
              </button>
            </div>
          )}
          <small>
            {t(
              "示例问法，按你的资料修改后查询",
              "Adapt these examples to your notes",
            )}
          </small>
          {examples.map((s) => (
            <button className="kg-example" key={s} onClick={() => write(s)}>
              <span className="kg-grow">{s}</span>
              <ArrowUpRight />
            </button>
          ))}
        </>
      )}
    </div>
  );
}
