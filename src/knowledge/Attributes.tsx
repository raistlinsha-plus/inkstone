import { KnowledgeSelect } from "./KnowledgeSelect";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  ChevronRight,
  FileText,
  Network,
  Plus,
  TableProperties,
  Undo2,
  X,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t } from "../i18n";
import type { LibraryDocument as Doc } from "../library";
import {
  type Source,
  type Sheet,
  type Hit,
  type Field,
  type Cell,
  validValue,
  extract,
  newField,
  evidence,
  countable,
  csvCell,
  schema,
} from "./attributeModel";
import "./attributes.css";
import ExtractionResume, {
  useExtractionSession,
  type Continuation,
} from "./ExtractionResume";
import { LoadState } from "./graph/LoadState";
import PropertyQuestions from "./PropertyQuestions";

const kinds = () => ({
  text: t("文本", "Text"),
  number: t("数字与单位", "Number"),
  boolean: t("是非", "Boolean"),
  date: t("日期与时间", "Date / time"),
  select: t("单选", "Choice"),
  multi: t("多值", "Multiple"),
  entity: t("实体", "Entity"),
});
function templates() {
  const F = newField;
  return [
    [
      F(t("活动编号", "Event ID"), "entity"),
      F(t("开始时间", "Starts"), "date"),
      F(t("地点", "Place"), "entity"),
      F(t("领读人", "Host"), "multi"),
      F(
        t("资料类型", "Type"),
        "select",
        t("初版通知,变更通知,会议纪要", "Notice,Update,Minutes"),
      ),
    ],
    [
      F(t("书名", "Book"), "entity"),
      F(t("作者", "Author"), "entity"),
      F(t("主题", "Topics"), "multi"),
      F(t("评分", "Rating"), "number"),
    ],
    [
      F(t("项目", "Project"), "entity"),
      F(t("负责人", "Owner"), "entity"),
      F(t("结论", "Finding")),
      F(t("报告日期", "Report date"), "date"),
    ],
  ];
}
type Response = { revision: string; value: Sheet; resumable?: boolean };
type Item = { doc: Doc; source: Source };
type Point = { doc: Doc; field: Field };
const title = (d: Doc) => d.title.replace(/\.(markdown|md|txt)$/i, "");
const empty: Sheet = { rows: {}, fields: [] };
export default function Attributes({
  docs,
  projectId,
  onClose,
  onOpen,
  initial,
  onMap,
}: {
  docs: Doc[];
  projectId: string;
  onClose: () => void;
  onOpen: (d: Doc) => void;
  initial: string[];
  onMap?: (ids: string[]) => void;
}) {
  const [sheet, setSheet] = useState<Sheet>(empty),
    revision = useRef(""),
    [undo, setUndo] = useState<Sheet>(),
    [busy, setBusy] = useState(true);
  const [query, search] = useState(""),
    [filter, setFilter] = useState(""),
    [sort, order] = useState(""),
    [limit, more] = useState(60);
  const [hashes, setHashes] = useState<Record<string, string>>({}),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [checked, select] = useState(
      new Set(initial.filter((id) => docs.some((d) => d.id === id))),
    );
  const [message, say] = useState(""),
    [field, edit] = useState<Field>(),
    [point, inspect] = useState<Point>(),
    [value, fill] = useState(""),
    [source, show] = useState<Source>(),
    [asking, askTable] = useState(false),
    [graph, explore] = useState(false),
    [focus, center] = useState(""),
    [link, join] = useState("");
  const [preview, confirm] = useState<Item[]>([]),
    [resumable, setResumable] = useState(false),
    [progress, report] = useState(""),
    pause = useRef(false),
    [ai, model] = useState(false);
  const read = (d: Doc, preview = false, local = true) =>
    invoke<Source>("attribute_source", { projectId, id: d.id, preview, local });
  const alive = useRef(true);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [loaded, ready] = useState(false);
  const [attempt, retry] = useState(0);
  const [checking, setChecking] = useState("");
  const fieldRevision = schema(sheet.fields);
  const session = useExtractionSession(
    projectId,
    "properties",
    sheet.fields,
    revision.current,
    resumable,
  );
  useEffect(() => {
    alive.current = true;
    let disposed = false;
    say("");
    setBusy(true);
    void (async () => {
      try {
        const {
          revision: r,
          value: v,
          resumable,
        } = await invoke<Response>("attribute_sheet", { projectId });
        if (disposed) return;
        revision.current = r;
        setSheet(v);
        setResumable(!!resumable);
        // An explicit document selection takes precedence for this visit.
        // Keep the saved view intact for the next ordinary space visit.
        search(initial.length ? "" : (v.view?.query ?? ""));
        setFilter(initial.length ? "" : (v.view?.filter ?? ""));
        order(v.view?.sort ?? "");
        const current: Record<string, string> = {},
          bad: Record<string, string> = {};
        const known = docs.filter((d) => v.rows[d.id]);
        for (const [i, d] of known.entries()) {
          if (disposed) return;
          if (i % 25 === 0)
            setChecking(
              t("核对来源 ", "Checking ") + (i + 1) + " / " + known.length,
            );
          try {
            current[d.id] = (await read(d)).hash;
          } catch (e) {
            bad[d.id] = String(e);
          }
        }
        if (disposed) return;
        setHashes(current);
        setErrors(bad);
        ready(true);
      } catch (e) {
        if (!disposed)
          say(String(e) || t("属性表读取失败", "Properties unavailable"));
      } finally {
        if (!disposed) {
          setChecking("");
          setBusy(false);
        }
      }
    })();
    return () => {
      alive.current = false;
      disposed = true;
      pause.current = true;
    };
  }, [projectId, attempt]);
  async function save(v: Sheet, prior: Sheet | undefined = sheet) {
    const result = await invoke<Response>("attribute_sheet", {
      projectId,
      expected: revision.current,
      value: v,
    });
    revision.current = result.revision;
    setSheet(result.value);
    setUndo(prior);
  }
  async function guard(fn: () => Promise<void>) {
    if (busy || !loaded) return;
    setBusy(true);
    say("");
    try {
      await fn();
    } catch (e) {
      say(String(e));
    } finally {
      setBusy(false);
      report("");
    }
  }
  const closeSide = () => {
    edit(undefined);
    inspect(undefined);
    show(undefined);
    join("");
  };
  const change = (v: Sheet, action: string) =>
    guard(async () => {
      await save({
        ...v,
        changes: [
          new Date().toLocaleString() + " · " + action,
          ...(sheet.changes ?? []),
        ].slice(0, 50),
      });
      closeSide();
    });
  const edges = evidence(
      sheet,
      Object.fromEntries(
        docs.filter((d) => hashes[d.id]).map((d) => [d.id, hashes[d.id]]),
      ),
    ),
    nodes = [...new Map(edges.map((e) => [e.entity, e])).values()];
  const pending = (d: Doc) =>
    !hashes[d.id] ||
    sheet.rows[d.id]?.hash !== hashes[d.id] ||
    sheet.rows[d.id]?.schema !== fieldRevision ||
    Object.values(sheet.rows[d.id]?.cells ?? {}).some(
      (c) => c.hash !== hashes[d.id],
    );
  const textOf = (c: Cell | undefined, hash: string) =>
    !hash || c?.hash !== hash || c.rejected
      ? ""
      : (c?.accepted ?? c?.hits.map((h) => h.value).join("、") ?? "");
  const rows = docs.filter((d) => {
    const row = sheet.rows[d.id],
      cells = Object.values(row?.cells ?? {});
    if (
      (filter === "changed" && !pending(d)) ||
      (filter === "failed" && !errors[d.id]) ||
      (filter === "pending" &&
        !cells.some(
          (c) => c.hash === hashes[d.id] && !c.locked && c.hits.length,
        )) ||
      (filter === "partial" && !row?.partial)
    )
      return false;
    return (
      !query ||
      [
        d.title,
        ...(errors[d.id] ? [] : cells.map((c) => textOf(c, hashes[d.id]))),
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase())
    );
  });
  if (sort)
    rows.sort((a, b) =>
      textOf(sheet.rows[a.id]?.cells[sort], hashes[a.id]).localeCompare(
        textOf(sheet.rows[b.id]?.cells[sort], hashes[b.id]),
        undefined,
        { numeric: true },
      ),
    );
  const scope = checked.size ? rows.filter((d) => checked.has(d.id)) : rows;
  const max = ai ? 10 : 200;
  const [processed, setProcessed] = useState(new Set<string>());
  const remaining = scope.filter(d=>!processed.has(d.id));
  const affected = field ? Object.values(sheet.rows).flatMap(row => row.cells[field.id] ? [row.cells[field.id]] : []) : [];
  const previousView = sheet.view;
  const viewLabel = (view: typeof previousView) => [
    view?.query || t("无搜索","No search"),
    ({changed:t("新增或变更","Changed"), pending:t("待核对","For review"), partial:t("未读完","Partial"),failed:t("未能处理","Failed")} as Record<string,string>)[view?.filter || ""] || t("全部文档","All documents"),
    sheet.fields.find(f=>f.id===view?.sort)?.name || t("默认排序","Default order")
  ].join(" · ");
  const viewChanged = query !== (previousView?.query || "") || filter !== (previousView?.filter || "") || sort !== (previousView?.sort || "");
  function start(sample: boolean, targets = scope, append = false) {
    void guard(async () => {
      closeSide();
      const count = sample ? 3 : max;
      if(!append) setProcessed(new Set());
      if (!ai) {
        await run(targets.slice(0, count), undefined, undefined, append);
        return;
      }
      const batch: Item[] = [];
      const failed = { ...errors },
        latest = { ...hashes };
      pause.current = false;
      for (const d of targets) {
        if (
          pause.current ||
          !alive.current ||
          batch.length >= (sample ? 3 : max)
        )
          break;
        report(t("核对来源 · ", "Checking · ") + title(d));
        try {
          const source = await read(d, true, !ai);
          latest[d.id] = source.hash;
          delete failed[d.id];
          if (
            filter === "changed" &&
            source.hash === sheet.rows[d.id]?.hash &&
            sheet.rows[d.id]?.schema === fieldRevision &&
            Object.values(sheet.rows[d.id].cells).every((c) => c.locked || c.hash === source.hash)
          )
            continue;
          if (!source.text.trim())
            throw Error(t("没有可提取的文字", "No text available"));
          batch.push({ doc: d, source });
        } catch (e) {
          failed[d.id] = String(e);
          delete latest[d.id];
        }
      }
      setErrors(failed);
      setHashes(latest);
      if (!batch.length) {
        say(
          t(
            "没有可处理的文档，请检查筛选和来源。",
            "No documents available. Check scope and sources.",
          ),
        );
        return;
      }
      if (pause.current) {
        say(t("已停止准备，可重新选择范围。", "Stopped before extraction."));
        return;
      }
      confirm(batch);
    });
  }
  async function run(queue: Doc[], previous?: Continuation, prepared?: Item[], append = true) {
    if (!queue.length) return;
    const next = { ...sheet, rows: { ...sheet.rows } },
      failed = { ...errors },
      latest = { ...hashes };
    let ok = 0;
    pause.current = false;
    confirm([]);
    closeSide();
    const remote = !!prepared;
    const token =
      previous?.token ??
      (await session.begin(
        queue.map((d) => d.id),
        remote,
      ));
    let done = false;
    try {
      for (const [i, doc] of queue.entries()) {
        if (!alive.current || pause.current) break;
        report(i + 1 + " / " + queue.length + " · " + title(doc));
        let candidate: Sheet["rows"][string], hash: string;
        try {
          const s = prepared?.[i].source ?? (await read(doc, true, true));
          if (!alive.current || pause.current) break;
          hash = s.hash;
          latest[doc.id] = s.hash;
          delete failed[doc.id];
          if (!s.text.trim())
            throw Error(t("没有可提取的文字", "No text available"));
          if (previous?.ready.has(doc.id)) {
            candidate = await session.reuse(token, doc.id, s.hash);
          } else {
            if (previous?.remote) continue;
            const fields = sheet.fields.filter(
              (f) => !sheet.rows[doc.id]?.cells[f.id]?.locked,
            );
            let hits: Hit[] | undefined;
            if (remote) {
              await session.step(token, doc.id, s.hash);
              if (!alive.current || pause.current) break;
              if (fields.length)
                hits = await invoke<Hit[]>("attribute_extract", {
                  projectId,
                  id: doc.id,
                  hash: s.hash,
                  target: s.target,
                  fields,
                });
            }
            candidate = extract(sheet.fields, s, sheet.rows[doc.id], hits);
          }
        } catch (e) {
          failed[doc.id] = String(e);
          delete latest[doc.id];
          if (remote) throw e;
          continue;
        }
        if (!previous?.ready.has(doc.id))
          await session.step(token, doc.id, hash, candidate);
        next.rows[doc.id] = candidate;
        ok++;
      }
      if (!alive.current) return;
      if (pause.current) {
        say(
          token
            ? t("进度已保留，可稍后继续。", "Progress saved. Resume later.")
            : t("已暂停，请重新提取。", "Paused. Try extracting again."),
        );
        return;
      }
      if (ok) {
        await save(next);
        setProcessed(prev=>new Set([...(append ? prev : []), ...queue.filter(d=>!failed[d.id] && (!previous?.remote || previous.ready.has(d.id))).map(d=>d.id)]));
      }
      await session.clear(token);
      done = true;
      say(
        t("已提取 ", "Processed ") +
          ok +
          t(" 篇 · 需检查 ", " · Check ") +
          Object.keys(failed).length,
      );
    } finally {
      if (alive.current) {
        setErrors(failed);
        setHashes(latest);
        if (token && !done) await session.refresh();
      }
    }
  }
  const cell = point && sheet.rows[point.doc.id]?.cells[point.field.id];
  const currentLink = cell?.hash === source?.hash ? cell?.entity : undefined;
  // A rejected read (including document exclusion) invalidates the old
  // projection too. Do not leave cached values in a tooltip or search index.
  async function refreshCellSource(doc: Doc, preview = false) {
    try {
      const s = await read(doc, preview);
      if (errors[doc.id])
        setErrors((prev) => {
          const fresh = { ...prev };
          delete fresh[doc.id];
          return fresh;
        });
      if (hashes[doc.id] !== s.hash) {
        setHashes((h) => ({ ...h, [doc.id]: s.hash }));
        if (point?.doc.id === doc.id) closeSide();
      }
      return s;
    } catch (error) {
      setHashes((h) => {
        const next = { ...h };
        delete next[doc.id];
        return next;
      });
      setErrors((e) => ({ ...e, [doc.id]: String(error) }));
      if (point?.doc.id === doc.id) closeSide();
      if (bulk) setBulk(false);
      throw error;
    }
  }
  function open(p: Point) {
    void guard(async () => {
      closeSide();
      const s = await refreshCellSource(p.doc, true);
      show(s);
      inspect(p);
      const c = sheet.rows[p.doc.id]?.cells[p.field.id];
      fill(
        c?.accepted || p.field.kind === "multi" || c?.hits.length === 1
          ? textOf(c, s.hash)
          : "",
      );
    });
  }
  function update(accepted?: string, entity?: string, rejected = false) {
    if (!source || !point) return;
    const { doc, field } = point;
    void guard(async () => {
      const s = await refreshCellSource(doc);
      if (s.hash !== source.hash) {
        closeSide();
        throw Error(
          t("原文已变化，请重开核对。", "Source changed. Reopen this cell."),
        );
      }
      const row = sheet.rows[doc.id] ?? {
        cells: {},
        hash: s.hash,
        schema: "",
        partial: source.partial,
      };
      const found =
        cell?.hash === s.hash
          ? cell.hits.filter(
              (h) =>
                accepted === h.value ||
                (field.kind === "multi" &&
                  accepted?.split("、").includes(h.value)),
            )
          : [];
      const c: Cell = {
        origin:
          cell &&
          found.length &&
          found.map((h) => h.value).join("、") === accepted
            ? cell.origin
            : "manual",
        hash: s.hash,
        hits:
          accepted || rejected ? found : cell?.hash === s.hash ? cell.hits : [],
        accepted,
        locked: !!accepted || rejected,
        entity,
        rejected,
      };
      const log = [
        new Date().toLocaleString(),
        title(doc),
        field.name,
        rejected
          ? t("拒绝", "Rejected")
          : entity
            ? t("关联", "Linked")
            : accepted
              ? t("确认", "Confirmed")
              : t("解除锁定", "Unlocked"),
      ].join(" · ");
      await save({
        ...sheet,
        rows: {
          ...sheet.rows,
          [doc.id]: {
            ...row,
            // A locked cell may have survived a scan of newer text. Make a
            // later "new or changed" scan eligible once that cell is unlocked.
            schema: !c.locked && cell?.hash !== s.hash ? "" : row.schema,
            cells: { ...row.cells, [field.id]: c },
          },
        },
        changes: [log, ...(sheet.changes ?? [])].slice(0, 50),
      });
      closeSide();
    });
  }
  async function copy(format: string) {
    const data: Record<string, string | number>[] = [];
    for (const d of scope) {
      if (!sheet.rows[d.id] || errors[d.id]) continue;
      const h = (await refreshCellSource(d)).hash;
      for (const f of sheet.fields) {
        const c = sheet.rows[d.id].cells[f.id];
        if (!countable(c, h)) continue;
        data.push({
          document: d.title,
          id: d.id,
          attribute: f.name,
          value: c.accepted!,
          source: c.origin,
          lines: c.hits.map((x) => x.line).join(","),
          revision: h,
          entity: c.entity ?? "",
        });
      }
    }
    if (!data.length)
      throw Error(
        t("所选范围内还没有有效的已确认值。", "No confirmed values in scope."),
      );
    await navigator.clipboard.writeText(
      format === "JSON"
        ? JSON.stringify(data, null, 2)
        : [Object.keys(data[0]), ...data.map((row) => Object.values(row))]
            .map((r) => r.map((v) => csvCell(String(v))).join(","))
            .join("\r\n"),
    );
    say(
      t("已复制已确认值及出处 · ", "Copied values with provenance · ") +
        data.length,
    );
  }
  const active = nodes.find((n) => n.entity === focus) ?? nodes[0],
    neighbors = edges.filter((e) => e.entity === active?.entity);
  const options = nodes.filter((n) => n.entity !== currentLink);
  const unlinked = graph ? docs.flatMap(doc => sheet.fields.flatMap(field=>{
    const c=sheet.rows[doc.id]?.cells[field.id];
    return c?.accepted && !c.entity && countable(c,hashes[doc.id]) && !errors[doc.id]
      ? [{doc,field,value:c.accepted}] : [];
  })) : [];
  const [unlinkedLimit,showUnlinked]=useState(20);
  const blank = () => {
    closeSide();
    edit(newField(""));
  };
  const close = () => {
    if (!loaded) {
      onClose();
      return;
    }
    if (bulk) {
      setBulk(false);
      return;
    }
    if (!busy) {
      if (point || field) closeSide();
      else if (preview.length) confirm([]);
      else onClose();
    }
  };
  const reviewed = scope.slice(0, 200).flatMap((d) => {
    const row = sheet.rows[d.id];
    if (!row || errors[d.id] || row.partial || row.hash !== hashes[d.id])
      return [];
    return sheet.fields.flatMap((f) => {
      const c = row.cells[f.id];
      if (
        !c ||
        c.locked ||
        c.hash !== row.hash ||
        c.origin !== "local" ||
        c.hits.length !== 1 ||
        !validValue(f, c.hits[0].value)
      )
        return [];
      return [{ d, f, c }];
    });
  });
  const [bulk, setBulk] = useState(false);
  async function acceptReviewed() {
    const rows = { ...sheet.rows };
    for (const d of new Set(reviewed.map((r) => r.d))) {
      const s = await refreshCellSource(d, true);
      if (s.hash !== hashes[d.id] || s.partial) {
        setBulk(false);
        throw Error(
          t("原文已变更，请重新提取。", "Document changed. Extract again."),
        );
      }
      const lines = s.text.split("\n");
      const cells = { ...rows[d.id].cells };
      for (const { f, c } of reviewed.filter((x) => x.d === d)) {
        const h = c.hits[0];
        if (!lines[h.line - 1]?.includes(h.value))
          throw Error(t("原句无法核对。", "Missing evidence."));
        cells[f.id] = { ...c, locked: true, accepted: h.value };
      }
      rows[d.id] = { ...rows[d.id], cells };
    }
    await save({ ...sheet, rows });
    setBulk(false);
    say(t("已确认 ", "Reviewed ") + reviewed.length);
  }
  if (!loaded) {
    const label = t("空间属性表", "Space properties");
    return (
      <ModalDialog
        label={label}
        className="attribute-workspace"
        onClose={onClose}
        dismissOnBackdrop={false}
      >
        <header>
          <TableProperties />
          <strong>{label}</strong>
          <button
            key="close"
            ref={closeButton}
            type="button"
            className="attr-end"
            aria-label={t("关闭", "Close")}
            onClick={onClose}
          >
            <X />
          </button>
        </header>
        <LoadState
          loading={checking || t("正在加载属性表…", "Loading properties…")}
          error={message}
          retry={() => {
            closeButton.current?.focus();
            retry((n) => n + 1);
          }}
        />
      </ModalDialog>
    );
  }
  const available = loaded && !busy && !preview.length && !session.blocked;
  const canMap =
    !!onMap &&
    scope.some((d) =>
      sheet.fields.some((f) => {
        const cell = sheet.rows[d.id]?.cells[f.id];
        return (
          !!cell?.locked && !!cell.hits.length && countable(cell, hashes[d.id])
        );
      }),
    );
  return (
    <ModalDialog
      label={t("空间属性表", "Space properties")}
      className="attribute-workspace"
      onClose={onClose}
      onEscape={close}
      busy={busy && loaded}
      dismissOnBackdrop={false}
    >
      <header data-workspace-busy={busy || undefined}>
        <div className="attr-tabs">
          {[
            t("属性表", "Properties"),
            t("关系", "Relations"),
            t("问属性表", "Ask the table"),
          ].map((s, i) => (
            <button
              key={s}
              disabled={
                busy || !!preview.length || (i === 2 && !sheet.fields.length)
              }
              aria-pressed={asking ? i === 2 : graph === !!i}
              onClick={() => {
                closeSide();
                if (!i) {
                  askTable(false);
                  explore(false);
                  return;
                }
                void guard(async () => {
                  const checked: Record<string, string> = {},
                    bad: Record<string, string> = {};
                  for (const d of docs.filter((d) => sheet.rows[d.id])) {
                    try {
                      checked[d.id] = (await read(d)).hash;
                    } catch (error) {
                      bad[d.id] = String(error);
                    }
                  }
                  setErrors(bad);
                  setHashes(checked);
                  askTable(i === 2);
                  explore(true);
                });
              }}
            >
              {i ? <Network /> : <TableProperties />}
              {s}
            </button>
          ))}
        </div>
        <span>
          {docs.length} {t("篇可用文档", "documents")}
        </span>
        <button
          className="attr-end"
          disabled={!undo || !available}
          onClick={() =>
            void guard(async () => {
              await save(undo!);
              setUndo(undefined);
              closeSide();
            })
          }
        >
          <Undo2 />
          {t("撤销", "Undo")}
        </button>
        <button
          key="close"
          ref={closeButton}
          aria-label={t("关闭", "Close")}
          disabled={busy && loaded}
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      {!preview.length && !graph && (
        <ExtractionResume
          session={session}
          busy={busy}
          discard={(token) => void guard(() => session.clear(token))}
          onResume={(previous) =>
            void guard(async () => {
              const byId = new Map(docs.map((d) => [d.id, d]));
              const batch = previous.ids.flatMap((id) =>
                byId.has(id) ? [byId.get(id)!] : [],
              );
              if (!batch.length) {
                await session.refresh();
                return;
              }
              await run(batch, previous);
            })
          }
        />
      )}
      {!preview.length && !graph && sheet.fields.length > 0 && (
        <div className="attr-tools">
          <input
            type="search"
            placeholder={t("查找文档或值", "Find document or value")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <KnowledgeSelect
            aria-label={t("筛选", "Filter")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">{t("全部文档", "All documents")}</option>
            <option value="changed">{t("新增或变更", "New or changed")}</option>
            <option value="pending">{t("待核对", "For review")}</option>
            <option value="partial">{t("未读完", "Partial")}</option>
            <option value="failed">{t("未能处理", "Failed")}</option>
          </KnowledgeSelect>
          <small>{checked.size ? t("本次所选","Selection") : t("当前视图","Current view")} · {scope.length}
            {previousView && <> · {viewChanged ? t("将替换上次保存","Replacing saved view"):t("上次保存","Saved view")} · {viewLabel(previousView)}</>}
          </small>
          {previousView && (viewChanged || checked.size>0) && <button disabled={!available} onClick={()=>{
            search(previousView.query||""); setFilter(previousView.filter||""); order(previousView.sort||""); select(new Set()); more(60);
          }}>{t("恢复上次视图","Restore saved view")}</button>}
          <button
            disabled={!available}
            onClick={() =>
              void change(
                { ...sheet, view: { query, filter, sort } },
                t("保存视图", "Save view"),
              )
            }
          >
            {t("保存视图", "Save view")}
          </button>
          <button className="attr-end" disabled={!available} onClick={blank}>
            <Plus />
            {t("属性", "Property")}
          </button>
          <KnowledgeSelect
            disabled={!available}
            value={ai ? "ai" : "local"}
            aria-label={t("提取方式", "Extraction method")}
            onChange={(e) => model(e.target.value === "ai")}
          >
            <option value="local">{t("本地规则", "Local rules")}</option>
            <option value="ai">{t("模型辅助", "AI assisted")}</option>
          </KnowledgeSelect>
          <button
            disabled={!available || !scope.length}
            onClick={() => start(true)}
          >
            {t("试提取 ","Sample ")}{Math.min(3,scope.length)}{t(" 篇","")}
          </button>
          <button
            className="attr-primary"
            disabled={!available || !scope.length}
            onClick={() => start(false)}
          >
            {ai ? t("预览发送", "Preview") : t("提取", "Extract")} ·{" "}
            {Math.min(scope.length, max)}
          </button>
          {scope.length>max && <small>{t("本批最多 ","Batch limit ")}{max} · {t("余 ","Remaining ")}{scope.length-max}</small>}
          {processed.size>0 && remaining.length>0 && remaining.length<scope.length && <button disabled={!available} onClick={()=>start(false, remaining,true)}>
            {ai ? t("仅预览剩余 ","Preview remaining ") : t("仅提取剩余 ","Extract remaining ")}{Math.min(remaining.length,max)} / {remaining.length}
          </button>}
        </div>
      )}
      <div className="attr-body">
        {preview.length ? (
          <section className="attr-preview">
            <h2>{t("核对本次发送", "Review this request")}</h2>
            <p>
              {preview[0].source.host} ·{" "}
              {preview[0].source.model ||
                t("未配置问答模型", "Chat unavailable")}
            </p>
            <p>
              {t(
                "每篇独立发送下列原文和属性定义，最多 ",
                "The text below and field definitions will be sent separately, up to ",
              )}
              {preview.length}
              {t(" 次请求。服务可能收费。", " calls. Fees may apply.")}
            </p>
            <p>
              {sheet.fields
                .map((f) =>
                  [f.name, f.kind, f.hint, f.options]
                    .filter(Boolean)
                    .join(" · "),
                )
                .join(" / ")}
            </p>
            {preview.map(({ doc, source: s }) => (
              <details key={doc.id}>
                <summary>
                  {title(doc)} · {s.text.length}
                  {s.partial
                    ? t(" 字 · 仅开头", " chars · partial")
                    : t(" 字", " chars")}
                </summary>
                <pre>{s.text}</pre>
              </details>
            ))}
            <div>
              <button onClick={() => confirm([])}>{t("取消", "Cancel")}</button>
              <button
                className="attr-primary"
                disabled={
                  !preview[0].source.model ||
                  !preview.every(
                    (x) => x.source.target === preview[0].source.target,
                  )
                }
                onClick={() =>
                  void guard(() =>
                    run(
                      preview.map((i) => i.doc),
                      undefined,
                      preview,
                    ),
                  )
                }
              >
                {t("确认发送", "Send")}
              </button>
            </div>
          </section>
        ) : asking ? (
          <PropertyQuestions
            docs={docs}
            sheet={sheet}
            hashes={hashes}
            open={open}
            busy={busy}
          />
        ) : graph ? (
          <section className="attr-network">
            <h2>{t("已确认的关系", "Confirmed relations")}</h2>
            <small>{t("表内关联可用于分组和追溯。要参与图谱问答，请在表格页映射、核对并保存图谱。","Links group values in this table. For graph answers, map from the table, review and save the graph.")}</small>
            {!!unlinked.length && <details>
              <summary>{t("已确认但未关联的值","Confirmed values without links")} · {unlinked.length}</summary>
              {unlinked.slice(0,unlinkedLimit).map(({doc,field,value})=><article key={doc.id+"_"+field.id}>
                <button disabled={!available} onClick={()=>open({doc,field})}>{t("补充关联","Add link")} · {title(doc)} · {field.name} · {value}</button>
              </article>)}
              {unlinked.length>unlinkedLimit && <button onClick={()=>showUnlinked(n=>n+20)}>{t("显示更多","Show more")}</button>}
            </details>}
            {!active ? (
              <p>
                {t(
                  "在属性表中确认一项属性并选择「作为独立实体」，即可从这里追溯文档和关联。",
                  "Confirm a cell as a new entity to follow its links here.",
                )}
              </p>
            ) : (
              <>
                <KnowledgeSelect
                  aria-label={t("定位实体", "Find entity")}
                  value={active.entity}
                  onChange={(e) => center(e.target.value)}
                >
                  {nodes.map((n) => (
                    <option key={n.entity} value={n.entity}>
                      {n.value} · {n.field.name} ·{" "}
                      {title(docs.find((d) => d.id === n.doc)!)}
                    </option>
                  ))}
                </KnowledgeSelect>
                <h3>
                  {active.value} · {neighbors.length} {t("处来源", "sources")}
                </h3>
                {neighbors.map((n) => {
                  const doc = docs.find((d) => d.id === n.doc)!;
                  return (
                    <article key={n.doc + n.field.id}>
                      <button onClick={() => open({ doc, field: n.field })}>
                        {n.value} · {n.field.name}
                      </button>
                      <ChevronRight />
                      <strong>
                        <FileText />
                        {title(doc)}
                      </strong>
                      <div>
                        {edges
                          .filter(
                            (v) => v.doc === n.doc && v.entity !== n.entity,
                          )
                          .map((v) => (
                            <button
                              key={v.field.id}
                              onClick={() => center(v.entity)}
                            >
                              {v.field.name} · {v.value}
                              <ChevronRight />
                            </button>
                          ))}
                      </div>
                    </article>
                  );
                })}
              </>
            )}
            <details>
              <summary>{t("最近操作", "Recent changes")}</summary>
              {sheet.changes?.map((a, i) => (
                <p key={i}>{a}</p>
              ))}
            </details>
          </section>
        ) : sheet.fields.length === 0 ? (
          <section className="attr-start">
            <TableProperties />
            <h2>
              {t("先选出想从文档里读到的信息", "What would you like to find?")}
            </h2>
            <p>
              {t(
                "每篇文档占一行。先在本机读取「属性名：值」，核对原句后再建立关系。",
                "One row per document. Extract labeled fields locally and review before linking.",
              )}
            </p>
            <div>
              {[
                t("活动通知", "Events"),
                t("读书笔记", "Reading"),
                t("调研报告", "Research"),
              ].map((name, i) => (
                <button
                  key={i}
                  disabled={!available}
                  onClick={() =>
                    void change({ ...sheet, fields: templates()[i] }, name)
                  }
                >
                  <b>{name}</b>
                  <small>
                    {templates()
                      [i].map((f) => f.name)
                      .join(" · ")}
                  </small>
                </button>
              ))}
            </div>
            <button disabled={!available} onClick={blank}>
              <Plus />
              {t("自定义属性", "Custom property")}
            </button>
          </section>
        ) : (
          <div className="attr-grid">
            <table>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label={t("全选当前结果", "Select results")}
                      checked={
                        !!rows.length && rows.every((d) => checked.has(d.id))
                      }
                      onChange={(e) =>
                        select(
                          new Set(
                            e.target.checked ? rows.map((d) => d.id) : [],
                          ),
                        )
                      }
                    />
                    {t("文档", "Document")} · {rows.length}
                  </th>
                  {sheet.fields.map((f) => (
                    <th key={f.id}>
                      <button onClick={() => order(sort === f.id ? "" : f.id)}>
                        {f.name}
                        {sort === f.id ? " ↑" : ""}
                      </button>
                      <button
                        disabled={!available}
                        onClick={() => {
                          closeSide();
                          edit(f);
                        }}
                      >
                        {kinds()[f.kind]}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((d) => {
                  const r = sheet.rows[d.id];
                  return (
                    <tr key={d.id}>
                      <th>
                        <input
                          type="checkbox"
                          aria-label={d.title}
                          checked={checked.has(d.id)}
                          onChange={(e) => {
                            const a = new Set(checked);
                            if (e.target.checked) a.add(d.id);
                            else a.delete(d.id);
                            select(a);
                          }}
                        />
                        <button
                          title={d.title}
                          disabled={busy}
                          onClick={() => {
                            onClose();
                            onOpen(d);
                          }}
                        >
                          {title(d)}
                        </button>
                        {r?.partial && <small>{t("部分", "Partial")}</small>}
                      </th>
                      {sheet.fields.map((f) => {
                        const c = r?.cells[f.id],
                          stale = c && c.hash !== hashes[d.id],
                          v = textOf(c, hashes[d.id]),
                          label =
                            errors[d.id] ||
                            (stale ? t("来源已更新", "Source changed") : v);
                        return (
                          <td key={f.id}>
                            <button
                              disabled={!available}
                              aria-label={[title(d), f.name, label]
                                .filter(Boolean)
                                .join(" · ")}
                              title={label}
                              data-state={
                                errors[d.id] || stale
                                  ? "warn"
                                  : c?.accepted
                                    ? "ok"
                                    : v
                                      ? "review"
                                      : ""
                              }
                              onClick={() => open({ doc: d, field: f })}
                            >
                              {c?.accepted && !stale && !errors[d.id] && (
                                <Check />
                              )}
                              {errors[d.id]
                                ? t("不可用", "Unavailable")
                                : stale
                                  ? t("来源已更新", "Source changed")
                                  : v ||
                                    (!c
                                      ? "—"
                                      : c.rejected
                                        ? t("已拒绝", "Rejected")
                                        : r.partial
                                          ? t("未读完", "Partial")
                                          : t("未提及", "Missing"))}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!rows.length && (
              <p>{t("未找到符合条件的文档", "No matching documents")}</p>
            )}
            {rows.length > limit && (
              <button onClick={() => more(limit + 100)}>
                {t("加载更多", "Show more")}
              </button>
            )}
          </div>
        )}
        {field && (
          <aside>
            <header>
              <strong>{t("属性设置", "Property settings")}</strong>
              <button
                aria-label={t("关闭侧栏", "Close panel")}
                className="attr-end"
                onClick={closeSide}
              >
                <X />
              </button>
            </header>
            <label>
              {t("名称", "Name")}
              <input
                autoFocus
                maxLength={40}
                value={field.name}
                onChange={(e) => edit({ ...field, name: e.target.value })}
              />
            </label>
            <label>
              {t("类型", "Type")}
              <KnowledgeSelect
                value={field.kind}
                disabled={sheet.fields.some((f) => f.id === field.id)}
                onChange={(e) =>
                  edit({ ...field, kind: e.target.value as Field["kind"] })
                }
              >
                {Object.entries(kinds()).map(([id, v]) => (
                  <option value={id} key={id}>
                    {v}
                  </option>
                ))}
              </KnowledgeSelect>
            </label>
            {field.kind === "select" && (
              <label>
                {t("可选项，用逗号分隔", "Comma-separated options")}
                <input
                  maxLength={128}
                  value={field.options}
                  onChange={(e) => edit({ ...field, options: e.target.value })}
                />
              </label>
            )}
            <label>
              {t("模型提取说明", "Extraction instructions")}
              <textarea
                maxLength={180}
                value={field.hint}
                onChange={(e) => edit({ ...field, hint: e.target.value })}
              />
            </label>
            <button
              className="attr-primary"
              disabled={
                !available ||
                !field.name.trim() ||
                sheet.fields.some(
                  (f) => f.name === field.name.trim() && f.id !== field.id,
                ) ||
                (field.kind === "select" && !field.options.trim())
              }
              onClick={() => {
                const v = { ...field, name: field.name.trim() };
                const fields = sheet.fields.some((f) => f.id === v.id)
                  ? sheet.fields.map((f) => (v.id === f.id ? v : f))
                  : [...sheet.fields, v];
                void change({ ...sheet, fields }, v.name);
              }}
            >
              {t("保存属性", "Save property")}
            </button>
            {sheet.fields.some((f) => f.id === field.id) && (
              <details>
                <summary>{t("删除此列", "Remove column")}</summary>
                <p>{sheet.fields.find(f=>f.id===field.id)?.name} · {t("全部视图受影响行数 ","Rows affected across views ")}{affected.length} · {t("已锁定 ","Locked ")}{affected.filter(c=>c.locked).length}</p>
                <button
                  disabled={!available}
                  onClick={() => {
                    const rows = structuredClone(sheet.rows);
                    for (const r of Object.values(rows))
                      delete r.cells[field.id];
                    void change(
                      {
                        ...sheet,
                        rows,
                        fields: sheet.fields.filter((f) => f.id !== field.id),
                      },
                      t("删除 ", "Removed ") + field.name,
                    );
                  }}
                >
                  {t("确认删除此列和关联值", "Remove column and values")}
                </button>
              </details>
            )}
          </aside>
        )}
        {point && source && (
          <aside>
            <header>
              <strong>{point.field.name}</strong>
              <button
                aria-label={t("关闭侧栏", "Close panel")}
                className="attr-end"
                onClick={closeSide}
              >
                <X />
              </button>
            </header>
            <p>
              {point.doc.title} ·{" "}
              {cell?.origin === "ai"
                ? t("模型候选", "AI")
                : cell?.origin === "manual"
                  ? t("手填", "Manual")
                  : t("本地核对", "Local review")}
            </p>
            {cell?.hash && source.hash !== cell.hash ? (
              <p>
                {t(
                  "原文已更新。请查看原文后重新填写，或先解锁再提取。",
                  "Source changed. Check the text and enter a new value or unlock and extract again.",
                )}
                {!cell.locked && <button disabled={!available} onClick={()=>start(false,[point.doc])}>
                  {ai?t("预览此篇重提","Preview this document"):t("仅重提此篇","Re-extract this document")}
                </button>}
              </p>
            ) : (
              cell?.hits.map((h) => (
                <button
                  className="attr-quote"
                  key={h.value}
                  onClick={() => fill(h.value)}
                >
                  L{h.line} · {source.text.split("\n")[h.line - 1]}
                  <strong>{h.value}</strong>
                </button>
              ))
            )}
            <details>
              <summary>
                {source.partial
                  ? t("预览原文开头", "Preview beginning")
                  : t("查看原文", "See text")}
              </summary>
              <pre>{source.text}</pre>
            </details>
            <label>
              {t("核对值", "Reviewed value")}
              <input
                value={value}
                maxLength={256}
                onChange={(e) => {
                  fill(e.target.value);
                  join("");
                }}
              />
            </label>
            {point.field.options && <p>{point.field.options}</p>}
            {!!value && !validValue(point.field, value) && (
              <small>
                {t("请检查格式或可选项", "Check the format or options")}
              </small>
            )}
            <label>
              {t("建立关系", "Link entity")}
              <KnowledgeSelect value={link} onChange={(e) => join(e.target.value)}>
                <option value="">
                  {currentLink
                    ? t("保持原关联", "Keep current link")
                    : t("仅确认属性", "Confirm value only")}
                </option>
                <option value="+">
                  {t("作为独立实体", "As a new entity")}
                </option>
                {currentLink && (
                  <option value="-">{t("解除关联", "Unlink")}</option>
                )}
                {options.map((n) => (
                  <option key={n.entity} value={n.entity}>
                    {n.value} · {n.field.name} ·{" "}
                    {title(docs.find((d) => d.id === n.doc)!)}
                  </option>
                ))}
              </KnowledgeSelect>
            </label>
            {link && link !== "+" && link !== "-" && (
              <p>
                {t("关联后可一并查看", "Also links to")} ·{" "}
                {edges
                  .filter((e) => e.entity === link)
                  .map(
                    (e) =>
                      docs.find((d) => d.id === e.doc)?.title +
                      " / " +
                      e.field.name,
                  )
                  .join("、")}
              </p>
            )}
            <button
              className="attr-primary"
              disabled={!available || !validValue(point.field, value.trim())}
              onClick={() =>
                update(
                  value.trim(),
                  link === "+"
                    ? crypto.randomUUID()
                    : link === "-"
                      ? undefined
                      : link || currentLink,
                )
              }
            >
              {t("确认并锁定", "Confirm and lock")}
            </button>
            <button
              disabled={!available}
              onClick={() =>
                cell?.locked ? update() : update(undefined, undefined, true)
              }
            >
              {cell?.locked ? t("解锁重提", "Unlock") : t("拒绝候选", "Reject")}
            </button>
          </aside>
        )}
      </div>
      {bulk && (
        <ModalDialog
          label={t("核对本地候选", "Check local matches")}
          className="attr-bulk"
          onClose={() => setBulk(false)}
          busy={busy}
        >
          <h2>
            {t("批量核对", "Review matches")} · {reviewed.length}
          </h2>
          <p>
            {t(
              "仅含前 200 篇中单一且完整的本地匹配。确认后锁定，可撤销。",
              "Unique local matches in up to 200 complete documents. You can undo this.",
            )}
          </p>
          <div>
            {message && <p role="status">{message}</p>}
            {reviewed.map(({ d, f, c }) => (
              <p key={d.id + f.id}>
                {title(d)} · L{c.hits[0].line} · {f.name}　
                <strong>{c.hits[0].value}</strong>
              </p>
            ))}
          </div>
          <div className="modal-actions">
            <button
              className="button"
              disabled={busy}
              onClick={() => setBulk(false)}
            >
              {t("取消", "Cancel")}
            </button>
            <button
              className="button primary"
              disabled={busy || !reviewed.length}
              onClick={() => void guard(acceptReviewed)}
            >
              {t("确认并锁定", "Confirm and lock")}
            </button>
          </div>
        </ModalDialog>
      )}
      <footer aria-live="polite">
        {busy ? (
          <>
            <span>{checking || progress || t("正在核对…", "Checking…")}</span>
            {progress && (
              <button
                onClick={() => {
                  pause.current = true;
                }}
              >
                {t("暂停", "Pause")}
              </button>
            )}
          </>
        ) : (
          <>
            <span>
              {message ||
                (checked.size
                  ? t("已选 ", "Selected ")
                  : t("当前范围 ", "Scope ")) +
                  scope.length +
                  t(" 篇", " documents")}
            </span>
            {!graph && available && !!reviewed.length && (
              <button onClick={() => setBulk(true)}>
                {t("批量核对", "Review matches")} · {reviewed.length}
              </button>
            )}
            {onMap && !graph && !preview.length && !!sheet.fields.length && !canMap && <>
              <button disabled>{t("映射到图谱","Map to graph")}</button>
              <small>{t("先锁定有原文证据的值，映射后需核对并保存图谱。","Lock a sourced value, then map, review and save the graph.")}</small>
              {reviewed[0] && <button disabled={!available} onClick={()=>open({doc:reviewed[0].d,field:reviewed[0].f})}>{t("核对首项","Review first")}</button>}
            </>}
            {canMap && !graph && !preview.length && <small>{t("属性关联仅在表中生效。映射后待核对 → 保存图谱","Table links stay local. Map → Review → Save graph")}</small>}
            {canMap && !graph && !preview.length && (
              <button
                disabled={!available}
                onClick={() => onMap?.(scope.map((d) => d.id))}
              >
                <Network />
                {t("映射到图谱", "Map to graph")}
              </button>
            )}
            {!preview.length && !!sheet.fields.length && (
              <>
                <button
                  disabled={!available}
                  className="attr-end"
                  onClick={() => void guard(() => copy("CSV"))}
                >
                  {t("复制已确认值", "Copy confirmed")} · CSV
                </button>
                <button
                  disabled={!available}
                  onClick={() => void guard(() => copy("JSON"))}
                >
                  JSON
                </button>
              </>
            )}
          </>
        )}
      </footer>
    </ModalDialog>
  );
}
