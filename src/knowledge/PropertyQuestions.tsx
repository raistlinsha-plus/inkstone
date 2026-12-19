import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { LibraryDocument as Doc } from "../library";
import { translate as t } from "../i18n";
import { type Field, type Sheet, countable } from "./attributeModel";

const stamp = (v: string) => {
  const match = /^(\d{4})[-年/](\d\d?)(?=[月/-])/.exec(v);
  return match ? match[1] + "-" + match[2].padStart(2, "0") : "";
};
export function suggestFilter(q: string, fields: Field[], now = new Date()) {
  const field = [...fields]
    .sort((a, b) => b.name.length - a.name.length)
    .find((f) => q.toLowerCase().includes(f.name.toLowerCase()));
  const offset = /下个?月|next month/i.test(q)
    ? 1
    : /上个?月|last month/i.test(q)
      ? -1
      : /本月|这个月|this month/i.test(q)
        ? 0
        : null;
  const d = new Date(now.getFullYear(), now.getMonth() + (offset ?? 0), 1);
  const ym = q.match(/(\d{4})[-/年](1[0-2]|0?[1-9])(?:月|\b)/);
  const month = ym
    ? ym[1] + "-" + ym[2].padStart(2, "0")
    : offset === null
      ? ""
      : d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  const gaps = /待确认|没确认|未确认|缺失|缺少|unconfirmed|missing/i.test(q);
  const changed = /变更|冲突|不同|改过|changed|conflict/i.test(q);
  return {
    field: field?.id ?? "",
    month,
    kind:
      changed && gaps
        ? "issues"
        : changed
          ? "conflict"
          : gaps
            ? "missing"
            : "all",
  };
}
type RecordDoc = Pick<Doc, "id" | "title">;
export function groupRows<D extends RecordDoc>(
  docs: D[],
  sheet: Sheet,
  hashes: Record<string, string>,
  field: string,
  identity: string,
  date: string,
  month: string,
) {
  const read = (id: string, k: string) => {
    const c = sheet.rows[id]?.cells[k];
    return c?.locked &&
      c.origin !== "manual" &&
      countable(c, hashes[id]) &&
      c.hits.length &&
      c.hits.map((h) => h.value).join("、") === c.accepted
      ? c
      : undefined;
  };
  const groups = new Map<string, D[]>();
  for (const d of docs) {
    const c = read(d.id, identity);
    // Only a manually connected entity can group two separate documents.
    const key = c?.entity ? "entity:" + c.entity : "doc:" + d.id;
    const rows = groups.get(key) ?? [];
    rows.push(d);
    groups.set(key, rows);
  }
  const result = [];
  let outside = 0,
    undated = 0;
  for (const rows of groups.values()) {
    const dates = rows.map((d) => stamp(read(d.id, date)?.accepted ?? ""));
    if (month && !dates.includes(month)) {
      if (dates.some((x) => !x)) undated++;
      else outside++;
      continue;
    }
    const values = new Set(
      rows.map((d) => read(d.id, field)?.accepted).filter(Boolean),
    );
    const incomplete = rows.some(
      (d) =>
        !read(d.id, field) ||
        !!sheet.rows[d.id]?.partial ||
        (month && !read(d.id, date)),
    );
    result.push({
      rows,
      kind: values.size > 1 ? "conflict" : incomplete ? "missing" : "confirmed",
      label: read(rows[0].id, identity)?.accepted,
      read,
    });
  }
  return { result, undated, outside };
}
export default function PropertyQuestions({
  docs,
  sheet,
  hashes,
  open,
  busy,
}: {
  docs: Doc[];
  sheet: Sheet;
  hashes: Record<string, string>;
  open: (p: { doc: Doc; field: Field }) => void;
  busy: boolean;
}) {
  const dates = sheet.fields.filter((f) => f.kind === "date");
  const entities = sheet.fields.filter((f) => f.kind === "entity");
  const [question, ask] = useState(""),
    [filter, set] = useState({ field: "", kind: "all", month: "" });
  const [date, chooseDate] = useState(dates[0]?.id ?? ""),
    [identity, group] = useState(entities[0]?.id ?? "");
  const [limit, more] = useState(40);
  const f = sheet.fields.find((x) => x.id === filter.field);
  const { result, undated, outside } = useMemo(
    () =>
      groupRows(
        docs,
        sheet,
        hashes,
        filter.field,
        identity,
        date,
        filter.month,
      ),
    [docs, sheet, hashes, filter.field, identity, date, filter.month],
  );
  const labels = {
    all: t("全部", "All"),
    issues: t("需要核对", "Needs review"),
    confirmed: t("已核实", "Verified"),
    conflict: t("存在差异", "Conflicting"),
    missing: t("资料不全", "Missing"),
  };
  const shown = result.filter(
    (g) =>
      filter.kind === "all" ||
      filter.kind === g.kind ||
      (filter.kind === "issues" && g.kind !== "confirmed"),
  );
  return (
    <section className="attr-query">
      <h2>{t("问属性表", "Ask the table")}</h2>
      <p>
        {t(
          "仅在当前空间的本地记录中匹配字段、月份和核对状态。可直接修改下方条件。",
          "Matches fields, month and review status locally in this space. Adjust the conditions below.",
        )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          set(suggestFilter(question, sheet.fields));
          more(40);
        }}
      >
        <input
          type="search"
          value={question}
          aria-label={t("问题", "Question")}
          onChange={(e) => ask(e.target.value)}
          placeholder={t(
            "下个月哪些活动改过地点，还有哪些没确认？",
            "Which places changed next month or are missing?",
          )}
        />
        <button className="attr-primary" disabled={!question.trim()}>
          <Search />
          {t("解析条件", "Find filters")}
        </button>
      </form>
      <div className="attr-tools">
        <label>
          {t("查找", "Field")}{" "}
          <select
            value={filter.field}
            onChange={(e) => set({ ...filter, field: e.target.value })}
          >
            <option value="">{t("选择属性", "Choose field")}</option>
            {sheet.fields.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("状态", "Status")}{" "}
          <select
            value={filter.kind}
            onChange={(e) => set({ ...filter, kind: e.target.value })}
          >
            {Object.entries(labels).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("按关联分组", "Group by link")}{" "}
          <select value={identity} onChange={(e) => group(e.target.value)}>
            <option value="">{t("逐篇", "Document")}</option>
            {entities.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        {!!dates.length && (
          <select
            aria-label={t("日期属性", "Date field")}
            value={date}
            onChange={(e) => chooseDate(e.target.value)}
          >
            {dates.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        )}
        <input
          aria-label={t("月份", "Month")}
          type="month"
          value={filter.month}
          onChange={(e) => set({ ...filter, month: e.target.value })}
        />
        {filter.month && (
          <button onClick={() => set({ ...filter, month: "" })}>
            {t("不限月份", "Any month")}
          </button>
        )}
      </div>
      {!f ? (
        <p>
          {t("请指定要核对的属性。", "Choose the property you want to check.")}
        </p>
      ) : (
        <>
          <p role="status">
            {docs.length} {t("篇 · 符合条件", "notes · matches")} {shown.length}{" "}
            {t("组 · 日期未知", "groups · date unknown")} {undated} ·{" "}
            {t("其他月份", "Outside month")} {outside}
          </p>
          <p>
            {t(
              "只按手动关联的实体合并。同组任一日期符合就对比整组。差异不代表已确认发生变更，点原句复核。来源变化、手填或仅部分提取均需核对。",
              "Only explicitly linked entities are grouped. One matching date includes its whole group. Differences do not establish chronology. Recheck changed, partial or manual entries.",
            )}
          </p>
          {shown.slice(0, limit).map((g) => (
            <div className="attr-query-group" key={g.rows[0].id}>
              <strong>
                {g.label} {labels[g.kind as keyof typeof labels]}
              </strong>
              {g.rows.map((doc) => (
                <div key={doc.id}>
                  <span>{doc.title}</span>
                  {date && date !== f.id && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        open({ doc, field: dates.find((k) => k.id === date)! })
                      }
                    >
                      {g.read(doc.id, date)?.accepted ?? t("无日期", "Undated")}
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => open({ doc, field: f })}
                  >
                    {g.read(doc.id, f.id)?.accepted ?? t("待核对", "Review")}{" "}
                    {g
                      .read(doc.id, f.id)
                      ?.hits.map((h) => "L" + h.line)
                      .join(" ")}{" "}
                    ↗
                  </button>
                </div>
              ))}
            </div>
          ))}
          {shown.length > limit && (
            <button onClick={() => more(limit + 40)}>
              {t("显示更多", "Show more")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
