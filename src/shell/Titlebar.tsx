import { useState } from "react";
import { createPortal } from "react-dom";
import ModalDialog from "../ModalDialog";
import { msg, useLocale } from "../i18n";
import {
  PanelRightClose,
  PanelRightOpen,
  SquarePen,
  Search,
} from "lucide-react";
import { version } from "../../package.json";
export default function Titlebar({
  sidebarToggle,
  singleFile,
  hidePanel,
  workspaceName,
  panelOpen,
  onToggle,
  onSearch,
  onQuickNote,
  onBackup,
  onDesk,
  atDesk,
}: {
  hidePanel?: boolean;
  sidebarToggle?: React.ReactNode;
  singleFile?: React.ReactNode;
  workspaceName?: string;
  panelOpen: boolean;
  onToggle: () => void;
  onDesk?: () => void;
  atDesk?: boolean;
  onBackup?: () => void;
  onQuickNote?: () => void;
  onSearch?: () => void;
}) {
  const [about, show] = useState(false);
  const { t } = useLocale();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="traffic-space" data-tauri-drag-region />
      <div className="titlebar-sidebar-control">{sidebarToggle}</div>
      <button
        type="button"
        className="titlebar-name desk-link"
        disabled={!onDesk}
        aria-label={
          atDesk
            ? t("返回工作区", "Back to workspace")
            : t("回到书桌", "Go to desk")
        }
        title={
          atDesk
            ? t("返回工作区", "Back to workspace")
            : t("回到书桌", "Go to desk")
        }
        onMouseDown={(e) => e.preventDefault()}
        onClick={onDesk}
      >
        Inkstone
        {onDesk && (
          <span className="desk-caption">
            {atDesk ? t("返回", "Back") : t("书桌", "Desk")}
          </span>
        )}
      </button>
      <button
        type="button"
        className="app-version"
        aria-haspopup="dialog"
        title={t("版本与更新说明", "Version and release notes")}
        onClick={() => show(true)}
      >
        v{version}
      </button>
      {about &&
        createPortal(
          <ModalDialog
            label={t("版本与更新说明", "Version and release notes")}
            className="release-guide"
            onClose={() => show(false)}
          >
            <h2>Inkstone　v{version}</h2>
            <h3>{t("此版本的变化", "In this version")}</h3>
            <p>
              {t(
                "在工作对话里连续追问，查看每一步的依据。输入「本机的磁盘容量情况」即可离线查看容量。查资料时可沿原文线索继续检索，操作 Mac 时可逐步确认或为当前对话开启完全授权。",
                "Follow up in Work, inspect sources and try “Free disk space?” offline. Trace connections across notes. Approve Mac actions individually or grant full access to a trusted thread.",
              )}
            </p>
            {/Mac/i.test(navigator.platform) && (
              <p>
                {t(
                  "点击红色关闭按钮会最小化窗口。按 ⌘Q 退出应用，可在退出前处理未保存的编辑。",
                  "The red close button minimizes the window. Use ⌘Q to quit and review unsaved changes.",
                )}
              </p>
            )}
            <h3>{t("手动更新与回退", "Manual updates and rollback")}</h3>
            <p>
              {t(
                "更新前从整库备份导出并校验，另存原件目录。退出后替换应用，保留上一版安装包。源码维护请使用匹配版本的构建环境。",
                "Export and verify a library backup and copy original folders separately. Quit, replace the app and keep the previous build. Source builds require the matching toolchain.",
              )}
            </p>
            <p>
              {t(
                "升级后核对文档、附件和模型设置。回退前另存新增内容，使用旧版应用和匹配的备份先在独立空间验证。",
                "Check notes, attachments and model settings. Before rolling back, save new changes and verify the previous build with its matching backup separately.",
              )}
            </p>
            <div className="modal-actions">
              {onBackup && (
                <button
                  className="button"
                  onClick={() => {
                    show(false);
                    onBackup();
                  }}
                >
                  {t("整库备份与校验", "Backup and verification")}
                </button>
              )}
              <button className="button primary" onClick={() => show(false)}>
                {msg("关闭")}
              </button>
            </div>
          </ModalDialog>,
          document.body,
        )}
      <span className="titlebar-center" data-tauri-drag-region>
        {workspaceName ?? msg("本地写作与知识空间")}
      </span>
      {singleFile}
      {onQuickNote && (
        <button
          type="button"
          className="quick-search-trigger"
          aria-haspopup="dialog"
          aria-label={t("快记", "Quick note")}
          title={t("快记", "Quick note")}
          onClick={onQuickNote}
        >
          <SquarePen size={15} />
          <span>{t("快记", "Quick note")}</span>
        </button>
      )}
      {onSearch && (
        <button
          type="button"
          className="quick-search-trigger"
          aria-haspopup="dialog"
          aria-label={t("搜索与继续", "Search & resume")}
          aria-keyshortcuts={
            /Mac/i.test(navigator.platform) ? "Meta+Shift+F" : "Control+Shift+F"
          }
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
        aria-expanded={panelOpen}
        hidden={atDesk || hidePanel}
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
