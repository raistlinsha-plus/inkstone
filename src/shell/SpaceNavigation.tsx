import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { loadCompanionState } from "../companion/state";
import {
  BookOpen,
  CalendarDays,
  ListChecks,
  Folder,
  PawPrint,
  Search,
  Sparkles,
  MoreHorizontal,
  Pin,
  PinOff,
  type LucideIcon,
} from "lucide-react";
import { msg, useLocale } from "../i18n";
import { dismissOnOutside, focusMenuButton } from "../platform/menu";
import { isImeEvent } from "../platform/ime";
import "./space-navigation.css";
import {
  rememberStartup,
  calendarPinned,
  rememberCalendar,
  lastPlanView,
  rememberPlanView,
  companionPinned,
  rememberCompanionPin,
  aiFirstPreference,
  rememberAiFirst,
  startupPreference,
  searchPinned,
  rememberSearchPin,
  type StartDestination,
} from "./workLocation";

type Props = {
  disabled: boolean;
  generalDisabled?: boolean;
  calendarOpen: boolean;
  tasksOpen: boolean;
  generalOpen: boolean;
  booksOpen?: boolean;
  onBooks?: () => void;
  homeOpen?: boolean;
  searchOpen?: boolean;
  onHome: () => void;
  onGeneralAsk?: () => void;
  onCalendar: () => void;
  onTasks: () => void;
  onSearch: () => void;
  companionOpen?: boolean;
  onCompanion?: () => void;
};
export default function SpaceNavigation({
  disabled,
  generalDisabled = disabled,
  calendarOpen,
  tasksOpen,
  generalOpen,
  booksOpen,
  onBooks,
  homeOpen,
  searchOpen,
  onHome,
  onGeneralAsk,
  onCalendar,
  onTasks,
  onSearch,
  companionOpen = false,
  onCompanion,
}: Props) {
  const { t } = useLocale();
  const [pinned, setPinned] = useState(companionPinned);
  const [calendar, pinCalendar] = useState(calendarPinned);
  useEffect(() => {
    if (calendarOpen || tasksOpen)
      rememberPlanView(calendarOpen ? "calendar" : "tasks");
  }, [tasksOpen, calendarOpen]);
  const [showSearch, setShowSearch] = useState(searchPinned);
  const [aiFirst, setAiFirst] = useState(aiFirstPreference);
  const [startup, setStartup] = useState(startupPreference);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const available = !!onCompanion && !onBooks;
  useEffect(() => {
    if (!available || pinned !== null) return;
    // Migrate only the rail placement. Do not change the companion or its data.
    let live = true;
    void loadCompanionState()
      .then((state) => {
        if (live) setPinned(state?.settings?.enabled === true);
      })
      .catch(() => {
        if (live) setPinned(false);
      });
    return () => {
      live = false;
    };
  }, [available, pinned]);
  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const anchor = trigger.current,
      panel = menu.current;
    const place = () => {
      const box = anchor.getBoundingClientRect();
      panel.style.left =
        Math.max(
          6,
          Math.min(box.right + 9, window.innerWidth - panel.offsetWidth - 6),
        ) + "px";
      panel.style.top =
        Math.max(
          6,
          Math.min(
            box.bottom - panel.offsetHeight,
            window.innerHeight - panel.offsetHeight - 6,
          ),
        ) + "px";
    };
    const outside = dismissOnOutside(
      (e) =>
        e.composedPath().includes(panel) || e.composedPath().includes(anchor),
      () => setOpen(false),
    );
    place();
    focusMenuButton(panel, "Home");
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      outside();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open, available]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const pin = () => {
    const next = !pinned;
    setPinned(next);
    close();
    rememberCompanionPin(next);
  };
  const current = booksOpen
    ? "books"
    : companionOpen
      ? "companion"
      : searchOpen
        ? "search"
        : generalOpen
          ? "ask"
          : tasksOpen
            ? "tasks"
            : calendarOpen
              ? calendar
                ? "calendar"
                : "tasks"
              : homeOpen
                ? "home"
                : null;
  function item(
    id: string,
    Icon: LucideIcon,
    label: string,
    caption: string,
    handler: () => void,
    blocked = disabled,
  ) {
    const active = current === id;
    return (
      <button
        type="button"
        key={id}
        id={id === "companion" ? "companion-entry" : undefined}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        className={active ? "active" : undefined}
        disabled={blocked}
        onClick={handler}
      >
        <Icon size={18} />
        <span className="rail-caption">{caption}</span>
      </button>
    );
  }
  const docsLink = item(
    "home",
    Folder,
    msg("我的文档"),
    t("文档", "Docs"),
    onHome,
  );
  const chatLink =
    onGeneralAsk &&
    item(
      "ask",
      Sparkles,
      calendar ? t("AI 助手", "AI assistant") : t("助手", "Assistant"),
      calendar ? t("AI 助手", "AI") : t("助手", "Assistant"),
      onGeneralAsk,
      generalDisabled,
    );
  return (
    <nav className="main-nav space-nav" aria-label={msg("空间功能")}>
      {aiFirst ? [chatLink, docsLink] : [docsLink, chatLink]}
      {onBooks &&
        item(
          "books",
          BookOpen,
          t("书架", "Bookshelf"),
          t("书架", "Books"),
          onBooks,
        )}
      {showSearch &&
        item(
          "search",
          Search,
          msg("搜索资料"),
          t("搜索", "Search"),
          onSearch,
          false,
        )}
      {item(
        "tasks",
        ListChecks,
        calendar ? t("任务", "Tasks") : t("计划", "Plan"),
        calendar ? t("任务", "Tasks") : t("计划", "Plan"),
        !calendar && lastPlanView() === "calendar" ? onCalendar : onTasks,
      )}
      {calendar &&
        item(
          "calendar",
          CalendarDays,
          t("日历", "Calendar"),
          t("日历", "Calendar"),
          onCalendar,
        )}
      <div className="rail-separator" aria-hidden="true" />
      {available &&
        pinned &&
        item(
          "companion",
          PawPrint,
          msg("书房同伴"),
          t("同伴", "Buddy"),
          onCompanion,
        )}
      {
        <>
          <button
            ref={trigger}
            type="button"
            id={!pinned ? "companion-entry" : undefined}
            aria-label={t("更多", "More")}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            aria-current={
              (!booksOpen && (!pinned || !!onBooks) && companionOpen) ||
              (!booksOpen && !showSearch && searchOpen)
                ? "page"
                : undefined
            }
            className={
              (!booksOpen && (!pinned || !!onBooks) && companionOpen) ||
              (!booksOpen && !showSearch && searchOpen)
                ? "active"
                : undefined
            }
            onClick={() => setOpen(!open)}
            onKeyDown={(e) => {
              if (!isImeEvent(e) && ["ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                setOpen(true);
              }
            }}
          >
            <MoreHorizontal size={18} />
            <span className="rail-caption">{t("更多", "More")}</span>
          </button>
          {open &&
            createPortal(
              <div
                ref={menu}
                className="space-nav-menu"
                id={menuId}
                role="menu"
                aria-label={t("更多功能", "More tools")}
                onKeyDown={(e) => {
                  if (isImeEvent(e)) return;
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    close();
                  } else if (
                    ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
                  ) {
                    e.preventDefault();
                    focusMenuButton(e.currentTarget, e.key);
                  } else if (e.key === "Tab") {
                    close();
                  }
                }}
              >
                {onCompanion && (!pinned || onBooks) && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={disabled}
                    onClick={() => {
                      close();
                      onCompanion();
                    }}
                  >
                    <PawPrint size={16} />
                    {onBooks
                      ? t("迷你助手与同伴", "Mini assistant & companion")
                      : msg("书房同伴")}
                  </button>
                )}
                {available && (
                  <button type="button" role="menuitem" onClick={pin}>
                    {pinned ? <PinOff size={15} /> : <Pin size={15} />}
                    {pinned
                      ? t("取消固定书房同伴", "Unpin study companion")
                      : t(
                          "固定书房同伴到侧栏",
                          "Pin study companion to sidebar",
                        )}
                  </button>
                )}
                <div
                  role="group"
                  aria-label={t("固定与排序", "Pins and order")}
                >
                  <span className="space-start-label">
                    {t("固定与排序", "Pins and order")}
                  </span>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={calendar}
                    onClick={() => {
                      rememberCalendar(!calendar);
                      pinCalendar(!calendar);
                      close();
                    }}
                  >
                    <CalendarDays size={15} />
                    {t("单独显示任务和日历", "Separate Tasks and Calendar")}
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showSearch}
                    onClick={() => {
                      setShowSearch(!showSearch);
                      rememberSearchPin(!showSearch);
                      close();
                    }}
                  >
                    <Search size={15} />
                    {t("固定搜索到侧栏", "Pin search to sidebar")}
                  </button>
                  {onGeneralAsk && (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={aiFirst}
                      onClick={() => {
                        setAiFirst(!aiFirst);
                        rememberAiFirst(!aiFirst);
                        close();
                      }}
                    >
                      <Sparkles size={15} />
                      {t("AI 助手排在首位", "Put AI assistant first")}
                    </button>
                  )}
                </div>
                <div
                  role="group"
                  aria-label={t("启动时打开", "Open at startup")}
                >
                  <span className="space-start-label">
                    {t("启动时打开", "Open at startup")}
                  </span>
                  <small className="space-start-hint">
                    {t(
                      "上次位置可恢复文档、书架、问答、任务或日历。其他页面返回文档。",
                      "Resume documents, bookshelf, chats, tasks or calendar. Other views open Documents.",
                    )}
                  </small>
                  {(
                    [
                      "resume",
                      "desk",
                      "chat",
                      "documents",
                      "books",
                      "tasks",
                      "calendar",
                    ] as const
                  )
                    .filter((d) => d !== "books" || !!onBooks)
                    .map((d: StartDestination) => (
                      <button
                        type="button"
                        key={d}
                        role="menuitemradio"
                        aria-checked={startup === d}
                        onClick={() => {
                          setStartup(d);
                          rememberStartup(d);
                          close();
                        }}
                      >
                        <span aria-hidden="true">
                          {startup === d ? "✓" : "　"}
                        </span>
                        {d === "desk"
                          ? t("书桌", "Desk")
                          : d === "resume"
                            ? t("上次工作的位置", "Last workspace view")
                            : d === "chat"
                              ? t("AI 助手", "AI assistant")
                              : d === "books"
                                ? t("书架", "Bookshelf")
                                : d === "tasks"
                                  ? t("任务", "Tasks")
                                  : d === "calendar"
                                    ? t("日历", "Calendar")
                                    : t("文档", "Documents")}
                      </button>
                    ))}
                </div>
              </div>,
              document.body,
            )}
        </>
      }
    </nav>
  );
}
