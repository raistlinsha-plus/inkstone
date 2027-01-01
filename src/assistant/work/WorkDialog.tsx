import { type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import ModalDialog from "../../ModalDialog";
import { translate as t } from "../../i18n";

export default function WorkDialog({
  title,
  drawer,
  close,
  busy,
  children,
}: {
  title: string;
  drawer?: boolean;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const dialog = (
    <ModalDialog
      className={drawer ? "work-dialog work-history-drawer" : "work-dialog"}
      label={title}
      busy={busy}
      onClose={close}
    >
      <div className="work-dialog-head">
        <h2>{title}</h2>
        <button disabled={busy} aria-label={t("关闭", "Close")} onClick={close}>
          <X size={17} />
        </button>
      </div>
      {children}
    </ModalDialog>
  );
  // Size containers can clip a fixed overlay. Keep the modal on the shell
  // so it covers both the timeline and the dock, including on small screens.
  const shell = document.querySelector(".workspace-shell");
  return shell ? createPortal(dialog, shell) : dialog;
}
