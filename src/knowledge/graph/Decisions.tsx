import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  GitMerge,
  Split,
  Clock3,
  CircleAlert,
} from "lucide-react";
import { translate as t } from "../../i18n";
import {
  merge,
  separate,
  labels,
  fieldName,
  typeName,
  review,
  type Fact,
  type Entity,
} from "./model";
import { matches } from "./identity";
import { useGraph } from "./context";
import "./review.css";

export function SourceLink({ f }: { f: Fact }) {
  const { docs, open } = useGraph();
  const doc = docs.get(f.doc);
  return (
    <button
      type="button"
      className="kg-link kg-cite"
      disabled={!doc}
      onClick={() => doc && open(doc, f)}
    >
      <ArrowUpRight />
      {doc?.title || t("来源不可用", "Unavailable")} · {t("行", "Line")}{" "}
      {f.line}
    </button>
  );
}
function PairSide({ e, rows }: { e: Entity; rows: Fact[] }) {
  const { fields } = useGraph();
  const anchor = rows.find((f) => f.predicate === "registered") ?? rows[0];
  return (
    <div className="kg-side">
      <div className="kg-line">
        <strong>{e.name}</strong>
        <small>
          {typeName(e.kind)} · {e.id.slice(-6)}
        </small>
      </div>
      <blockquote>{anchor.quote}</blockquote>
      <SourceLink f={anchor} />
      {rows.length > 1 && (
        <details>
          <summary>
            {t("更多相关事实", "More facts")} · {rows.length - 1}
          </summary>
          {rows
            .filter((f) => f !== anchor)
            .slice(0, 20)
            .map((f) => (
              <div key={f.id} className="kg-side-row">
                <small>
                  {fieldName(fields.get(f.predicate))} · {labels()[f.status]}
                </small>
                <blockquote>{f.quote}</blockquote>
                <SourceLink f={f} />
              </div>
            ))}
        </details>
      )}
    </div>
  );
}
export function IdentityQueue({search=""}:{search?:string}) {
  const { g, change, notify, entities } = useGraph();
  const suggestions = useMemo(() => matches(g), [g]);
  const [deferred, defer] = useState<Set<string>>(new Set());
  const [confirm, set] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const list = suggestions.filter(m=>!deferred.has(m.id) &&
    (!query || [m.left,m.right].some(e=>[e.name,...e.aliases].some(v=>v.toLocaleLowerCase().includes(query)))));

  const pair = list[0];
  const apart =
    g.schema.separate?.filter(([a, b]) => entities.has(a) && entities.has(b)) ??
    [];
  if (!suggestions.length && !apart.length) return null;
  const reason =
    pair &&
    {
      name: t("同名或共用别名", "Matching name or alias"),
      key: t("识别字段相同", "Matching identity field"),
      correction: t(
        "更正单与场次有共同线索",
        "A correction may refer to this event",
      ),
    }[pair.reason];
  function join() {
    if (!pair) return;
    try {
      change(
        merge(g, pair.right.id, pair.left.id, true),
        t(
          "已合并。请核对冲突与新增关系，保存前可撤销。",
          "Merged. Review conflicts and new links. Undo is available until saved.",
        ),
      );
      set("");
    } catch (e) {
      notify(String(e));
    }
  }
  return (
    <>
      <small>{t("同名与关联待核 ","Identity checks ")}{suggestions.length} · {t("匹配 ","Matching ")}{list.length}</small>
      {!!suggestions.length && (list.length>0 || !query) && (
        <section className="kg-decision kg-pair">
          <header className="kg-line">
            <GitMerge />
            <strong>{t("是否为同一主体？", "Same entity?")}</strong>
            <small>{reason}</small>
            <small className="kg-right">
              {t("待判断", "To check")} · {list.length}
              {suggestions.length >= 1000 ? "+" : ""}
            </small>
          </header>
          {pair && (
            <>
              <small>{t("标为不同主体会保留两边事实。合并只调整当前图谱，保存前可逐步撤销。","Keeping both preserves their facts. Merging changes this graph. Undo is available before saving.")}</small>
              <div className="kg-sides">
                <PairSide e={pair.left} rows={pair.a} />
                <PairSide e={pair.right} rows={pair.b} />
              </div>
              {confirm === pair.id ? (
                <div className="kg-line">
                  <small className="kg-grow">
                    {t(
                      "保留「" +
                        pair.left.name +
                        "」，合入 " +
                        pair.b.length +
                        " 条相关事实。保留历史，冲突值需单独裁决。",
                      "Keep “" +
                        pair.left.name +
                        "” and link " +
                        pair.b.length +
                        " related facts. History stays, conflicting values require a separate decision.",
                    )}
                  </small>
                  <button type="button" onClick={() => set("")}>
                    {t("返回比对", "Back")}
                  </button>
                  <button type="button" className="kg-primary" onClick={join}>
                    <Check />
                    {t("确认关联", "Confirm link")}
                  </button>
                </div>
              ) : (
                <div className="kg-line">
                  <button
                    type="button"
                    className="kg-primary"
                    onClick={() => set(pair.id)}
                  >
                    <GitMerge />
                    {t("同一主体", "Same entity")}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      change(
                        separate(g, pair.left.id, pair.right.id),
                        t(
                          "已记为不同主体，保存后不再提示这一对。",
                          "Marked distinct. Save to remember this choice.",
                        ),
                      )
                    }
                  >
                    <Split />
                    {t("不同主体", "Different entities")}
                  </button>
                  <button
                    type="button"
                    className="kg-link kg-right"
                    onClick={() => defer(new Set([...deferred, pair.id]))}
                  >
                    <Clock3 />
                    {t("稍后再看", "Decide later")}
                  </button>
                </div>
              )}
            </>
          )}
          {deferred.size > 0 && (
            <button
              type="button"
              className="kg-link"
              onClick={() => defer(new Set())}
            >
              {t("查看暂缓的关联", "Revisit skipped links")} · {deferred.size}
            </button>
          )}
        </section>
      )}
      {apart.length > 0 && (
        <details className="kg-distinct">
          <summary>
            {t("已区分的主体", "Marked distinct")} · {apart.length}
          </summary>
          {apart.map(([a, b]) => (
            <div className="kg-line" key={JSON.stringify([a, b])}>
              <small>
                {entities.get(a)?.name} · {a.slice(-6)} /{" "}
                {entities.get(b)?.name} · {b.slice(-6)}
              </small>
              <button
                type="button"
                className="kg-link"
                onClick={() => change(separate(g, a, b, false))}
              >
                {t("重新比对", "Compare again")}
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
export function Conflict({ rows }: { rows: Fact[] }) {
  const { g, fields, entities, change } = useGraph();
  const [selection, choose] = useState("");
  const selected = rows.find((f) => f.id === selection);
  const first = rows[0],
    field = fields.get(first.predicate);
  const value = (f: Fact) =>
    f.object
      ? entities.get(f.object)?.name
      : f.value +
        (field?.unit && !f.value.endsWith(field.unit) ? " " + field.unit : "");
  const others = rows.filter(
    (f) =>
      selected && (f.value !== selected.value || f.object !== selected.object),
  );
  const history = others.filter((f) => f.status === "accepted").length;
  return (
    <article className="kg-decision kg-choice">
      <header className="kg-line">
        <CircleAlert />
        <strong>
          {entities.get(first.subject)?.name} · {fieldName(field)}
        </strong>
        {first.date && <small>{first.date}</small>}
        <small className="kg-right">
          {t("单值冲突", "Conflicting values")} · {rows.length}
        </small>
      </header>
      <div className="kg-sides">
        {rows.map((f) => (
          <div key={f.id} className="kg-side" data-chosen={selected === f}>
            <div className="kg-line">
              <strong>{value(f)}</strong>
              <small>
                {labels()[f.method]} · {labels()[f.status]}
              </small>
            </div>
            <blockquote>{f.quote}</blockquote>
            <SourceLink f={f} />
            <button
              type="button"
              aria-pressed={selected === f}
              onClick={() => choose(f.id)}
            >
              {selected === f && <Check />}
              {t("选为当前值", "Select value")} · {value(f)}
            </button>
          </div>
        ))}
      </div>
      {selected ? (
        <div className="kg-line">
          <small className="kg-grow">
            {t(
              "将 " +
                value(selected) +
                " 设为当前值，" +
                history +
                " 条已确认旧值转为历史，拒绝 " +
                (others.length - history) +
                " 条相冲突的候选。",
              "Set " +
                value(selected) +
                " as current. Archive " +
                history +
                " confirmed alternatives and reject " +
                (others.length - history) +
                " conflicting candidates.",
            )}
          </small>
          <button type="button" onClick={() => choose("")}>
            {t("取消", "Cancel")}
          </button>
          <button
            type="button"
            className="kg-primary"
            onClick={() =>
              change(
                review(g, new Set([selected.id]), "accepted", true),
                t(
                  "已更新当前值。保存前可撤销。",
                  "Current value updated. Undo is available until saved.",
                ),
              )
            }
          >
            {t("确认当前值", "Confirm current value")}
          </button>
        </div>
      ) : (
        <small>
          {t(
            "对照原句后选择当前值。不确定时可以直接保留待核。",
            "Check each source before choosing a value. Leave unresolved if unsure.",
          )}
        </small>
      )}
    </article>
  );
}
