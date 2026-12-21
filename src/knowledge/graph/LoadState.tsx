import { CircleAlert, LoaderCircle, RefreshCw } from "lucide-react";
import { translate as t } from "../../i18n";
import "./load-state.css";

// A failed read must not look like a new, editable sheet.
export function LoadState({
  loading,
  error,
  retry,
}: {
  loading: string;
  error: string;
  retry: () => void;
}) {
  return (
    <div className="sheet-load-state">
      {error ? (
        <>
          <CircleAlert aria-hidden="true" />
          <div role="alert">
            <strong>{t("未能加载", "Unable to load")}</strong>
            <p>{error}</p>
          </div>
          <button type="button" onClick={retry}>
            <RefreshCw />
            {t("重新加载", "Retry")}
          </button>
        </>
      ) : (
        <>
          <LoaderCircle aria-hidden="true" />
          <div role="status">{loading}</div>
        </>
      )}
    </div>
  );
}
