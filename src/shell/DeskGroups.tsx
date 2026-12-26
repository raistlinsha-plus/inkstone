import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  MessageSquareText,
  FileText,
  X,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { useLocale } from "../i18n";
import type { LibraryView } from "../library";
import type { SearchDestination } from "./QuickSearch";
import {
  deskEnabled,
  enableDesk,
  deskKey,
  sameRef,
  toggleItem,
  orderItem,
  loadDesks,
  saveDesks,
  type DeskGroup,
  type DeskEntry,
  type DeskState,
  type DeskRef,
} from "../space/deskGroups";
import "./desk-groups.css";

type Props = {
  project: string;
  library: LibraryView;
  onBack: () => void;
  onClose: () => void;
  returnFocus?: HTMLElement;
  onOpen: (destination: SearchDestination, project: string) => Promise<boolean>;
};

export default function DeskGroups({
  project,
  library,
  onBack,
  onOpen,
  onClose,
  returnFocus,
}: Props) {
  const { t } = useLocale();
  const space = library.projects.find((p) => p.id === project);
  const [enabled, setEnabled] = useState(deskEnabled);
  const [data, setData] = useState<DeskState>();
  const [current, setCurrent] = useState("");
  const [draft, setDraft] = useState<DeskGroup>();
  const [labels, setLabels] = useState<Map<string, DeskEntry>>(new Map());
  const [query, setQuery] = useState("");
  const [chat, setChat] = useState(false);
  const [hits, setHits] = useState<{
    query: string;
    items: DeskEntry[];
    error?: string;
  }>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ groups: DeskGroup[]; id: string }>();
  const [confirm, setConfirm] = useState<"discard" | "dissolve">();
  const [reload, setReload] = useState(0);
  const live = useRef(true);
  const flight = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const group = data?.groups.find((g) => g.id === current) ?? data?.groups[0];
  const editing = !!draft;
  const writable = enabled && !data?.readOnly && !!space && !space.archived;
  const ageGuard = useRef(0);
  const label = t("案头", "Desk groups");
  const back = () => {
    if (flight.current) return;
    if (confirm) {
      setConfirm(undefined);
      return;
    }
    if (draft) {
      setConfirm("discard");
      return;
    }
    onBack();
  };
  useEffect(() => {
    live.current = true;
    const token = ++ageGuard.current;
    setError("");
    loadDesks(project)
      .then((s) => {
        if (live.current && token === ageGuard.current) setData(s);
      })
      .catch((e) => {
        if (live.current && token === ageGuard.current) setError(String(e));
      });
    return () => {
      live.current = false;
      ageGuard.current++;
    };
  }, [project, reload]);
  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(undefined), 15000);
    return () => window.clearTimeout(id);
  }, [undo]);
  useEffect(() => {
    if (editing) nameInput.current?.focus();
  }, [editing]);
  useEffect(() => {
    if (!editing || !chat) return;
    let active = true;
    const timer = window.setTimeout(() => {
      loadDesks(project, query)
        .then((result) => {
          if (active) setHits({ query, items: result.choices });
        })
        .catch((reason) => {
          if (active) setHits({ query, items: [], error: String(reason) });
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [chat, editing, query, project]);
  function edit(existing?: DeskGroup) {
    setError("");
    setStatus("");
    setUndo(undefined);
    setConfirm(undefined);
    setChat(false);
    setQuery("");
    setHits(undefined);
    setLabels(new Map(data?.entries.map((e) => [deskKey(e.item), e])));
    setDraft(
      existing ?? {
        id: crypto.randomUUID(),
        name: "",
        items: [],
        active: null,
      },
    );
  }
  const entries = new Map(data?.entries.map((e) => [deskKey(e.item), e]));
  const titleOf = (item: DeskRef) =>
    (editing ? labels : entries).get(deskKey(item))?.title;
  const missing = t(
    "资料已移除、归档或不可用",
    "Removed, archived or unavailable",
  );
  const suggested = draft?.items.map(titleOf).find(Boolean)?.slice(0, 80) ?? "";
  const replace = (s: DeskState, g: DeskGroup) =>
    s.groups.some((x) => x.id === g.id)
      ? s.groups.map((x) => (x.id === g.id ? g : x))
      : [g, ...s.groups];
  async function commit(
    next: DeskGroup[],
    id: string,
    offerUndo = false,
    asCopy = false,
  ) {
    if (!data || flight.current || !writable) return;
    flight.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      let revision = data.revision;
      if (asCopy) {
        const fresh = await loadDesks(project);
        if (!live.current) return;
        revision = fresh.revision;
        next = [...next, ...fresh.groups];
      }
      const result = await saveDesks(project, revision, next);
      if (!live.current) return;
      setData(result);
      setCurrent(id);
      setDraft(undefined);
      setConfirm(undefined);
      setUndo(
        offerUndo && group ? { groups: data.groups, id: group.id } : undefined,
      );
      setStatus(
        offerUndo
          ? t("已移除关联，原件保留。", "References removed. Originals kept.")
          : t("案头已保存", "Desk saved"),
      );
    } catch (e) {
      if (live.current) {
        setError(String(e));
        setConfirm(undefined);
      }
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  function save(copy = false) {
    if (!draft || !data || !draft.items.length) return;
    const next = {
      ...draft,
      id: copy ? crypto.randomUUID() : draft.id,
      name: draft.name.trim() || suggested,
    };
    const before = data.groups.find((g) => g.id === draft.id);
    const removed =
      before?.items.some((i) => !next.items.some((j) => sameRef(j, i))) ??
      false;
    void commit(
      copy ? [next] : replace(data, next),
      next.id,
      !copy && removed,
      copy,
    );
  }
  async function openItem(item: DeskRef) {
    if (flight.current || !data || !group || space?.archived || data.readOnly)
      return;
    flight.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    let opened = false;
    try {
      const fresh = await loadDesks(project);
      if (!live.current) return;
      const entry = fresh.entries.find((e) => sameRef(e.item, item));
      if (fresh.revision !== data.revision || fresh.readOnly || !entry) {
        setData(fresh);
        setUndo(undefined);
        setError(
          entry
            ? t(
                "案头已更新，请核对后打开。",
                "Desk changed. Review it before opening.",
              )
            : missing,
        );
        return;
      }
      const target: SearchDestination =
        item.kind === "conversation"
          ? { kind: "history", general: false, id: item.id }
          : { kind: "file", path: entry.path!, documentId: item.id };
      opened = await onOpen(target, project);
      if (!live.current) return;
      if (!opened) {
        setError(
          t(
            "未打开资料，当前项未变。",
            "Item not opened. The active item is unchanged.",
          ),
        );
        return;
      }
      if (writable && !sameRef(item, group.active)) {
        await saveDesks(
          project,
          fresh.revision,
          replace(fresh, { ...group, active: item }),
        );
      }
      if (live.current) onClose();
    } catch (e) {
      if (live.current)
        setError(
          (opened
            ? t(
                "资料已打开，活动项未保存。",
                "Opened, but the active item could not be saved. ",
              )
            : "") + String(e),
        );
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  function pick(entry: DeskEntry) {
    if (!draft) return;
    setLabels((old) => new Map(old).set(deskKey(entry.item), entry));
    setDraft(toggleItem(draft, entry.item));
  }
  const options: DeskEntry[] = !editing
    ? []
    : chat
      ? hits?.query === query
        ? hits.items
        : []
      : library.documents
          .filter(
            (d) =>
              d.projectId === project &&
              d.status === "ready" &&
              d.title.toLowerCase().includes(query.trim().toLowerCase()),
          )
          .slice(0, 101)
          .map((d) => ({
            item: { kind: "document", id: d.id },
            title: d.title,
            path: d.path,
          }));
  const shown = draft ?? group;
  const isActiveReady = group?.active && entries.has(deskKey(group.active));
  return (
    <ModalDialog
      key="desks"
      className="desk-groups"
      label={label}
      busy={busy}
      onClose={back}
      returnFocus={returnFocus}
      dismissOnBackdrop={false}
    >
      <header>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={back}
        >
          <ChevronLeft size={16} />
          {editing
            ? t("返回案头", "Back to desk")
            : t("搜索与继续", "Search & resume")}
        </button>
        <strong>
          {label} · {space?.title}
        </strong>
        <button
          type="button"
          className="icon-button"
          disabled={busy}
          aria-label={t("关闭案头", "Close desk")}
          onClick={() => (editing ? back() : onClose())}
        >
          <X size={16} />
        </button>
      </header>
      <fieldset disabled={busy || !!confirm}>
        {!editing && (
          <>
            <div className="dg-line">
              <label>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={space?.archived || data?.readOnly}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    enableDesk(checked);
                    setEnabled(checked);
                    setUndo(undefined);
                    setStatus("");
                  }}
                />
                {t("启用案头实验", "Enable desk experiment")}
              </label>
              {writable && data && (
                <button
                  className="button"
                  disabled={data.groups.length >= 100}
                  onClick={() => edit()}
                >
                  {t("新建案头", "New group")}
                </button>
              )}
            </div>
            {!enabled && (
              <small>
                {t(
                  "关闭后已有案头仍可查看和打开。",
                  "Existing groups remain available in read-only mode.",
                )}
              </small>
            )}
            {(space?.archived || data?.readOnly) && (
              <small>
                {t("空间已归档，仅可查看。", "Archived space. View only.")}
              </small>
            )}
            {data && !group && (
              <p>
                {t(
                  "把同一空间的文档、脑图、白板和已存会话留在一起。只保存引用，不会发送给 AI。",
                  "Keep notes, mind maps, boards and saved chats together in this space. Only references are saved. Nothing is sent to AI.",
                )}
              </p>
            )}
            {data && group && (
              <div className="dg-line">
                <select
                  aria-label={t("选择案头", "Choose a group")}
                  value={group.id}
                  onChange={(e) => {
                    setCurrent(e.currentTarget.value);
                    setError("");
                    setStatus("");
                    setUndo(undefined);
                  }}
                >
                  {data.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} · {g.items.length}
                    </option>
                  ))}
                </select>
                {writable && (
                  <>
                    <button className="text-button" onClick={() => edit(group)}>
                      {t("添加与整理", "Add or organize")}
                    </button>
                    <button
                      className="text-button"
                      onClick={() => setConfirm("dissolve")}
                    >
                      {t("解散", "Dissolve")}
                    </button>
                  </>
                )}
              </div>
            )}
            {group?.active && !isActiveReady && (
              <small>
                {t(
                  "上次的活动项不可用，请选择其他资料。",
                  "The active item is unavailable. Choose another item.",
                )}
              </small>
            )}
          </>
        )}
        {draft && (
          <>
            <input
              ref={nameInput}
              maxLength={80}
              aria-label={t("案头名称", "Group name")}
              value={draft.name}
              placeholder={
                suggested ||
                t(
                  "默认用第一项的标题命名",
                  "Defaults to the first item’s title",
                )
              }
              onChange={(e) =>
                setDraft({ ...draft, name: e.currentTarget.value })
              }
            />
            <small>
              {t(
                "只保存同空间的引用。移除或解散保留原件，不改变 AI 权限。",
                "Only same-space links are saved. Removal keeps originals and does not change AI permissions.",
              )}
            </small>
          </>
        )}
        {shown && shown.items.length > 0 && (
          <ol className="dg-members">
            {shown.items.map((item, i) => {
              const title = titleOf(item),
                active = sameRef(item, shown.active);
              const Icon =
                item.kind === "conversation" ? MessageSquareText : FileText;
              return (
                <li
                  key={deskKey(item)}
                  aria-current={active ? "true" : undefined}
                >
                  <Icon size={15} aria-hidden />
                  {draft ? (
                    <span>{title || missing}</span>
                  ) : (
                    <button
                      className="dg-open"
                      disabled={!title || !!data?.readOnly || !!space?.archived}
                      onClick={() => void openItem(item)}
                    >
                      {title || missing}
                    </button>
                  )}
                  {!editing && active && <small>{t("当前", "Active")}</small>}
                  {draft && (
                    <>
                      <button
                        className="icon-button"
                        aria-label={t("上移 ", "Move up ") + (title || i + 1)}
                        disabled={i === 0}
                        onClick={() => setDraft(orderItem(draft, i, i - 1))}
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={t("下移 ", "Move down ") + (title || i + 1)}
                        disabled={i === draft.items.length - 1}
                        onClick={() => setDraft(orderItem(draft, i, i + 1))}
                      >
                        <ArrowDown size={15} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={t("移除 ", "Remove ") + (title || i + 1)}
                        onClick={() => setDraft(toggleItem(draft, item))}
                      >
                        <X size={15} />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {draft && (
          <>
            <div className="dg-line">
              <button
                className="text-button"
                aria-pressed={!chat}
                onClick={() => {
                  setChat(false);
                  setQuery("");
                }}
              >
                {t("空间资料", "Space files")}
              </button>
              <button
                className="text-button"
                aria-pressed={chat}
                onClick={() => {
                  setChat(true);
                  setQuery("");
                }}
              >
                {t("已存会话", "Saved chats")}
              </button>
              <input
                type="search"
                maxLength={200}
                value={query}
                aria-label={t("筛选标题", "Filter by title")}
                placeholder={t("筛选标题", "Filter by title")}
                onChange={(e) => setQuery(e.currentTarget.value)}
              />
            </div>
            <div className="dg-choices">
              {options.slice(0, 100).map((entry) => {
                const checked = draft.items.some((i) => sameRef(i, entry.item));
                return (
                  <label key={deskKey(entry.item)}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && draft.items.length >= 100}
                      onChange={() => pick(entry)}
                    />
                    {entry.title}
                  </label>
                );
              })}
              {options.length > 100 && (
                <small>
                  {t(
                    "仅显示前 100 项，请输入标题筛选。",
                    "Showing 100 results. Filter by title for more.",
                  )}
                </small>
              )}
              {!options.length && (
                <small>
                  {chat && hits?.query !== query
                    ? t("正在查找…", "Searching…")
                    : (chat && hits?.error) ||
                      t("没有可加入的资料", "No available items")}
                </small>
              )}
            </div>
            <div className="dg-line">
              <small>{draft.items.length} / 100</small>
              <button className="button" onClick={back}>
                {t("取消", "Cancel")}
              </button>
              <button
                className="button primary"
                disabled={
                  !draft.items.length ||
                  !(draft.name.trim() || suggested) ||
                  !writable
                }
                onClick={() => save()}
              >
                {t("保存案头", "Save group")}
              </button>
            </div>
          </>
        )}
        {!editing &&
          group &&
          isActiveReady &&
          !data?.readOnly &&
          !space?.archived && (
            <button
              className="button primary"
              onClick={() => void openItem(group.active!)}
            >
              {t("继续上次", "Resume")} · {titleOf(group.active!)}
            </button>
          )}
      </fieldset>
      {!data && !error && (
        <div role="status">{t("正在读取案头…", "Loading groups…")}</div>
      )}
      {confirm && (
        <div className="dg-line" role="alert">
          <span>
            {confirm === "discard"
              ? t("放弃未保存的修改？", "Discard unsaved changes?")
              : t(
                  "仅移除本组关联，保留全部原件。",
                  "Remove only this group. All originals are kept.",
                )}
          </span>
          <button
            className="button"
            disabled={busy}
            onClick={() => setConfirm(undefined)}
          >
            {t("返回", "Go back")}
          </button>
          <button
            className="button"
            disabled={busy}
            onClick={() => {
              if (confirm === "discard") {
                setDraft(undefined);
                setConfirm(undefined);
                setError("");
              } else if (group && data)
                void commit(
                  data.groups.filter((g) => g.id !== group.id),
                  "",
                  true,
                );
            }}
          >
            {confirm === "discard"
              ? t("放弃修改", "Discard edits")
              : t("确认解散", "Dissolve group")}
          </button>
        </div>
      )}
      {status && !error && (
        <div className="dg-line" role="status">
          {status}
          {undo && (
            <button
              className="text-button"
              disabled={busy || !!confirm}
              onClick={() => void commit(undo.groups, undo.id)}
            >
              {t("撤销", "Undo")}
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="dg-line" role="alert">
          <span>{error}</span>
          <button
            className="button"
            disabled={busy || !!confirm}
            onClick={() => {
              setData(undefined);
              setUndo(undefined);
              setDraft(undefined);
              setReload((n) => n + 1);
            }}
          >
            {editing
              ? t("放弃修改并刷新", "Discard changes and reload")
              : t("重新载入", "Reload")}
          </button>
          {editing && draft.items.length > 0 && (
            <button
              className="button"
              disabled={busy || !!confirm}
              onClick={() => save(true)}
            >
              {t("另存副本", "Save a copy")}
            </button>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
