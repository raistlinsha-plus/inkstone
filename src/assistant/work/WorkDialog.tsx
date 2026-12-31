import { type ReactNode } from "react";
import { X } from "lucide-react";
import ModalDialog from "../../ModalDialog";
import { translate as t } from "../../i18n";

export default function WorkDialog({
  title,
  close,
  busy,
  children,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <ModalDialog
      className="work-dialog"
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
}
