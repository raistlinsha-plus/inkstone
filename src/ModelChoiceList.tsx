import { useState, useMemo, useLayoutEffect, useRef } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CirclePlus,
  Eye,
  Image,
  Layers,
  MessageCircle,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Video,
} from "lucide-react";
import { translate as t } from "./i18n";
import { type ModelService, type ModelUse, useNames } from "./modelCatalog";
import { buildLibrary, searchKey } from "./modelLibrary";

const tools = {
  chat: [MessageCircle, "问答", "Chat"],
  vision: [Eye, "读图", "Vision"],
  generation: [Image, "生图", "Generate"],
  edit: [Pencil, "改图", "Edit"],
  video: [Video, "视频", "Video"],
  embedding: [Layers, "向量", "Embed"],
  rerank: [SlidersHorizontal, "重排", "Rerank"],
} as const;
const allUses = Object.keys(tools) as ModelUse[];
type Scope = "all" | "selected" | "changes" | "new" | "missing" | ModelUse;
export function ModelChoiceList({
  ids,
  previous,
  usage,
  service,
  original,
  firstUse,
  assign,
  setUsage,
  onBack,
  onRefresh,
  filter,
  setFilter,
}: {
  ids: string[];
  previous: string[];
  usage: ModelUse;
  service: ModelService;
  original?: ModelService;
  firstUse: boolean;
  assign: (ids: string[], add: boolean) => void;
  setUsage: (role: ModelUse) => void;
  onBack: () => void;
  onRefresh: () => void;
  filter: string;
  setFilter: (s: string) => void;
}) {
  const [scope, setScope] = useState<Scope>("all");
  const [limit, setLimit] = useState(60);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const input = useRef<HTMLInputElement>(null),
    body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  const rows = useMemo(
    () => buildLibrary(ids, previous, service.models, original?.models ?? []),
    [ids, previous, service.models, original],
  );
  const counts = useMemo(() => {
    const result = {
      all: rows.length,
      new: 0,
      missing: 0,
      changes: 0,
      selected: 0,
      chat: 0,
      generation: 0,
      edit: 0,
      vision: 0,
      rerank: 0,
      video: 0,
      embedding: 0,
    };
    for (const r of rows) {
      if (r.fresh) result.new++;
      if (r.missing) result.missing++;
      if (r.added.length || r.removed.length) result.changes++;
      if (r.uses.length) result.selected++;
      for (const role of new Set([...r.uses, ...r.suggestions])) result[role]++;
    }
    return result;
  }, [rows]);
  const groups = useMemo(() => {
    const map = new Map<string, typeof rows>();
    const query = searchKey(filter);
    for (const row of rows) {
      if (query && !row.key.includes(query)) continue;
      if (scope === "changes" && !row.added.length && !row.removed.length)
        continue;
      if (scope === "selected" && !row.uses.length) continue;
      if (scope === "new" && !row.fresh) continue;
      if (scope === "missing" && !row.missing) continue;
      if (
        !["all", "changes", "selected", "new", "missing"].includes(scope) &&
        !row.suggestions.includes(scope as ModelUse) &&
        !row.uses.includes(scope as ModelUse)
      )
        continue;
      const family = map.get(row.family);
      if (family) family.push(row);
      else map.set(row.family, [row]);
    }
    return Array.from(map);
  }, [scope, filter, rows]);
  const reset = () => {
    if (body.current) body.current.scrollTop = 0;
    setLimit(60);
    setFolded(new Set());
  };
  const show = (s: Scope) => {
    setScope(s);
    reset();
  };
  const changeUse = (u: ModelUse) => {
    setUsage(u);
    show("all");
  };
  const roleName = (r: ModelUse) => t(...useNames[r]);
  let remaining = limit;
  const visible = groups.map(([family, items]) => {
    if (remaining <= 0) return null;
    const closed = folded.has(family);
    const part = closed ? [] : items.slice(0, remaining);
    remaining -= closed ? 1 : items.length;
    const toAdd = items.filter(
      (r) =>
        !r.missing && !r.uses.includes(usage) && r.suggestions.includes(usage),
    );
    const assigned = items.filter((r) => r.uses.includes(usage));
    const batch = toAdd.length ? toAdd : assigned;
    const batchLabel =
      (toAdd.length
        ? t("添加推荐", "Add suggested")
        : t("移除用途", "Remove use")) +
      " · " +
      roleName(usage) +
      " (" +
      batch.length +
      ")";
    return (
      <div className="mc-family" key={family}>
        <div className="mc-family-title">
          <button
            type="button"
            aria-expanded={!closed}
            onClick={() =>
              setFolded((prev) => {
                const next = new Set(prev);
                if (closed) next.delete(family);
                else next.add(family);
                return next;
              })
            }
          >
            {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}{" "}
            {family} <small>{items.length}</small>
          </button>
          {!firstUse && items.length > 1 && batch.length > 0 && (
            <button
              type="button"
              title={batchLabel}
              aria-label={batchLabel + " · " + family}
              onClick={() =>
                assign(
                  batch.map((r) => r.id),
                  !!toAdd.length,
                )
              }
            >
              {toAdd.length ? <CirclePlus size={14} /> : <Minus size={14} />}
              {toAdd.length
                ? t("添加推荐", "Add suggested")
                : t("移除用途", "Remove use")}{" "}
              {batch.length}
            </button>
          )}
        </div>
        {part.map((row) => {
          const selected = row.uses.includes(usage);
          const label =
            (selected ? t("移除用途", "Remove use") : t("添加", "Add")) +
            " · " +
            roleName(usage);
          const caps = [...new Set([...row.uses, ...row.suggestions])];
          return (
            <button
              key={row.id}
              type="button"
              aria-label={row.id}
              title={label + " · " + row.id}
              aria-pressed={selected}
              className="mc-library-option"
              onClick={() => assign([row.id], !selected)}
            >
              <span className="mc-library-id">
                {row.id}
                {(row.missing ||
                  row.fresh ||
                  row.added.length + row.removed.length > 0) && (
                  <small>
                    {[
                      row.missing
                        ? t("目录未列出", "Not listed")
                        : row.fresh
                          ? t("新上架", "New")
                          : "",
                      ...row.added.map((u) => "+ " + roleName(u)),
                      ...row.removed.map((u) => "− " + roleName(u)),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                )}
              </span>
              <span className="mc-caps">
                {!caps.length ? (
                  <small>{t("用途未知", "Unknown")}</small>
                ) : (
                  caps.map((u) => {
                    const [Icon, cn, en] = tools[u];
                    const tip =
                      (row.uses.includes(u)
                        ? t("已添加", "Added")
                        : t("按名称推荐", "Suggested")) +
                      " · " +
                      t(cn, en);
                    return (
                      <span
                        data-active={row.uses.includes(u)}
                        key={u}
                        title={tip}
                        aria-label={tip}
                      >
                        <Icon size={14} />
                      </span>
                    );
                  })
                )}
              </span>
              {selected ? <Check size={16} /> : <Plus size={16} />}
            </button>
          );
        })}
      </div>
    );
  });
  return (
    <section className="mc-library" aria-label={t("模型库", "Model library")}>
      <div className="mc-library-head">
        <div className="mc-title">
          <button type="button" className="mc-return" onClick={onBack}>
            <ArrowLeft size={15} />
            {t("返回", "Back")}
          </button>
          <h3>
            {service.name} · {t("模型库", "Models")}
          </h3>
          <button className="button small" type="button" onClick={onRefresh}>
            <RefreshCw size={13} />
            {t("同步", "Sync")}
          </button>
        </div>
        <div className="mc-library-tools">
          <label className="mc-find">
            <Search size={15} />
            <input
              ref={input}
              type="search"
              aria-label={t("筛选服务端模型", "Filter remote models")}
              placeholder={t(
                "搜索模型、ID 或系列…",
                "Search model, ID or family…",
              )}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                reset();
              }}
            />
          </label>
          <select
            aria-label={t("目录范围", "Catalog view")}
            value={
              ["selected", "changes", "new", "missing"].includes(scope)
                ? scope
                : "all"
            }
            onChange={(e) => show(e.target.value as Scope)}
          >
            <option value="all">
              {t("全部", "All")} {counts.all}
            </option>
            <option value="selected">
              {t("已添加", "Added")} {counts.selected}
            </option>
            <option value="new">
              {t("新上架", "New")} {counts.new}
            </option>
            <option value="missing">
              {t("目录未列出", "Not listed")} {counts.missing}
            </option>
            <option value="changes">
              {t("本次变更", "Changes")} {counts.changes}
            </option>
          </select>
        </div>
        <div className="mc-library-tabs">
          <button
            type="button"
            aria-pressed={scope === "all"}
            onClick={() => show("all")}
          >
            {t("全部", "All")} <small>{counts.all}</small>
          </button>
          {(firstUse ? ["chat" as const] : allUses).map((u) => {
            const [Icon, cn, en] = tools[u];
            return (
              <button
                key={u}
                type="button"
                title={roleName(u)}
                aria-label={t("只看推荐", "Suggested") + " · " + roleName(u)}
                aria-pressed={scope === u}
                onClick={() => {
                  setUsage(u);
                  show(scope === u ? "all" : u);
                }}
              >
                <Icon size={14} />
                {t(cn, en)} <small>{counts[u]}</small>
              </button>
            );
          })}
        </div>
        <div className="mc-library-tools mc-assignment">
          <label>
            {t("添加为", "Assign as")}{" "}
            <select
              aria-label={t("模型用途", "Model use")}
              value={usage}
              onChange={(e) => changeUse(e.target.value as ModelUse)}
            >
              {(firstUse ? ["chat" as const] : allUses).map((u) => (
                <option key={u} value={u}>
                  {roleName(u)}
                </option>
              ))}
            </select>
          </label>
          <small>
            {t(
              "按名称推测用途 · 高亮表示已添加，返回后可测试",
              "Inferred from names · Highlighted uses are assigned. Go back to test.",
            )}
          </small>
        </div>
      </div>
      <div ref={body} className="mc-library-body">
        {visible}
        {!groups.length && (
          <p>
            {t(
              "没有匹配的模型。可调整筛选，或返回手动添加 ID。",
              "No matches. Change filters or go back to add an ID.",
            )}
          </p>
        )}
        {remaining <= 0 &&
          groups.reduce(
            (n, [name, items]) => n + (folded.has(name) ? 1 : items.length),
            0,
          ) > limit && (
            <button
              type="button"
              className="button small"
              onClick={() => setLimit((v) => v + 100)}
            >
              {t("显示更多", "Show more")}
            </button>
          )}
      </div>
      <div className="mc-library-summary">
        <span>
          {t("已添加", "Added")} {counts.selected} / 512
        </span>
        <button
          type="button"
          aria-pressed={scope === "changes"}
          onClick={() => show(scope === "changes" ? "all" : "changes")}
        >
          {t("本次变更", "Changes")} {counts.changes}
        </button>
        <button type="button" className="button small" onClick={onBack}>
          {t("返回测试模型", "Back to tests")}
        </button>
      </div>
    </section>
  );
}
