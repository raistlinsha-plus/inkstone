import { translate as t } from "../i18n";
import { Temporal } from "temporal-polyfill";
import { BookmarkPlus } from "lucide-react";

export type DeskPage = { left: string; display: boolean };
export type Pages = { aji?: DeskPage; motuan?: DeskPage };
function age(today: string, stamp?: string) {
  if (!stamp) return -1;
  try {
    return Math.max(0, Temporal.PlainDate.from(stamp).until(today).days);
  } catch {
    return -1;
  }
}
function Scene({ dragon, step }: { dragon: boolean; step: number }) {
  return (
    <svg
      width="66"
      height="48"
      aria-hidden="true"
      viewBox="0 0 44 32"
      shapeRendering="crispEdges"
    >
      <path fill="#976e4e" d="M1 25h42v4H1z" />
      <path fill="#e3b775" d="M1 24h42v2H1z" />
      <path fill="#ae7249" d="M8 10h9v14H8z" />
      <path fill="#fff5d1" d="M9 11h7v11H9z" />
      {step > 0 && (
        <path
          fill={dragon ? "#318b81" : "#617960"}
          d="M10 16h2v-2h3v4h-3v2h-2z"
        />
      )}
      {step >= 1 && <path fill="#396556" d="M19 19h18v2H19zM20 22h15v2H20z" />}
      {step >= 2 && (
        <path
          fill={dragon ? "#318b81" : "#ae7249"}
          d={
            dragon
              ? "M21 12h3v2h7v-2h4v4h-3v2h-8v-2h-3zM28 5h2v3h-2z"
              : "M26 7h6v3h2v4H23v-4h3zM28 14h2v4h-2zM25 18h8v1h-8z"
          }
        />
      )}
      {step >= 2 && (
        <path
          fill="#f9ce76"
          d="M16 5h2V3h1v2h2v1h-2v2h-1V6h-2zM36 5h1v2h2v1h-2v2h-1V8h-2V7h2z"
        />
      )}
    </svg>
  );
}
export function DeskStories({
  pages = {},
  dragon,
  today,
  save,
}: {
  pages?: Pages;
  dragon: boolean;
  today: string;
  save: (pages: Pages) => void;
}) {
  const role = dragon ? "aji" : "motuan";
  const page = pages[role],
    step = age(today, page?.left);
  const lines = dragon
    ? [
        t(
          "写完一页，给阿霁留一张纸签。只记录日期。",
          "After writing, leave Aji a bookmark. Only the date is kept.",
        ),
        t(
          "阿霁把雨滴藏在纸签里。明天再看。",
          "Aji tucks a raindrop into the paper. Come back tomorrow.",
        ),
        t(
          "一夜小雨，纸上多了一座青山。阿霁在找盛水的碗。",
          "Rain paints a mountain on the page. Aji looks for a bowl.",
        ),
        t(
          "阿霁捧来一碗晴空。低头看，青山也倒映在里面。",
          "Aji brings a bowl of blue sky. The mountain is reflected inside.",
        ),
      ]
    : [
        t(
          "写完一页，给墨团留一张纸签。只记录日期。",
          "After writing, leave Motuan a bookmark. Only the date is kept.",
        ),
        t(
          "墨团把纸签压在爪子底下，留了一个角给月光。",
          "Motuan covers the paper with a paw, leaving one corner for the moon.",
        ),
        t(
          "纸签上长出一片叶子。墨团翻开旧书，找到了同样的叶脉。",
          "A leaf appears. Motuan finds its twin pressed in a book.",
        ),
        t(
          "叶脉透出一盏小灯的光。墨团把它推到你常坐的位置。",
          "A tiny light shines through the leaf. Motuan slides it to your chair.",
        ),
      ];
  return (
    <section className="desk-stories">
      {step < 0 || page?.display ? <Scene dragon={dragon} step={step} /> : null}
      <div>
        <strong>
          {dragon
            ? t("阿霁 · 雨过青山", "Aji · After rain")
            : t("墨团 · 叶脉灯", "Motuan · Leaf light")}
        </strong>
        <small>{t("纸签章节","Bookmark chapter")} · {Math.min(3,step+1)}/3</small>
        <p>{lines[Math.min(3, step + 1)]}</p>
        {step > 0 && (
          <details>
            <summary>{t("翻看纸签", "Read from the start")}</summary>
            {lines.slice(1, Math.min(3, step + 1)).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </details>
        )}
      </div>
      <button
        type="button"
        className="button small"
        onClick={() =>
          save({
            ...pages,
            [role]:
              step < 0
                ? { left: today, display: true }
                : { ...page!, display: !page?.display },
          })
        }
      >
        {step < 0 ? (
          <>
            <BookmarkPlus size={14} />
            {t("留张纸签", "Leave a bookmark")}
          </>
        ) : page?.display ? (
          t("收进抽屉", "Store away")
        ) : (
          t("摆回桌上", "Display")
        )}
      </button>
    </section>
  );
}
