import { useMemo, useRef, useState, useLayoutEffect } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  Image,
  Layers,
  MessageCircle,
  Pencil,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Video,
  X,
  Minus,
} from "lucide-react";
import ModalDialog from "./ModalDialog";
import { translate as t } from "./i18n";
import { type ModelService, type ModelUse, useNames } from "./modelCatalog";
import {
  buildLibrary,
  deniedUses,
  MODELS_PER_SERVICE,
  searchKey,
  type Batch,
  type DirectorySnapshot,
} from "./modelLibrary";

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
const labelFor = (u: ModelUse) => t(...useNames[u]);
type Scope = "all" | "selected" | "changes" | "new" | "missing" | ModelUse;

export function ModelChoiceList({
  directory,
  usage,
  service,
  original,
  firstUse,
  confirm,
  setUsage,
  onBack,
  onRefresh,
  filter,
  setFilter,
  busy,
  stop,
  error,
}: {
  directory: DirectorySnapshot;
  usage: ModelUse;
  service: ModelService;
  original?: ModelService;
  firstUse: boolean;
  confirm: (picks: Batch) => void;
  setUsage: (role: ModelUse) => void;
  onBack: () => void;
  onRefresh: () => void;
  filter: string;
  setFilter: (s: string) => void;
  busy: boolean;
  stop: () => void;
  error: string;
}) {
  const [scope, setScope] = useState<Scope>("all");
  const [limit, setLimit] = useState(60);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [picks, setPicks] = useState<Batch>(() => new Map());
  const [mode, view] = useState<"list" | "preview" | "discard">("list");
  const input = useRef<HTMLInputElement>(null),
    body = useRef<HTMLDivElement>(null);
  const modeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    (mode === "list" ? input.current : modeButton.current)?.focus({
      preventScroll: true,
    });
    if (body.current) body.current.scrollTop = 0;
  }, [mode]);
  const rows = useMemo(
    () =>
      buildLibrary(
        directory.ids,
        directory.previous,
        service.models,
        original?.models ?? [],
      ).map((row) => {
        const declared = Object.hasOwn(directory.declared, row.id)
          ? directory.declared[row.id]
          : [];
        const denied = deniedUses(directory, row.id);
        return {
          ...row,
          declared,
          denied,
          caps: [
            ...new Set([...row.uses, ...declared, ...row.suggestions]),
          ].filter((u) => !denied.includes(u)),
        };
      }),
    [directory, service.models, original],
  );
  type Row = (typeof rows)[number];
  const counts = useMemo(() => {
    const result: Record<Scope, number> = {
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
      for (const role of r.caps) result[role]++;
    }
    return result;
  }, [rows]);
  const groups = useMemo(() => {
    const map = new Map<string, Row[]>(),
      query = searchKey(filter);
    for (const row of rows) {
      if (query && !row.key.includes(query)) continue;
      if (scope === "changes" && !row.added.length && !row.removed.length)
        continue;
      if (scope === "selected" && !row.uses.length) continue;
      if (scope === "new" && !row.fresh) continue;
      if (scope === "missing" && !row.missing) continue;
      if (
        allUses.includes(scope as ModelUse) &&
        !row.caps.includes(scope as ModelUse)
      )
        continue;
      const family = map.get(row.family);
      if (family) family.push(row);
      else map.set(row.family, [row]);
    }
    return Array.from(map);
  }, [scope, filter, rows]);

  const matches = useMemo(() => groups.flatMap(([, items]) => items), [groups]);
  const assigned = (r: Row) => r.uses.includes(usage);
  const selectable = (r: Row) =>
    !r.missing && !assigned(r) && !r.denied.includes(usage);
  const selected = (r: Row) => !!picks.get(r.id)?.includes(usage);
  const filtered = matches.filter(selectable);
  const filteredOut =
    picks.size - matches.filter((r) => picks.has(r.id)).length;
  const saved = useMemo(
    () => new Set(service.models.map((m) => m.id)),
    [service.models],
  );
  const additions = [...picks.keys()].filter((id) => !saved.has(id)).length;
  const overflow = Math.max(
    service.models.length + additions - MODELS_PER_SERVICE,
    0,
  );
  const conflicts = new Set(
    [...picks]
      .filter(([id, roles]) =>
        roles.some((u) => deniedUses(directory, id).includes(u)),
      )
      .map(([id]) => id),
  );
  const unknown = useMemo(() => {
    const current = new Set(directory.ids);
    return new Set([...picks.keys()].filter((id) => !current.has(id)));
  }, [directory.ids, picks]);
  const remove = (id: string) =>
    setPicks((old) => {
      const next = new Map(old);
      next.delete(id);
      return next;
    });
  function toggle(batch: Row[]) {
    if (!batch.length || busy) return;
    if (firstUse) {
      if (
        service.models.length >= MODELS_PER_SERVICE &&
        !saved.has(batch[0].id)
      )
        return;
      confirm(new Map([[batch[0].id, ["chat"]]]));
      return;
    }
    const removeUse = batch.every(selected);
    const next = new Map(picks);
    for (const row of batch) {
      const uses = next.get(row.id) ?? [];
      const updated = removeUse
        ? uses.filter((u) => u !== usage)
        : [...new Set([...uses, usage])];
      if (updated.length) next.set(row.id, updated);
      else next.delete(row.id);
    }
    setPicks(next);
  }
  const reset = () => {
    if (body.current) body.current.scrollTop = 0;
    setLimit(60);
    setFolded(new Set());
  };
  const show = (s: Scope) => {
    setScope(s);
    reset();
  };
  function leave() {
    if (mode !== "list") view("list");
    else if (picks.size) view("discard");
    else onBack();
  }
  const marker = (batch: Row[]) => {
    const some = batch.some(selected);
    return (
      <span className="mc-marker" aria-hidden="true" data-active={some}>
        {some &&
          (batch.every(selected) ? <Check size={12} /> : <Minus size={12} />)}
      </span>
    );
  };
  let remaining = limit;
  const visible =
    mode === "list" &&
    groups.map(([family, items]) => {
      if (remaining <= 0) return null;
      const closed = folded.has(family);
      const part = closed ? [] : items.slice(0, remaining);
      remaining -= closed ? 1 : items.length;
      const batch = items.filter(selectable);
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
              {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              {family} <small>{items.length}</small>
            </button>
            {!firstUse && batch.length > 1 && (
              <button
                type="button"
                aria-label={t("选择整组", "Select family") + " · " + family}
                onClick={() => toggle(batch)}
              >
                {marker(batch)} {t("整组", "Family")} {batch.length}
              </button>
            )}
          </div>
          {part.map((row) => {
            const disabled =
              !selectable(row) ||
              (firstUse &&
                service.models.length >= MODELS_PER_SERVICE &&
                !saved.has(row.id));
            return (
              <button
                key={row.id}
                type="button"
                aria-label={row.id}
                title={row.id + " · " + labelFor(usage)}
                aria-pressed={selected(row) || assigned(row)}
                disabled={disabled}
                className="mc-library-option"
                onClick={() => toggle([row])}
              >
                {assigned(row) ? <Check size={15} /> : marker([row])}
                <span className="mc-library-id">
                  {row.id}
                  <small>
                    {[
                      row.missing
                        ? t("本次未列出", "Not listed")
                        : row.fresh
                          ? t("新上架", "New")
                          : "",
                      ...row.denied
                        .filter((u) => u === usage || row.uses.includes(u))
                        .map(
                          (u) =>
                            t("服务声明不支持", "Unavailable from provider") +
                            " · " +
                            labelFor(u),
                        ),
                      ...row.added.map((u) => "+ " + labelFor(u)),
                      ...row.removed.map((u) => "− " + labelFor(u)),
                      ...(picks.get(row.id) ?? []).map(
                        (u) => t("已选", "Picked") + " · " + labelFor(u),
                      ),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <span className="mc-caps">
                  {!row.caps.length ? (
                    <small>{t("用途未知", "Unknown")}</small>
                  ) : (
                    row.caps.map((u) => {
                      const [Icon, cn, en] = tools[u];
                      const tip =
                        (row.uses.includes(u)
                          ? t("已添加", "Added")
                          : row.declared.includes(u)
                            ? t("服务声明", "Declared")
                            : t("按名称推测", "Inferred")) +
                        " · " +
                        t(cn, en);
                      return (
                        <span
                          key={u}
                          data-active={row.uses.includes(u)}
                          title={tip}
                          aria-label={tip}
                        >
                          <Icon size={13} />
                          {t(cn, en)}
                        </span>
                      );
                    })
                  )}
                </span>
                {assigned(row) && <small>{t("已添加", "Added")}</small>}
              </button>
            );
          })}
        </div>
      );
    });
  return (
    <ModalDialog
      label={t("发现模型", "Discover models")}
      className="mc-drawer"
      backdropClassName="mc-cover"
      busy={busy}
      onClose={leave}
    >
      <section className="mc-library" aria-label={t("模型库", "Model library")}>
        <div className="mc-library-head">
          <div className="mc-title">
            {mode !== "list" && (
              <button type="button" ref={modeButton} onClick={leave}>
                <ArrowLeft size={15} />
                {t("返回", "Back")}
              </button>
            )}
            <h3 title={service.name}>
              {mode === "preview"
                ? t("预览添加", "Review additions")
                : t("发现模型", "Discover models")}{" "}
              · {service.name}
            </h3>
            {busy ? (
              <button type="button" onClick={stop}>
                {t("停止测试", "Stop test")}
              </button>
            ) : (
              mode === "list" && (
                <>
                  <button
                    className="button small"
                    type="button"
                    onClick={onRefresh}
                  >
                    <RefreshCw size={13} />
                    {t("同步", "Sync")}
                  </button>
                  <button
                    type="button"
                    onClick={leave}
                    aria-label={t("关闭目录", "Close directory")}
                  >
                    <X size={17} />
                  </button>
                </>
              )
            )}
          </div>
          {mode === "list" && (
            <>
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
                  value={allUses.includes(scope as ModelUse) ? "all" : scope}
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
                    {t("本次未列出", "Not listed")} {counts.missing}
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
                      title={labelFor(u)}
                      aria-label={
                        t("只看推荐", "Suggested") + " · " + labelFor(u)
                      }
                      aria-pressed={scope === u}
                      onClick={() => show(scope === u ? "all" : u)}
                    >
                      <Icon size={14} />
                      {t(cn, en)} <small>{counts[u]}</small>
                    </button>
                  );
                })}
              </div>
              <div className="mc-library-tools mc-assignment">
                {!firstUse && (
                  <button
                    type="button"
                    disabled={!filtered.length || busy}
                    onClick={() => toggle(filtered)}
                  >
                    {marker(filtered)}
                    {t("全选可添加项", "Select available")} ({filtered.length})
                  </button>
                )}
                {!firstUse && (
                  <label>
                    {t("添加为", "Assign as")}{" "}
                    <select
                      aria-label={t("模型用途", "Model use")}
                      value={usage}
                      onChange={(e) => setUsage(e.target.value as ModelUse)}
                    >
                      {allUses.map((u) => (
                        <option key={u} value={u}>
                          {labelFor(u)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <small>
                  {firstUse
                    ? t("选一个用于首次问答", "Choose one model for chat")
                    : t(
                        "能力来自服务声明或名称推测，未实测",
                        "Declared or inferred, not verified",
                      )}
                </small>
              </div>
              {(directory.partial || directory.duplicates > 0) && (
                <small className="mc-notice">
                  {directory.partial &&
                    t(
                      "目录不完整，仅读取首批最多 2,000 项。可手动添加 ID。",
                      "Partial directory, up to 2,000 entries. Add other IDs manually.",
                    )}
                  {directory.duplicates > 0 &&
                    " " +
                      t("已去重", "Duplicates skipped") +
                      " " +
                      directory.duplicates}
                </small>
              )}
              {!!directory.invalidIds && (
                <small className="mc-notice">
                  {t(
                    "已跳过无效模型 ID（最多 256 个 UTF-8 字节）",
                    "Invalid IDs skipped (limit 256 UTF-8 bytes)",
                  )}{" "}
                  · {directory.invalidIds}
                </small>
              )}
              {error && <small role="alert">{error}</small>}
            </>
          )}
        </div>
        <div className="mc-library-body" ref={body}>
          {mode === "discard" ? (
            <p>
              {t(
                "关闭会放弃尚未确认的模型选择。",
                "Closing discards your pending selection.",
              )}
            </p>
          ) : mode === "preview" ? (
            <>
              <p>
                {t(
                  "仅添加到当前服务草稿，默认模型保持不变。保存设置后生效。",
                  "Add to this provider draft only. Defaults stay unchanged. Save settings to apply.",
                )}
              </p>
              {[...picks].map(([id, uses]) => (
                <div key={id} className="mc-pick">
                  <span className="mc-library-id">
                    {id}
                    <small>
                      {uses.map(labelFor).join(" · ")}
                      {conflicts.has(id) &&
                        t(
                          " · 服务已声明不支持，请移除",
                          " · Provider no longer supports this use. Remove it.",
                        )}
                      {unknown.has(id)
                        ? t(
                            " · 同步后未列出，请移除或手动添加",
                            " · No longer listed. Remove or add manually.",
                          )
                        : saved.has(id)
                          ? t(" · 补充用途", " · Additional use")
                          : ""}
                    </small>
                  </span>
                  <button
                    onClick={() => remove(id)}
                    aria-label={t("取消选择", "Deselect") + " " + id}
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </>
          ) : (
            <>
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
                  (n, [family, items]) =>
                    n + (folded.has(family) ? 1 : items.length),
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
            </>
          )}
        </div>
        <div className="mc-library-summary">
          {mode === "discard" ? (
            <>
              <button type="button" onClick={leave}>
                {t("继续选择", "Keep selecting")}
              </button>
              <button type="button" className="button" onClick={onBack}>
                {t("放弃选择", "Discard")}
              </button>
            </>
          ) : (
            <>
              <span aria-live="polite">
                {!firstUse && (
                  <>
                    {t("已选", "Selected")} {picks.size}
                    {filteredOut > 0 &&
                      " · " + t("筛选外", "Outside filter") + " " + filteredOut}
                    {" · "}
                  </>
                )}
                {t("已添加", "Added")} {service.models.length} /{" "}
                {MODELS_PER_SERVICE}
                {overflow > 0 &&
                  " · " + t("超出上限", "Over limit by") + " " + overflow}
              </span>
              {firstUse ? (
                <button
                  type="button"
                  className="button"
                  onClick={onBack}
                  disabled={busy}
                >
                  {t("返回", "Back")}
                </button>
              ) : (
                <>
                  {!!picks.size && (
                    <button
                      type="button"
                      onClick={() => {
                        setPicks(new Map());
                        view("list");
                      }}
                    >
                      {t("清空选择", "Clear selection")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button primary"
                    disabled={
                      busy ||
                      !picks.size ||
                      (mode === "preview" &&
                        (overflow > 0 ||
                          unknown.size > 0 ||
                          conflicts.size > 0))
                    }
                    onClick={() =>
                      mode === "list" ? view("preview") : confirm(picks)
                    }
                  >
                    {mode === "list"
                      ? t("预览添加", "Review additions")
                      : t("确认添加", "Confirm additions")}
                    <ChevronRight size={14} />
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </section>
    </ModalDialog>
  );
}
