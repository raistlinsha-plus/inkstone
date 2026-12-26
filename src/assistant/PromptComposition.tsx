import { useState } from "react";
import { translate as t } from "../i18n";

// Keep the actual request editable. Providers support different pixel sizes,
// so these are plain composition instructions, never implicit API fields.
export default function PromptComposition({
  space,
  prompt,
  setPrompt,
  busy,
}: {
  space: string;
  prompt: string;
  setPrompt: (value: string) => void;
  busy: boolean;
}) {
  const key = "inkstone.lastComposition." + space;
  const [recent] = useState(() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });
  const styles = [
    { id: "cover", title: t("横版封面", "Cover"), ratio: "16:9" },
    { id: "post", title: t("竖版海报", "Poster"), ratio: "3:4" },
    { id: "square", title: t("方形头像", "Avatar"), ratio: "1:1" },
    { id: "phone", title: t("手机壁纸", "Wallpaper"), ratio: "9:16" },
  ].map((item) => ({
    ...item,
    hint: t("构图建议 · ", "Composition · ") + item.title + " " + item.ratio,
  }));
  const active = styles.find(
    (item) => prompt === item.hint || prompt.endsWith("\n" + item.hint),
  );
  const body = active
    ? prompt.slice(0, -active.hint.length).replace(/\n$/, "")
    : prompt;
  return (
    <div
      className="studio-composition"
      role="group"
      aria-label={t("补充构图描述", "Add composition instructions")}
    >
      <small>{t("构图建议，实际尺寸可能不同", "Prompt suggestion. Actual size may vary.")}</small>
      {styles.map((item) => {
        const next =
          active === item ? body : body + (body ? "\n" : "") + item.hint;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active === item}
            disabled={busy || next.length > 12000}
            onClick={() => {
              setPrompt(next);
              try {
                if (active === item) localStorage.removeItem(key);
                else localStorage.setItem(key, item.id);
              } catch {
                // An unavailable preference store never blocks editing.
              }
            }}
          >
            {item.title} {item.ratio}
            {recent === item.id && !active && <span>{t("上次", "Last")}</span>}
          </button>
        );
      })}
    </div>
  );
}
