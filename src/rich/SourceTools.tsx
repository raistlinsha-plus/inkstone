import {
  Bold,
  Italic,
  Strikethrough,
  Code,
  List,
  ListOrdered,
  ListTodo,
  Link,
  Quote,
  Image,
  Table,
  SquareCode,
  Minus,
  ChevronDown,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { msg, translate as t } from "../i18n";
import { enhanceFormattingToolbar } from "./toolbar";
import { dismissDetailsOnOutside } from "../platform/menu";
const actions = [
  ["bold", Bold],
  ["italic", Italic],
  ["strike", Strikethrough],
  ["inline", Code],
  ["bullet", List],
  ["ordered", ListOrdered],
  ["task", ListTodo],
  ["link", Link],
  ["image", Image],
  ["table", Table],
  ["code", SquareCode],
  ["quote", Quote],
  ["divider", Minus],
] as const;
export function SourceTools({ run }: { run: (id: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current!;
    const menu = enhanceFormattingToolbar(el, (button) => button.click());
    return menu.destroy;
  }, []);
  return (
    <div
      className="formatting-host milkdown"
      role="toolbar"
      aria-label={msg("文字格式")}
    >
      <div className="milkdown-top-bar" ref={root}>
        <div className="top-bar-inner">
          <details
            className="top-bar-heading-selector"
            ref={dismissDetailsOnOutside}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.open = false;
                e.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary
              className="top-bar-heading-button"
              aria-label={msg("标题样式")}
            >
              <span className="top-bar-heading-label">
                {t("标题", "Heading")}
              </span>
              <ChevronDown size={14} />
            </summary>
            <div className="top-bar-heading-dropdown">
              {[0, 1, 2, 3, 4, 5, 6].map((level) => (
                <button
                  type="button"
                  key={level}
                  className="top-bar-heading-option"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.currentTarget.closest("details")!.open = false;
                    run(level ? "h" + level : "text");
                  }}
                >
                  {level ? t("标题 " + level, "Heading " + level) : msg("正文")}
                </button>
              ))}
            </div>
          </details>
          {actions.map(([id, Icon]) => (
            <button
              type="button"
              className="top-bar-item"
              key={id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(id)}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
