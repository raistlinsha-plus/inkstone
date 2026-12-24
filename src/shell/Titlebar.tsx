import { msg, useLocale } from "../i18n";
import { PanelRightClose, PanelRightOpen, SquarePen, Search } from "lucide-react";
import { version } from "../../package.json";
export default function Titlebar({
  sidebarToggle,
  workspaceName,
  panelOpen,
  onToggle,
  onSearch,
  onQuickNote,
}: {
  sidebarToggle?: React.ReactNode;
  workspaceName?: string;
  panelOpen: boolean;
  onToggle: () => void;
  onQuickNote?: () => void;
  onSearch?: () => void;
}) {
  const { language, t } = useLocale();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="traffic-space" data-tauri-drag-region />
      <div className="titlebar-sidebar-control">{sidebarToggle}</div>
      <span className="titlebar-name" data-tauri-drag-region>
        {(language === "zh-CN" || language === "zh-TW") && (
          <>
            {language === "zh-TW" ? "硯臺" : "砚台"} <span>/</span>{" "}
          </>
        )}
        Inkstone
      </span>
      <span
        className="app-version"
        title={msg("当前运行的应用版本")}
        data-tauri-drag-region
      >
        v{version}
      </span>
      <span className="titlebar-center" data-tauri-drag-region>
        {workspaceName ?? msg("本地写作与知识空间")}
      </span>
      {onQuickNote && <button type="button" className="quick-search-trigger" aria-haspopup="dialog"
        aria-label={t("快记", "Quick note")} title={t("快记", "Quick note")}
        onClick={onQuickNote}>
        <SquarePen size={15}/><span>{t("快记", "Quick note")}</span>
      </button>}
      {onSearch && (
        <button
          type="button"
          className="quick-search-trigger"
          aria-haspopup="dialog"
          aria-label={t("搜索与继续", "Search & resume")}
          aria-keyshortcuts={/Mac/i.test(navigator.platform) ? "Meta+Shift+F" : "Control+Shift+F"}
          title={
            t("搜索与继续", "Search & resume") +
            " · " +
            (/Mac/i.test(navigator.platform) ? "⌘⇧F" : "Ctrl+Shift+F")
          }
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSearch}
        >
          <Search size={15} />
          <span>{t("搜索与继续", "Search & resume")}</span>
        </button>
      )}
      <button
        className="icon-button"
        title={panelOpen ? msg("收起侧栏") : msg("打开侧栏")}
        aria-label={msg("切换知识侧栏")}
        onClick={onToggle}
      >
        {panelOpen ? (
          <PanelRightClose size={17} />
        ) : (
          <PanelRightOpen size={17} />
        )}
      </button>
    </header>
  );
}
