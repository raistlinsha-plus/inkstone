import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  FileText,
  FolderOpen,
  Import,
  MessageCircle,
  Network,
  PenLine,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import {useRecentBook} from "../epub/useRecentBook";
import { useLocale } from "../i18n";
import {
  searchHistory,
  searchTasks,
  type HistoryHit,
} from "../space/quickSearch";
import { scanTrackedTasks } from "../content/tasks";
import type { LibraryView } from "../library";
import type { SearchDestination } from "./QuickSearch";
import {
  activityVisible,
  openedAt,
  recentDocuments,
  oldNotes,
  readExcluded,
  saveExcluded,
} from "./deskActivity";
import { restoreLocation } from "./workLocation";
import "./study-desk.css";

type Item = {
  key: string;
  title: string;
  label: string;
  at: number;
  target: SearchDestination;
};
type Props = {
  library: LibraryView;
  project: string;
  libraryId: string;
  name: string;
  books?: boolean;
  suspended: boolean;
  busy: boolean;
  currentTitle?: string;
  currentId?: string;
  back: () => void;
  write: () => void;
  file: () => void;
  map: () => void;
  chat: () => void;
  settings: () => void;
  documents: () => void;
  open: (target: SearchDestination) => void;
};

export default function StudyDesk(p: Props) {
  const { t } = useLocale();
  const visible = activityVisible();
  const recentBook=useRecentBook(!!p.books && visible);

  const [extra, setExtra] = useState<{
    history: HistoryHit[];
    tasks: Item[];
    partial: boolean;
  }>();
  const [frozen, freeze] = useState<Item | null>();
  const [show, setShow] = useState("");
  const root = useRef<HTMLElement>(null);
  const shuffle = useRef<HTMLButtonElement>(null);
  const key =
    "inkstone:desk-excluded:" + JSON.stringify([p.libraryId, p.project]);
  const [excluded, setExcluded] = useState(() => readExcluded(key));
  const [error, setError] = useState(false);

  useEffect(() => {
    root.current
      ?.querySelector<HTMLButtonElement>(".study-go")
      ?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    setExtra(undefined);
    if (
      !visible ||
      !p.project ||
      !p.library.projects.some((x) => x.id === p.project && !x.archived)
    )
      return;
    let active = true;
    Promise.allSettled([
      searchHistory({ projectId: p.project, query: "" }),
      searchTasks(),
    ]).then(([a, b]) => {
      if (!active) return;
      const tasks: Item[] = [];
      if (b.status === "fulfilled")
        for (const row of b.value ?? []) {
          const task = scanTrackedTasks(row.content)[0];
          if (task && !task.done)
            tasks.push({
              key: "t" + row.id,
              title: task.title,
              label: t("个人任务", "Personal task"),
              at: 0,
              target: { kind: "task", id: row.id },
            });
          if (tasks.length === 2) break;
        }
      setExtra({
        history: a.status === "fulfilled" ? (a.value ?? []) : [],
        tasks,
        partial: a.status === "rejected" || b.status === "rejected",
      });
    });
    return () => {
      active = false;
    };
  }, [p.project, visible]);
  const notes = oldNotes(p.library, p.project, excluded);
  const pick = notes.find((d) => d.id === show);
  function flip() {
    const rest = notes.filter((d) => d.id !== show);
    setShow(rest[Math.floor(Math.random() * rest.length)]?.id ?? "");
  }
  function exclude(ids: string[]) {
    try {
      saveExcluded(key, ids);
      setExcluded(ids);
      setShow("");
      setError(false);
      shuffle.current?.focus();
    } catch {
      setError(true);
    }
  }
  const rows: Item[] = recentDocuments(p.library, p.project).map((d) => ({
    key: "d" + d.id,
    title: d.title,
    at: openedAt(d),
    label: t("文档", "Documents"),
    target: { kind: "file", path: d.path, documentId: d.id },
  }));
  if (visible) {
    for (const h of extra?.history ?? [])
      rows.push({
        key: "c" + h.id,
        title: h.title,
        label: t("会话", "Conversation"),
        at: Date.parse(h.updatedAt) || 0,
        target: { kind: "history", id: h.id, general: h.general },
      });
    rows.push(...(extra?.tasks ?? []));
  }
  const last = restoreLocation(true, true);
  const weight = (r: Item) =>
    last.project === p.project &&
    ((last.destination === "chat" &&
      r.target.kind === "history" &&
      r.target.id === last.conversation) ||
      (last.destination === "tasks" && r.target.kind === "task"))
      ? Infinity
      : r.at;
  const unique = new Map<string, Item>();
  for (const r of rows.sort((a, b) => weight(b) - weight(a)))
    if (!unique.has(r.key)) unique.set(r.key, r);
  const items = Array.from(unique.values()).filter(
    (row) => !p.suspended || row.key !== p.currentId,
  );
  const first = p.suspended
    ? undefined
    : frozen === undefined
      ? items[0]
      : items.find((row) => row.key === frozen?.key);
  const others = items.filter((row) => row !== first).slice(0, 4);
  const back = p.suspended;
  const currentTitle = visible ? p.currentTitle : undefined;
  const go = back ? p.back : first ? () => p.open(first.target) : p.write;
  const caption = back
    ? t("继续上次", "Resume")
    : first
      ? t("继续", "Continue")
      : t("写一笔", "Write a note");
  const Icon = first || back ? ArrowRight : PenLine;
  return (
    <main
      ref={root}
      className="study-desk"
      aria-label={t("书桌", "Desk")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing && !p.busy) {
          e.preventDefault();
          e.stopPropagation();
          if (pick) {
            setShow("");
            shuffle.current?.focus();
          } else p.back();
        }
      }}
    >
      <div className="study-page">
        <div className="study-nav">
          <button onClick={p.back} disabled={p.busy}>
            <ArrowLeft />
            {back
              ? t("返回工作区", "Back to workspace")
              : t("进入工作区", "Open workspace")}
          </button>
          <button onClick={p.settings}>
            <Settings2 />
            {t("设置", "Settings")}
          </button>
        </div>
        <section className="study-intro">
          <div className="study-kicker">
            <BookOpen />
            {p.name}
          </div>
          <h1 title={back ? currentTitle : first?.title}>
            {back
              ? currentTitle || t("书桌", "Desk")
              : first?.title ||
                t("今天想写点什么？", "What would you like to write?")}
          </h1>
          <p>
            {back
              ? t("当前工作已保留", "Your work is still open")
              : first?.label ||
                t(
                  "笔记保存在本机，离线也能写。",
                  "Notes stay on this Mac. Write offline anytime.",
                )}
          </p>
          <div className="study-actions">
            <button
              className="study-go"
              disabled={p.busy}
              onPointerDown={() => freeze(first ?? null)}
              onPointerCancel={() => freeze(undefined)}
              onKeyDown={() => freeze(first ?? null)}
              onBlur={() => freeze(undefined)}
              onClick={go}
            >
              <Icon />
              {caption}
            </button>
            {(back || first) && (
              <button disabled={p.busy} onClick={p.write}>
                <PenLine />
                {t("写一笔", "Write a note")}
              </button>
            )}
            <button disabled={p.busy} onClick={p.file}>
              <Import />
              {t("导入资料", "Import")}
            </button>
            {p.project && (
              <button disabled={p.busy} onClick={p.map}>
                <Network />
                {t("画脑图", "Mind map")}
              </button>
            )}
            {p.books&&<button disabled={p.busy} onClick={()=>window.dispatchEvent(new CustomEvent("inkstone:books"))}><BookOpen/>{t("电子书","Books")}</button>}
            <button disabled={p.busy} onClick={p.chat}>
              <MessageCircle />
              {t("聊一聊", "Chat")}
            </button>
          </div>
        </section>
        {recentBook&&visible&&<button className="desk-book" disabled={p.busy} onClick={()=>window.dispatchEvent(new CustomEvent("inkstone:books",{detail:{id:recentBook.id}}))}>
          <BookOpen size={16}/>{t("继续阅读","Continue reading")}<strong>{recentBook.title}</strong><span>{recentBook.chapterTitle}</span><small>{recentBook.progress}%</small>
        </button>}
        <section className="study-library">
          <div className="study-line">
            <button onClick={p.documents} disabled={p.busy}>
              <FolderOpen />
              {t("我的文档", "My documents")}
              <ArrowUpRight />
            </button>
            {visible && (notes.length > 0 || excluded.length > 0) && (
              <div>
                {notes.length > 0 && (
                  <button
                    ref={shuffle}
                    onClick={flip}
                    disabled={!!pick && notes.length === 1}
                  >
                    <RefreshCw />
                    {pick
                      ? t("换一篇", "Another note")
                      : t("随便翻翻", "Revisit a note")}
                  </button>
                )}
                {excluded.length > 0 && (
                  <button onClick={() => exclude([])}>
                    {t("重置排除", "Reset exclusions")} ({excluded.length})
                  </button>
                )}
              </div>
            )}
          </div>
          {error && (
            <p role="alert">{t("无法保存设置", "Could not save preference")}</p>
          )}
          {pick && (
            <div className="study-line study-pick">
              <button
                title={pick.title}
                onClick={() =>
                  p.open({ kind: "file", path: pick.path, documentId: pick.id })
                }
                disabled={p.busy}
              >
                <FileText />
                <span>{pick.title}</span>
                <small>
                  {new Date(
                    pick.updated * (pick.updated < 1e12 ? 1000 : 1),
                  ).toLocaleDateString()}
                </small>
              </button>
              <button onClick={() => exclude([...excluded, pick.id])}>
                {t("以后不展示此篇", "Exclude this note")}
              </button>
              <button
                aria-label={t("关闭", "Close")}
                onClick={() => {
                  setShow("");
                  shuffle.current?.focus();
                }}
              >
                <X />
              </button>
            </div>
          )}
          {others.map((row) => (
            <button
              key={row.key}
              className="study-row"
              onClick={() => p.open(row.target)}
              disabled={p.busy}
              title={row.title}
            >
              {row.target.kind === "history" ? (
                <MessageCircle />
              ) : row.target.kind === "task" ? (
                <Check />
              ) : (
                <FileText />
              )}
              <span>{row.title}</span>
              <small>{row.label}</small>
              <ArrowRight />
            </button>
          ))}
          {visible && extra?.partial && (
            <small>
              {t("部分最近记录暂时不可用", "Some recent items are unavailable")}
            </small>
          )}
        </section>
      </div>
    </main>
  );
}
