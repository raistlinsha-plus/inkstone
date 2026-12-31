import { listen } from "@tauri-apps/api/event";
import { Monitor, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { translate as t } from "../../i18n";
import CopyTextButton from "../../CopyTextButton";
import {
  workApi,
  type DesktopStatus,
  type Run,
  type WindowTarget,
} from "./api";
import { errorMessage } from "./useWork";
import WorkDialog from "./WorkDialog";

const expired = () =>
  t(
    "窗口选择已失效，请重新查找。",
    "The window selection expired. Search again.",
  );
export default function DesktopTarget({
  run,
  text,
  close,
  update,
  refresh,
}: {
  run: Run;
  text: string;
  close: () => void;
  update: (run: Run) => void;
  refresh: () => Promise<void>;
}) {
  const [status, setStatus] = useState<DesktopStatus>();
  const [targets, setTargets] = useState<WindowTarget[]>();
  const [selected, setSelected] = useState<WindowTarget>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const auto = run.full && !!run.auto?.includes("desktop");
  useEffect(() => {
    const token = ++generation.current;
    void workApi
      .status()
      .then((value) => {
        if (generation.current === token) setStatus(value);
      })
      .catch((e) => {
        if (generation.current === token) setError(errorMessage(e));
      });
    const stop = listen<string>("inkstone-desktop-stop", (event) => {
      if (event.payload === run.id) invalidate();
    }).catch(() => undefined);
    return () => {
      ++generation.current;
      void stop.then((unlisten) => unlisten?.());
      void workApi.stop().catch(() => {});
    };
  }, [run.id, text]);
  useEffect(() => {
    if (!targets?.length) return;
    const timer = window.setTimeout(invalidate, 60000);
    return () => window.clearTimeout(timer);
  }, [targets]);
  function invalidate() {
    ++generation.current;
    setTargets(undefined);
    setSelected(undefined);
    setError(expired());
    setBusy(false);
    void workApi.stop().catch(() => {});
  }
  async function search(request = false) {
    if (busy) return;
    const token = ++generation.current;
    setBusy(true);
    setError("");
    setTargets(undefined);
    setSelected(undefined);
    try {
      await workApi.stop();
      if (token !== generation.current) return;
      const value = await (request ? workApi.request() : workApi.status());
      if (token !== generation.current) return;
      setStatus(value);
      if (!request && value.trusted && value.supported) {
        const windows = await workApi.windows(run.id, text);
        if (token === generation.current) setTargets(windows);
        else await workApi.stop();
      }
    } catch (e) {
      if (token === generation.current) setError(errorMessage(e));
    } finally {
      if (token === generation.current) setBusy(false);
    }
  }
  async function fill(target: WindowTarget) {
    if (busy || !targets?.some((t) => t.id === target.id)) return;
    const token = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const updated = await workApi.fill(run.id, target.id, text);
      update(updated);
      if (generation.current === token) close();
    } catch (e) {
      if (generation.current === token) {
        setError(errorMessage(e));
        setTargets(undefined);
        setSelected(undefined);
        void refresh();
      }
    } finally {
      if (generation.current === token) setBusy(false);
    }
  }
  return (
    <WorkDialog
      title={t("填入指定窗口", "Fill a selected window")}
      busy={busy}
      close={close}
    >
      <p>
        {t(
          "只填入下方文字，不会发送。「文本编辑」可能自动保存文稿。",
          "Only the text below will be entered. Nothing will be sent. TextEdit may autosave the document.",
        )}
      </p>
      <pre className="work-preview" tabIndex={0}>
        {text}
      </pre>
      <div className="work-buttons">
        <CopyTextButton text={text} label={t("复制草稿", "Copy draft")} />
        <small>
          {t(
            "也可以复制草稿自行粘贴",
            "Or copy this draft to paste it yourself",
          )}
        </small>
      </div>
      {status?.supported === false ? (
        <p>
          {t(
            "仅 macOS 支持填入「文本编辑」。",
            "TextEdit control requires macOS.",
          )}
        </p>
      ) : (
        <>
          <p>
            {t(
              "请先打开「文本编辑」，新建空白文稿，再回到 Inkstone 查找窗口。",
              "Open TextEdit and create a blank document. Return here to find its window.",
            )}
          </p>
          {status && !status.trusted && (
            <>
              <p>
                {t(
                  "需要在系统设置中允许 Inkstone 使用辅助功能。系统授权独立于本次工作，可在系统设置中撤销。",
                  "Allow Inkstone in System Settings → Accessibility. This separate permission can be revoked there.",
                )}
              </p>
              <button
                className="work-secondary"
                disabled={busy}
                onClick={() => void search(true)}
              >
                <ShieldCheck size={15} />
                {t("请求系统授权", "Request system permission")}
              </button>
            </>
          )}
          <div className="work-buttons">
            <button
              className="work-secondary"
              disabled={busy}
              onClick={() => void search()}
            >
              <RefreshCw size={14} />
              {status?.trusted && !targets
                ? t("查找空白窗口", "Find blank windows")
                : t("刷新", "Refresh")}
            </button>
            {status?.shortcut && (
              <small>
                {t("紧急停止", "Emergency stop")} <kbd>{status.shortcut}</kbd>
              </small>
            )}
          </div>
          {targets &&
            (targets.length > 0 ? (
              <>
                <p>
                  {t(
                    "窗口选择在 60 秒后或切换应用时失效。",
                    "Window selection expires after 60 seconds or when you switch apps.",
                  )}
                </p>
                {auto && (
                  <p>
                    <strong>
                      {t(
                        "已授权。点击目标窗口后立即填入。",
                        "Authorized. Clicking a window fills it immediately.",
                      )}
                    </strong>
                  </p>
                )}
                <div className="work-options">
                  {targets.map((target) => (
                    <button
                      key={target.id}
                      disabled={busy}
                      aria-pressed={target.id === selected?.id}
                      onClick={() =>
                        auto ? void fill(target) : setSelected(target)
                      }
                    >
                      <Monitor size={16} />
                      <span>{target.title}</span>
                      {auto && <b>{t("填入", "Fill")}</b>}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p>
                {t(
                  "没有找到空白文稿。请新建后刷新。",
                  "No blank document found. Create one and refresh.",
                )}
              </p>
            ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="work-buttons work-end">
        <button onClick={close} disabled={busy}>
          {t("取消", "Cancel")}
        </button>
        {!auto && selected && (
          <button
            className="work-primary"
            disabled={busy}
            onClick={() => void fill(selected)}
          >
            {t("确认填入", "Confirm fill")} · {selected.title}
          </button>
        )}
      </div>
    </WorkDialog>
  );
}
