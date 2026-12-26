import {
  choices,
  configure,
  finish,
  loadPreference,
  onCapture,
  savePreference,
  supported,
} from "../platform/quickCapture";
import { useEffect, useRef, useState } from "react";
import { translate as t } from "../i18n";

const conflict = () =>
  t(
    "快捷键不可用。请换一组，仍可使用应用内快记。",
    "Shortcut unavailable. Choose another or use Quick note in the app.",
  );
/** No second webview or draft owner. This hook never reads the clipboard. */
export function useGlobalQuickNote(
  open: boolean,
  launch: () => boolean,
  warn: (s: string) => void,
) {
  const session = useRef(false);
  const latest = useRef({ launch, warn, open });
  latest.current = { launch, warn, open };
  useEffect(() => {
    if (!supported()) return;
    let disposed = false;
    const stay = () => {
      if (!session.current) return;
      session.current = false;
      void finish(true).catch(() => {});
    };
    window.addEventListener("inkstone:stay-after-capture", stay);
    const registration = onCapture(() => {
      if (disposed) return;
      const existing = document.querySelector<HTMLTextAreaElement>(
        ".quick-note textarea",
      );
      if (existing || latest.current.open) {
        session.current = true;
        if (existing && !existing.closest("[inert]") && !existing.disabled)
          existing.focus({ preventScroll: true });
        return;
      }
      if (
        document.querySelector('[aria-modal="true"],.modal-backdrop') ||
        !latest.current.launch()
      ) {
        void finish(false).catch(() => {});
        return;
      }
      session.current = true;
    });
    void registration
      .then(async () => {
        const saved = loadPreference();
        if (disposed || !saved) return;
        await configure(saved);
      })
      .catch(() => {
        if (!disposed) latest.current.warn(conflict());
      });
    return () => {
      disposed = true;
      window.removeEventListener("inkstone:stay-after-capture", stay);
      void registration.then((remove) => remove()).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (open || !session.current) return;
    session.current = false;
    void finish(false)
      .catch(() => false)
      .then((ok) => {
        if (!ok)
          latest.current.warn(
            t(
              "快记已收起，无法自动返回原应用。",
              "Quick note closed. Switch back to the previous app manually.",
            ),
          );
      });
  }, [open]);
}

export function GlobalQuickNoteSetting() {
  const [key, set] = useState(loadPreference);
  const [pending, wait] = useState(false);
  const [message, say] = useState("");
  if (!supported()) return null;
  async function change(value: string) {
    if (pending) return;
    wait(true);
    try {
      await configure(value);
      set(value);
      try {
        savePreference(value);
        say(
          value
            ? t(
                "已登记，再次按下将回到同一份草稿。",
                "Registered. Press again to return to the same draft.",
              )
            : t("已关闭全局快捷键。", "Global shortcut disabled."),
        );
      } catch {
        say(
          t(
            "本机未保存设置，仅本次运行有效。",
            "Preference not saved. Applies only to this session.",
          ),
        );
      }
    } catch {
      say(conflict());
    } finally {
      wait(false);
    }
  }
  return (
    <details className="quick-search-privacy">
      <summary>
        {t("全局快记（macOS 试用）", "Global Quick note (macOS preview)")}
      </summary>
      <p>
        {t(
          "仅在砚台运行时生效。显示主窗口中的同一份草稿，不读取剪贴板。保存后尝试返回原应用。",
          "While Inkstone is running, show the same draft in its main window. No clipboard access. Saving tries to return to the previous app.",
        )}
      </p>
      <label>
        {t("全局快捷键", "Global shortcut")}
        <select
          value={key}
          disabled={pending}
          onChange={(e) => void change(e.target.value)}
        >
          <option value="">{t("关闭", "Off")}</option>
          {choices.map((value) => (
            <option value={value} key={value}>
              ⌥ ⌘ {value}
            </option>
          ))}
        </select>
      </label>
      {message && <p role="status">{message}</p>}
    </details>
  );
}
