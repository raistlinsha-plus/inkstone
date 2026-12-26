import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent,
} from "react";
import {
  Search,
  Plus,
  ChevronRight,
  ChevronDown,
  Check,
  X,
  ListFilter,
  Inbox,
  Bookmark,
  Tags,
  Briefcase,
  House,
  GraduationCap,
  Heart,
  Plane,
  Pin,
  Ellipsis,
  GripVertical,
  Undo2,
  ArrowUp,
  ArrowDown,
  FolderOpen,
  CheckSquare,
  GitBranch,
  Target,
  Copy,
  Trash2,
  ArrowRightLeft,
  Link2Off,
  ArrowUpLeft,
  ArrowDownRight,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import { addDays } from "../content/calendar";
import {
  pathLabel,
  changeLists,
  removeList,
  type Branch,
  type ListSpec,
} from "./tree";
import type { TaskTree } from "./useTaskTree";
import "./task-tree.css";

const symbols = [Tags, Briefcase, House, GraduationCap, Heart, Plane];
const colors = [
  "#368467",
  "#587CC5",
  "#9773BC",
  "#BC6952",
  "#B48D39",
  "#65838B",
];
type Controller = { tree: TaskTree };
function Mark({ list }: { list: ListSpec }) {
  const Icon = symbols[list.icon] ?? Tags;
  return <Icon style={{ color: colors[list.color] }} size={15} aria-hidden />;
}
const makeList = (): ListSpec => ({
  id: crypto.randomUUID(),
  name: "",
  icon: 0,
  color: 0,
  pinned: false,
  archived: false,
});
export function TaskLists({ tree: a }: Controller) {
  const [archives, setArchives] = useState(false);
  const counts = new Map<string, number>();
  for (const b of a.data.sequence)
    for (const id of b.lists.length ? b.lists : ["none"])
      counts.set(id, (counts.get(id) ?? 0) + 1);
  const archived = a.tree.lists.filter((l) => l.archived);
  return (
    <div className="tr-lists">
      <div className="tr-label">
        <span>{t("我的清单", "My lists")}</span>
        <button
          disabled={a.locked}
          aria-label={t("新建清单", "New list")}
          title={t("新建清单", "New list")}
          onClick={() => a.setPanel({ mode: "manage", draft: makeList() })}
        >
          <Plus size={15} />
        </button>
      </div>
      <button
        aria-pressed={a.unfiled}
        onClick={() => a.scope([], false, !a.unfiled)}
      >
        <Inbox size={15} />
        {t("未归类", "Unfiled")}
        <small>{counts.get("none") ?? 0}</small>
      </button>
      {a.active.map((l) => {
        const pressed = a.selected.includes(l.id);
        return (
          <div className="tr-list-item" key={l.id} data-task-list={l.id}>
            <button
              aria-pressed={pressed}
              title={l.name}
              onClick={() =>
                a.scope(
                  pressed
                    ? a.selected.filter((id) => id !== l.id)
                    : [...a.selected, l.id],
                )
              }
            >
              <Mark list={l} />
              <span>{l.name}</span>
              {l.pinned && <Pin size={12} />}
              <small>
                {pressed ? <Check size={13} /> : (counts.get(l.id) ?? 0)}
              </small>
            </button>
            <button
              aria-label={t("管理清单", "Manage list") + " · " + l.name}
              disabled={a.locked}
              onClick={() => a.setPanel({ mode: "manage", draft: l })}
            >
              <Ellipsis size={15} />
            </button>
          </div>
        );
      })}
      {a.tree.filters.map((f) => (
        <button
          key={f.id}
          disabled={f.lists.some((id) => !a.active.some((l) => l.id === id))}
          onClick={() => a.scope(f.lists, f.all)}
        >
          <Bookmark size={14} />
          <span>{f.name}</span>
          <small>{f.lists.length}</small>
        </button>
      ))}
      {archived.length > 0 && (
        <>
          <button
            className="tr-arch"
            onClick={() => setArchives(!archives)}
            aria-expanded={archives}
          >
            <FolderOpen size={15} />
            {t("已归档", "Archived")} · {archived.length}
          </button>
          {archives &&
            archived.map((l) => (
              <button
                key={l.id}
                onClick={() => a.setPanel({ mode: "manage", draft: l })}
              >
                <Mark list={l} />
                <span>{l.name}</span>
              </button>
            ))}
        </>
      )}
    </div>
  );
}
export function TreeTools({ tree: a }: Controller) {
  const next = a.data.index.get(a.nextParent ?? "");
  const current = a.tree.filters.find(
    (f) =>
      f.all === a.every &&
      f.lists.length === a.selected.length &&
      f.lists.every((id) => a.selected.includes(id)),
  );
  return (
    <>
      <div className="tr-tools">
        <label className="tr-search">
          <Search size={14} />
          <input
            type="search"
            aria-label={t("搜索任务", "Search tasks")}
            placeholder={t("搜索任务", "Search tasks")}
            value={a.query}
            onChange={(e) => a.setQuery(e.target.value)}
          />
        </label>
        {(a.unfiled || a.selected.length > 0 || a.focus) && (
          <button
            className="tr-scope"
            onClick={a.reset}
            title={t("清除筛选", "Clear filters")}
          >
            <ListFilter size={14} />
            <span>
              {[
                a.focus?.item.row.task.title,
                a.unfiled ? t("未归类", "Unfiled") : "",
                ...a.active
                  .filter((l) => a.selected.includes(l.id))
                  .map((l) => l.name),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <X size={13} />
          </button>
        )}
        {a.selected.length > 1 && (
          <>
            <button onClick={() => a.setEvery(!a.every)}>
              {a.every
                ? t("同时属于", "Match all")
                : t("属于任一", "Match any")}
            </button>
            <button
              title={
                current
                  ? t("取消收藏筛选", "Remove saved filter")
                  : t("保存筛选", "Save filter")
              }
              onClick={() =>
                current
                  ? void a.attempt(() =>
                      a.commit({
                        ...a.tree,
                        filters: a.tree.filters.filter((f) => f !== current),
                      }),
                    )
                  : a.setPanel({ mode: "save" })
              }
            >
              <Bookmark size={14} fill={current ? "currentColor" : "none"} />
            </button>
          </>
        )}
        <span className="tr-total">
          {t(a.found.length + " 项", a.found.length + " tasks")}
        </span>
        {a.undo && (
          <button title={a.undo.label} aria-description={a.undo.label} className="tr-undo" disabled={a.locked} onClick={a.undoLast}>
            <Undo2 size={14} />
            {t("撤销整理", "Undo grouping")}
          </button>
        )}
        {a.layout === "board" && (
          <button
            aria-pressed={a.rootsOnly}
            onClick={() => a.setRootsOnly(!a.rootsOnly)}
          >
            <GitBranch size={14} />
            {a.rootsOnly
              ? t("仅顶层", "Top level")
              : t("含子任务", "Include children")}
          </button>
        )}
        {a.layout === "list" && (
          <button
            aria-pressed={!!a.selection}
            onClick={() => a.setSelection(a.selection ? null : new Set())}
          >
            <CheckSquare size={14} />
            {a.selection ? t("完成选择", "Done") : t("多选", "Select")}
          </button>
        )}
      </div>
      {a.selection && a.layout === "list" && (
        <div className="tr-batch">
          <button
            onClick={() => a.setSelection(new Set(a.found.map((b) => b.id)))}
          >
            {t("全选匹配任务", "Select matches")}
          </button>
          <small>{a.found.length} · {t("含折叠及尚未展开显示的匹配项","Includes collapsed and not yet displayed matches")}</small>
          <button
            disabled={!a.selectedIds.length}
            onClick={() => a.setPanel({ mode: "pick", ids: a.selectedIds })}
          >
            {t("管理所属清单", "Assign lists")} · {a.selectedIds.length}
          </button>
          {a.selected.length === 1 && (
            <button
              disabled={!a.selectedIds.length}
              onClick={() => a.assign(a.selectedIds, a.selected[0], false)}
            >
              {t("移出当前清单", "Remove from this list")}
            </button>
          )}
        </div>
      )}
      {next && (
        <div className="tr-batch">
          {t("子任务均已完成。", "All child tasks are complete.")}
          <button
            onClick={() => {
              a.setNextParent(undefined);
              a.open(next.item);
            }}
          >
            {t("查看父任务", "View parent")} · {next.item.row.task.title}
          </button>
          <button onClick={() => a.setNextParent(undefined)}>
            <X size={14} />
          </button>
        </div>
      )}
      {!a.panel && a.message && (
        <div role="alert" className="tr-batch">
          {a.message}
          <button
            onClick={() => {
              a.setMessage("");
              void a.reload();
            }}
          >
            {t("重新读取", "Reload")}
          </button>
        </div>
      )}
    </>
  );
}
export function BranchToggle({ tree: a, b }: { tree: TaskTree; b: Branch }) {
  if (!b.children.length) return <span className="tr-indent" />;
  const closed = a.folded.has(b.id) && !a.query.trim();
  return (
    <button
      type="button"
      className="tr-toggle"
      aria-label={
        (closed ? t("展开", "Expand") : t("折叠", "Collapse")) +
        " · " +
        b.item.row.task.title
      }
      aria-expanded={!closed}
      disabled={!!a.query.trim()}
      onClick={() => a.toggle(b.id)}
    >
      {closed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
    </button>
  );
}
export function BranchNotes({ tree: a, b }: Controller & { b: Branch }) {
  const path =
    b.parent &&
    (a.layout === "board" || b.depth >= 4 || !a.shown.has(b.parent.id))
      ? pathLabel(b)
      : b.missing
        ? t("父任务不可用", "Unavailable parent")
        : "";
  if (
    !path &&
    !b.children.length &&
    !b.lists.length &&
    !a.data.meta.get(b.id)?.source
  )
    return null;
  return (
    <span className="tr-meta">
      {path && (
        <span className="tr-path" title={path}>
          {path}
        </span>
      )}
      {b.children.length > 0 && (
        <button
          type="button"
          title={t("聚焦此分支", "Focus branch")}
          onClick={() => a.focusOn(b.id)}
        >
          <GitBranch size={12} />
          {b.completed}/{b.leaves}
        </button>
      )}
      {b.lists.slice(0, 2).map((id) => {
        const l = a.tree.lists.find((x) => x.id === id);
        return l ? (
          <span className="tr-tag" key={id}>
            <Mark list={l} />
            {l.name}
          </span>
        ) : null;
      })}
      {b.lists.length > 2 && <small>+{b.lists.length - 2}</small>}
      {a.data.meta.get(b.id)?.source && (
        <span>{t("个人副本", "Personal copy")}</span>
      )}
    </span>
  );
}
export function BranchFields({ tree: a, b }: Controller & { b: Branch }) {
  return (
    <div className="tr-fields">
      <button
        type="button"
        disabled={a.locked}
        onClick={() => a.setPanel({ mode: "pick", ids: [b.id] })}
      >
        <Tags size={14} />
        {t("清单", "Lists")} · {b.lists.length}
      </button>
      <button
        type="button"
        disabled={a.locked}
        onClick={() => a.action(b, "branch")}
      >
        <GitBranch size={14} />
        {b.parent ? pathLabel(b) : t("分支管理", "Manage branch")}
      </button>
      {a.active.map((l) => (
        <label key={l.id}>
          <input
            type="checkbox"
            checked={b.lists.includes(l.id)}
            disabled={a.locked}
            onChange={(e) => a.assign([b.id], l.id, e.target.checked)}
          />
          <Mark list={l} />
          {l.name}
        </label>
      ))}
      {b.children.length > 0 && (
        <small>
          {t(
            "详情里的状态只改当前任务。需要完成整支时，请从列表勾选父任务。",
            "Status here changes this task only. To finish the branch, check the parent in the list.",
          )}
        </small>
      )}
      <small>
        {t(
          "清单与层级变更即时保存，可撤销。",
          "List and hierarchy changes save immediately and can be undone.",
        )}
      </small>
      {!a.panel && a.message && <p role="alert">{a.message}</p>}
    </div>
  );
}
export function BranchActions({ tree: a, b }: Controller & { b: Branch }) {
  return (
    <span className="tr-actions">
      <button
        type="button"
        title={t("添加子任务", "Add subtask")}
        aria-label={
          t("添加子任务", "Add subtask") + " · " + b.item.row.task.title
        }
        disabled={a.locked || b.item.row.task.duplicate}
        onClick={() => a.child(b)}
      >
        <Plus size={15} />
      </button>
      <button
        type="button"
        aria-label={
          t("管理分支", "Manage branch") + " · " + b.item.row.task.title
        }
        disabled={a.locked || b.item.row.task.duplicate}
        onClick={() => a.action(b, "branch")}
      >
        <Ellipsis size={15} />
      </button>
    </span>
  );
}
export function TreeGrip({ tree: a, b }: Controller & { b: Branch }) {
  const drag = useRef<{ x: number; y: number; id: number } | undefined>(
    undefined,
  );
  const last = useRef<HTMLElement | undefined>(undefined);
  function reset() {
    if (last.current) delete last.current.dataset.trDrop;
    last.current = undefined;
  }
  function cancel() {
    reset();
    drag.current = undefined;
  }
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    window.addEventListener("keydown", esc);
    window.addEventListener("blur", cancel);
    return () => {
      cancel();
      window.removeEventListener("keydown", esc);
      window.removeEventListener("blur", cancel);
    };
  }, []);
  function point(e: PointerEvent, commit = false) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const { clientX: x, clientY: y } = e;
    reset();
    if (Math.hypot(x - d.x, y - d.y) < 5) return;
    const target = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-tr-id],[data-task-list]");
    if (!target) return;
    last.current = target;
    const list = target.dataset.taskList;
    if (list) {
      target.dataset.trDrop = "list";
      if (commit) a.assign([b.id], list);
      return;
    }
    const dest = target.dataset.trId!;
    if (dest === b.id) return;
    const rect = target.getBoundingClientRect(),
      fraction = (y - rect.top) / rect.height;
    const drop =
      fraction < 0.25 ? "before" : fraction > 0.75 ? "after" : "child";
    target.dataset.trDrop = drop;
    if (commit) a.move(b.id, dest, drop);
  }
  return (
    <button
      className="tr-grip"
      disabled={a.locked || b.item.row.task.duplicate}
      aria-label={t("移动层级", "Move in tree") + " · " + b.item.row.task.title}
      title={t(
        "拖动到上方、下方或行中间，或拖入清单。→ 缩进，← 提升。",
        "Drop above, below, on a parent or into a list. Right to indent, Left to promote.",
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => point(e)}
      onPointerUp={(e) => {
        point(e, true);
        cancel();
      }}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          a.indent(b, e.key === "ArrowLeft");
        }
      }}
    >
      <GripVertical size={14} />
    </button>
  );
}
export function TreePanel({
  tree: a,
  today,
  closeDetail,
}: Controller & { today: string; closeDetail: () => void }) {
  const p = a.panel;
  const initial = p?.mode === "manage" ? p.draft : undefined;
  const [draft, setDraft] = useState(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [step, setStep] = useState(1);
  const [edits, setEdits] = useState(new Map<string, boolean>());
  const [parent, setParent] = useState("");
  const [inherit, setInherit] = useState(true);
  const [also, setAlso] = useState(false);
  const [reviewLimit, setReviewLimit] = useState(100);

  const [listOrder, setListOrder] = useState(a.tree.lists);
  if (!p) return null;
  const b = "id" in p ? a.data.index.get(p.id) : undefined;
  const title = {
    manage: initial?.name
      ? t("管理清单", "Manage list")
      : t("新建清单", "New list"),
    pick: t("所属清单", "Lists"),
    child:
      p.mode === "child" && p.after
        ? t("新建同级任务", "New sibling")
        : t("添加子任务", "Add subtask"),
    branch: t("管理分支", "Manage branch"),
    complete: t("完成任务", "Complete task"),
    shift: t("整支平移", "Shift branch"),
    delete: t("删除任务", "Delete task"),
    copy: t("新建一次性副本", "Copy as one-time tasks"),
    save: t("保存筛选", "Save filter"),
  }[p.mode];
  const close = () => {
    a.setMessage("");
    a.setPanel(undefined);
  };
  function apply(l: ListSpec) {
    return a.commit({
      ...a.tree,
      lists: listOrder.some((x) => x.id === l.id)
        ? listOrder.map((x) => (x.id === l.id ? l : x))
        : [...listOrder, l],
    });
  }
  let body: ReactNode = null;
  let submit: (() => Promise<void> | void) | undefined;
  let action = t("保存", "Save");
  let disabled = false,
    danger = false;
  if (p.mode === "manage" && draft) {
    const idx = listOrder.findIndex((l) => l.id === draft.id);
    function order(offset: number) {
      const n = [...listOrder];
      [n[idx], n[idx + offset]] = [n[idx + offset], n[idx]];
      setListOrder(n);
    }
    if (p.remove) {
      body = (
        <p>
          {t(
            "删除清单及相关筛选，所有任务保留。",
            "Remove this list and related filters. All tasks will remain.",
          )}
          {a.tree.filters.filter(f=>f.lists.includes(draft.id)).map(f=><span key={f.id}> · {f.name}</span>)}
        </p>
      );
      danger = true;
      action = t("删除清单", "Delete list");
      submit = () => a.commit(removeList(a.tree, draft.id));
    } else {
      disabled =
        !name.trim() ||
        a.tree.lists.some(
          (l) =>
            l.id !== draft.id &&
            l.name.toLowerCase() === name.trim().toLowerCase(),
        );
      submit = () => apply({ ...draft, name: name.trim() });
      body = (
        <>
          <input
            data-autofocus
            aria-label={t("清单名称", "List name")}
            placeholder={t("清单名称", "List name")}
            value={name}
            maxLength={48}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="tr-choice">
            {symbols.map((Icon, i) => (
              <button
                aria-label={t("图标", "Icon") + " " + (i + 1)}
                aria-pressed={draft.icon === i}
                key={i}
                onClick={() => setDraft({ ...draft, icon: i })}
              >
                <Icon size={17} />
              </button>
            ))}
          </div>
          <div className="tr-choice">
            {colors.map((c, i) => (
              <button
                aria-label={t("颜色", "Color") + " " + (i + 1)}
                aria-pressed={draft.color === i}
                key={i}
                onClick={() => setDraft({ ...draft, color: i })}
              >
                <i style={{ background: c }}>
                  {draft.color === i && <Check size={13} />}
                </i>
              </button>
            ))}
          </div>
          <label>
            <input
              type="checkbox"
              checked={draft.pinned}
              onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })}
            />
            {t("置顶", "Pin list")}
          </label>
          {idx >= 0 && (
            <div className="tr-choice">
              <button disabled={!idx} onClick={() => order(-1)}>
                <ArrowUp size={14} />
                {t("上移", "Up")}
              </button>
              <button
                disabled={idx === listOrder.length - 1}
                onClick={() => order(1)}
              >
                <ArrowDown size={14} />
                {t("下移", "Down")}
              </button>
              <button
                onClick={() =>
                  void a.attempt(() =>
                    apply({ ...initial!, archived: !draft.archived }),
                  )
                }
              >
                {draft.archived ? t("恢复", "Restore") : t("归档", "Archive")}
              </button>
              <button
                className="tr-danger"
                onClick={() => a.setPanel({ ...p, remove: true })}
              >
                {t("删除清单", "Delete list")}
              </button>
            </div>
          )}
        </>
      );
    }
  } else if (p.mode === "pick") {
    body = (
      <>
        {!a.active.length && <p>{t("还没有清单。", "No lists yet.")}</p>}
        {a.tree.lists.map((l) => {
          const count = p.ids.filter((id) =>
            a.data.index.get(id)?.lists.includes(l.id),
          ).length;
          return (
            <label key={l.id}>
              <input
                type="checkbox"
                ref={(el) => {
                  if (el)
                    el.indeterminate =
                      !edits.has(l.id) && count > 0 && count < p.ids.length;
                }}
                checked={edits.get(l.id) ?? count === p.ids.length}
                onChange={(e) =>
                  setEdits(new Map(edits).set(l.id, e.target.checked))
                }
              />
              <Mark list={l} />
              {l.name}
              {l.archived && t("（已归档）", " (archived)")}
            </label>
          );
        })}
        <button
          onClick={() => a.setPanel({ mode: "manage", draft: makeList() })}
        >
          <Plus size={15} />
          {t("新建清单", "New list")}
        </button>
        <small>
          {t(
            "取消勾选只会移出清单，任务保留。",
            "Removing memberships keeps the tasks.",
          )}
        </small>
      </>
    );
    submit = () => {
      let next = a.tree;
      for (const [id, value] of edits)
        next = changeLists(next, p.ids, id, value);
      return a.commit(next);
    };
    disabled = !edits.size;
  } else if (p.mode === "save") {
    body = (
      <input
        data-autofocus
        value={name}
        maxLength={48}
        placeholder={t("筛选名称", "Filter name")}
        onChange={(e) => setName(e.target.value)}
      />
    );
    disabled = !name.trim();
    submit = () =>
      a.commit({
        ...a.tree,
        filters: [
          ...a.tree.filters,
          {
            id: crypto.randomUUID(),
            name: name.trim(),
            lists: a.selected,
            all: a.every,
          },
        ],
      });
  } else if (!b) {
    body = (
      <p>
        {t("这项任务已不可用，请刷新。", "This task is unavailable. Refresh.")}
      </p>
    );
  } else if (p.mode === "child") {
    const par = p.after ? b.parent : b;
    const inherited =
      par?.lists.filter((k) => a.active.some((l) => l.id === k)) ?? [];
    body = (
      <>
        {par && <p>{pathLabel(par, true)}</p>}
        <input
          data-autofocus
          aria-label={t("新任务标题", "New task title")}
          maxLength={1500}
          value={name}
          placeholder={t("任务标题", "Task title")}
          onChange={(e) => setName(e.target.value)}
        />
        {!!inherited.length && (
          <label>
            <input
              type="checkbox"
              checked={inherit}
              onChange={(e) => setInherit(e.target.checked)}
            />
            {t("沿用父任务当前清单", "Copy parent’s current lists")}
          </label>
        )}
        <small>
          {t(
            "创建为个人任务，所属清单与日期可单独修改。",
            "Creates a personal task with independent dates and lists.",
          )}
        </small>
      </>
    );
    action = t("添加", "Add");
    disabled = !name.trim();
    submit = async () => {
      await a.createTask(
        {
          id: crypto.randomUUID(),
          title: name.trim(),
          due: today || undefined,
        },
        par?.id ?? null,
        [...a.selected, ...(inherit ? inherited : [])],
        p.after,
      );
      closeDetail();
    };
  } else if (p.mode === "branch") {
    const source = a.data.meta.get(b.id)?.source;
    body = (
      <>
        <strong>{pathLabel(b, true)}</strong>
        <div className="tr-choice">
          <button
            onClick={() => {
              a.focusOn(b.id);
              closeDetail();
            }}
          >
            <Target size={14} />
            {t("聚焦此分支", "Focus branch")}
          </button>
          <button onClick={() => a.child(b)}>
            <Plus size={14} />
            {t("添加子任务", "Add subtask")}
          </button>
          <button onClick={() => a.setPanel({ mode: "pick", ids: [b.id] })}>
            <Tags size={14} />
            {t("所属清单", "Lists")}
          </button>
        </div>
        <div className="tr-choice">
          <button
            disabled={!b.parent && !b.missing}
            onClick={() => a.move(b.id, b.parent?.id ?? null, "after")}
          >
            <ArrowUpLeft size={14} />
            {t("提升一级", "Promote")}
          </button>
          <button onClick={() => a.indent(b, false)}>
            <ArrowDownRight size={14} />
            {t("缩进一级", "Indent")}
          </button>
        </div>
        <div className="tr-choice">
          <select
            aria-label={t("移动到父任务", "Move to parent")}
            value={parent}
            onChange={(e) => setParent(e.target.value)}
          >
            <option value="">{t("选择父任务…", "Choose parent…")}</option>
            {a.data.sequence
              .filter((x) => x !== b && !x.item.row.task.duplicate)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {pathLabel(x, true)}
                </option>
              ))}
          </select>
          <button
            disabled={!parent}
            onClick={() => a.move(b.id, parent, "child")}
          >
            {t("移动", "Move")}
          </button>
        </div>
        {source && (
          <div className="tr-choice">
            <span>
              {a.data.index.get(source)?.item.row.task.title ??
                t("来源暂不可用", "Source unavailable")}
            </span>
            <button
              onClick={() =>
                void a.attempt(() =>
                  a.commit({
                    ...a.tree,
                    nodes: a.tree.nodes.map((n) =>
                      n.id === b.id ? { ...n, source: null } : n,
                    ),
                  }),
                )
              }
            >
              <Link2Off size={14} />
              {t("解除关联", "Unlink")}
            </button>
          </div>
        )}
        <button onClick={() => a.action(b, "shift")}>
          <ArrowRightLeft size={14} />
          {t("整支平移", "Shift branch")}
        </button>
        <button onClick={() => a.action(b, "copy")}>
          <Copy size={14} />
          {t("从此分支新建一次性副本", "Copy branch as one-time tasks")}
        </button>
        {b.item.row.document.personal && (
          <button className="tr-danger" onClick={() => a.action(b, "delete")}>
            <Trash2 size={14} />
            {t("删除任务", "Delete task")}
          </button>
        )}
      </>
    );
  } else {
    if (p.mode === "manage") return null;
    const mode = p.mode;
    const { all, missing, hidden } = a.affected(b);
    const whole = mode === "shift" || mode === "copy" || also;
    const targets = (whole ? all : [b]).filter(
      (x) => mode !== "shift" || x.item.row.task.plan,
    );
    const blocked =
      mode !== "copy" && targets.some((x) => !x.item.row.document.personal);
    disabled =
      (whole && missing) ||
      !targets.length ||
      (blocked && !(mode === "complete" && !whole)) ||
      (mode === "shift" &&
        (!Number.isInteger(step) || !step || Math.abs(step) > 3650));
    danger = mode === "delete";
    action = danger
      ? t("确认删除", "Delete") + " · " + targets.length + (whole && hidden > 0 ? t("（含隐藏 " + hidden + " 项）", " (" + hidden + " hidden)") : "")
      : mode === "copy"
        ? t("创建副本", "Create copy")
        : mode === "shift"
          ? t("确认平移", "Shift")
          : whole
            ? t("完成整支", "Complete branch")
            : t("仅完成当前项", "Complete this task");
    submit = async () => {
      await a.operate(b, mode, step, whole);
      closeDetail();
    };
    body = (
      <>
        <strong>{pathLabel(b, true)}</strong>
        {mode === "delete" && (
          <p>
            {t(
              "默认将直接子任务提升一级，保留它们的清单。",
              "Direct children will move up one level and keep their lists.",
            )}
          </p>
        )}
        {mode === "complete" && (
          <p>
            {t(
              "仍有未完成的子任务，请选择完成范围。",
              "There are unfinished tasks. Choose the scope.",
            )}
          </p>
        )}
        {mode === "copy" && (
          <p>
            {t(
              "保留标题、层级、清单、截止和计划。新副本不重复，不设提醒。",
              "Copies titles, hierarchy, lists, due dates and plans. No repeats or reminders.",
            )}
          </p>
        )}
        {(mode === "delete" || mode === "complete") &&
          b.children.length > 0 && (
            <label>
              <input
                type="checkbox"
                checked={also}
                onChange={(e) => setAlso(e.target.checked)}
              />
              {mode === "delete"
                ? t("删除整支", "Delete branch")
                : t("完成整支", "Complete branch")}{" "}
              · {all.length}
            </label>
          )}
        {mode === "shift" && (
          <label>
            {t("计划平移天数", "Shift plans by days")}
            <input
              type="number"
              min={-3650}
              max={3650}
              value={step}
              onChange={(e) => setStep(Number(e.target.value))}
            />
          </label>
        )}
        <small>
          {t("影响任务", "Affected tasks")} · {targets.length}
          {whole &&
            hidden > 0 &&
            t(
              "，含筛选外 " + hidden + " 项",
              ", including " + hidden + " filtered out",
            )}
        </small>
        {whole && missing && (
          <p role="alert">
            {t(
              "部分子项不可用，已停止整支操作。",
              "Some descendants are unavailable. Branch action blocked.",
            )}
          </p>
        )}
        {blocked && disabled && (
          <p role="alert">
            {t(
              "含文档行动项，无法一起修改。可先创建个人副本。",
              "Contains note tasks. Create a personal copy first.",
            )}
          </p>
        )}
        <ul>
          {targets.slice(0, reviewLimit).map((x) => {
            const plan = x.item.row.task.plan;
            return (
              <li key={x.id}>
                {x.item.row.task.title}
                {mode === "shift" &&
                  plan &&
                  Number.isInteger(step) &&
                  Math.abs(step) <= 3650 && (
                    <small>
                      {plan.start} – {plan.end} → {addDays(plan.start, step)} –{" "}
                      {addDays(plan.end, step)}
                    </small>
                  )}
              </li>
            );
          })}
        </ul>
        {targets.length > reviewLimit && (
          <button type="button" onClick={() => setReviewLimit(n => n + 100)}>
            {t("继续核对", "Show more")} · {reviewLimit}/{targets.length}
          </button>
        )}
      </>
    );
  }
  return (
    <ModalDialog
      className="tr-dialog"
      busy={a.saving}
      label={title}
      onClose={close}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label={t("关闭", "Close")} onClick={close}>
          <X size={16} />
        </button>
      </header>
      <div
        className="tr-body"
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            e.target instanceof HTMLInputElement &&
            e.target.type !== "checkbox" &&
            !isImeEvent(e.nativeEvent) &&
            !disabled &&
            submit &&
            !a.locked
          ) {
            e.preventDefault();
            void a.attempt(submit);
          }
        }}
      >
        {body}
        {a.message && <p role="alert">{a.message}</p>}
      </div>
      {submit && (
        <footer>
          <button onClick={close}>{t("取消", "Cancel")}</button>
          <button
            className={danger ? "tr-warn" : "tr-primary"}
            disabled={a.locked || disabled}
            onClick={() => void a.attempt(submit!)}
          >
            {action}
          </button>
        </footer>
      )}
    </ModalDialog>
  );
}
