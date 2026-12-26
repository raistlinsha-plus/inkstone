import { played, type Pond } from "./pond";
import { PondJourney, RainDrops } from "./PondView";
import { characterProfiles, type CharacterId } from "./types";
import AjiSprite from "./AjiSprite";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Monitor, MonitorOff, Sun, Moon } from "lucide-react";
import { isChinese, useLocale } from "../i18n";
import { StudyGifts, clearGifts, stopDelivery } from "./StudyGifts";
import MotuanSprite from "./MotuanSprite";
import "./motuan-study.css";

const key = "inkstone:companion:study-v1";
type Item = "paper" | "fish" | "lamp" | "leaf";
type Study = { item: Item; sill: boolean; dusk: boolean };
const fresh: Study = { item: "paper", sill: true, dusk: false };
function read(): Study {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (value && ["paper", "fish", "lamp", "leaf"].includes(value.item))
      return {
        item: value.item,
        sill: value.sill === true,
        dusk: value.dusk === true,
      };
  } catch {
    /* Storage is optional for play. */
  }
  return fresh;
}
const canFloat = () => /Mac/i.test(navigator.platform);
function panel(
  action: "show" | "hide" | "refresh" | "visible",
  { item, sill }: Study,
  english: boolean,
  dragon = false,
) {
  return invoke<boolean>("motuan_desktop", {
    action,
    item,
    sill,
    english,
    ...(dragon ? { dragon: true } : {}),
  });
}
export const desktopAvailable=canFloat;
export async function desktopState(action:"visible"|"hide"|"show"="visible",dragon=false,english=false) {
  if(!canFloat())return false;
  const value=await panel(action,read(),english,dragon);
  if(typeof value!=="boolean")throw Error("Desktop companion unavailable");
  return value;
}
export function closeStudy(reset = false) {
  const saved = reset || stopDelivery();
  if (reset) {
    try {
      localStorage.removeItem(key);
      clearGifts();
    } catch {
      /* read-only profile */
    }
  }
  if (canFloat()) void panel("hide", fresh, false).catch(() => {});
  return saved;
}

function Trinket({ item }: { item: Item }) {
  return (
    <svg viewBox="0 0 32 26" aria-hidden="true" shapeRendering="crispEdges">
      {item === "fish" ? (
        <>
          <path
            fill="#a64f3a"
            d="M2 5h2v2h3v2h3V7h3V5h8v2h4v2h3v3h2v4h-3v2h-3v2h-4v2h-7v-2h-3v-2H7v2H4v2H2z"
          />
          <path fill="#ec9565" d="M4 9l6 4-6 5zM10 13l5-6h5l8 6-8 7h-5z" />
          <path fill="#ffd29a" d="M10 13h12l-7 7zM16 7h4l2 5z" />
          <path fill="#583b31" d="M22 11h2v2h-2z" />
        </>
      ) : item === "lamp" ? (
        <>
          <path fill="#775141" d="M10 3h12l5 12H17v6h5v2H10v-2h5v-6H5z" />
          <path fill="#edaf45" d="M11 5h10l4 8H7z" />
          <path fill="#ffedac" d="M13 5h5l2 8h-9z" />
        </>
      ) : item === "leaf" ? (
        <>
          <path
            fill="#4c6a46"
            d="M4 22h2v-2h2v-9h4V8h5V5h10v11h-3v3h-5v2H9v2H4z"
          />
          <path
            fill="#93b36e"
            d="M10 18v-6h4V9h5V7h6l-5 5h-4zM14 19l10-7v3h-3v2h-4v2z"
          />
        </>
      ) : (
        <>
          <path
            stroke="#8a7961"
            strokeWidth="1.4"
            fill="#fff7de"
            d="M6 9l4-5 11-1 6 8-2 8-8 4-9-3z"
          />
          <path
            fill="#dfd4b8"
            d="M7 9l6 1-2 3 6 4 9-6-2 7-8 4-7-3zM12 4l4 5 6-1-4 5z"
          />
        </>
      )}
    </svg>
  );
}

function WindowScene() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 640 216"
      className="study-landscape"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="640" height="216" fill="var(--room-wall)" />
      <rect x="100" y="15" width="338" height="117" fill="var(--room-sky)" />
      <circle cx="178" cy="55" r="19" fill="var(--room-sun)" />
      <path
        fill="var(--room-far)"
        d="M100 99l58-31 38 24 63-42 66 38 59-33 54 26v51H100z"
      />
      <path
        fill="var(--room-near)"
        d="M100 81l103 40 69-34 42 16 97-36 27 14v51H100z"
      />
      <path
        fill="#f7edcb"
        opacity=".6"
        d="M212 42h20v-5h33v5h14v3h-67zM330 64h17v-5h26v5h13v3h-56z"
      />
      <path
        fill="none"
        stroke="var(--room-wood)"
        strokeWidth="6"
        d="M100 132V15h338v117M212 16v116M326 16v116M100 46h338"
      />
      <path fill="var(--room-wood)" d="M86 130h366v7H86zM0 156h640v60H0z" />
      <path
        fill="#ffefc9"
        opacity=".4"
        d="M0 158h640v4H0zM87 163h201l-65 53H22z"
      />
      <g fill="#413621" opacity=".15">
        <path d="M0 199h640v2H0zM0 180h640v1H0zM97 138h345v4H97z" />
      </g>
      <g transform="translate(467 88)">
        <path fill="#546657" d="M-3 52h98v16H-3z" />
        <path fill="#e5d7b7" d="M1 55h89v9H1z" />
        <path fill="#9c674b" d="M7 38h89v14H7z" />
        <path fill="#eeddbb" d="M10 41h81v8H10z" />
        <path
          fill="#5b7653"
          d="M53 16h-8V2H29v-17h19V0h6v-27h7v20h5v-9h16V0H65v8h-5v12H54z"
        />
        <path fill="#ba8155" d="M37 12h39v6h-4v20H41V18h-4z" />
        <path fill="#fed5a1" d="M42 19h6v17h-6z" />
      </g>
    </svg>
  );
}

export default function MotuanStudy({
  animate,
  role="motuan",
  pond,
  onCloud,
  onChoose,
}: {
  animate: boolean;
  role?: CharacterId;
  pond?: Pond;
  onCloud?: () => void;
  onChoose?: () => void;
}) {
  const dragon = role === "aji";
  const [drops, setDrops] = useState(0);
  function collect(n: number) {
    if (n >= 3 && !pond?.cloud) onCloud?.();
    setDrops(Math.min(3, n));
    played();
  }
  const Sprite = dragon ? AjiSprite : MotuanSprite;
  const { t, language } = useLocale();
  const [room, setRoom] = useState(read);
  const [ready, setReady] = useState(false);
  const [reaction, setReaction] = useState<"pet" | "gift" | "touch" | null>(
    null,
  );
  const [temporary, setTemporary] = useState(false);
  const [desktopError, setDesktopError] = useState(false);
  const items = {
    fish: t("纸鱼", "Paper fish"),
    lamp: t("灯盏", "Lamp"),
    leaf: t("叶片", "Leaf"),
  };
  const { item, sill, dusk } = room;
  const found = item !== "paper";
  const place = sill ? t("窗台", "Sill") : t("案边", "Desk");
  const label = ready
    ? t("拨回纸团", "Roll it back")
    : found
      ? t("再玩一次", "Play again")
      : t("碰一碰纸团", "Tap the paper ball");
  function desktop(action: "show" | "hide" | "refresh", next = room) {
    setDesktopError(false);
    void panel(action, next, !isChinese(language), dragon)
      .then((visible) => {
        if (action === "show" && !visible) setDesktopError(true);
      })
      .catch(() => setDesktopError(true));
  }
  function change(patch: Partial<Study>) {
    const next = { ...room, ...patch };
    setRoom(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
    if (canFloat() && (next.item !== item || next.sill !== sill))
      desktop("refresh", next);
  }
  function toss() {
    setReady(!ready);
    if (ready && !found) change({ item: "fish" });
    setReaction(ready ? (found ? "pet" : "gift") : null);
  }
  const reply = ready
    ? t(
        "墨团歪着头，等你把纸团拨回去。",
        "Motuan tilts its head. Roll the ball back!",
      )
    : reaction === "gift"
      ? t(
          "接住了！墨团叼来一尾纸鱼。想放在哪里？",
          "Caught it! Motuan brings you a paper fish. Where should it go?",
        )
      : reaction === "pet"
        ? t(
            "墨团眯起眼，尾巴在桌上打了个拍子。",
            "Motuan purrs, tapping a little beat with its tail.",
          )
        : item === "paper"
          ? t(
              "墨团把一颗小纸团推到了你手边。",
              "Motuan nudges a little paper ball your way.",
            )
          : item === "fish"
            ? sill
              ? t(
                  "窗影一晃，墨团伸爪拍了拍鱼尾。",
                  "Motuan taps the tail as the shadows shift.",
                )
              : t(
                  "墨团用纸鱼压住了摊开的手记。",
                  "Motuan holds the journal open with the paper fish.",
                )
            : item === "lamp"
              ? sill
                ? t(
                    "灯光映着窗子，墨团看见了两盏灯。",
                    "The lamp reflects in the glass. Motuan counts two lights.",
                  )
                : t(
                    "墨团趴在灯下，翻开了你上次读的那一页。",
                    "Motuan finds your last page by lamplight.",
                  )
              : sill
                ? t(
                    "窗边吹来一阵风，墨团按住了叶尖。",
                    "A breeze! Motuan pins the leaf to the sill.",
                  )
                : t(
                    "墨团替你把叶片夹进了书页。",
                    "Motuan slips the leaf between the pages.",
                  );
  const name = dragon ? t("摸摸阿霁", "Pet Aji") : t("摸摸墨团", "Pet Motuan");
  return (
    <section
      className="motuan-study"
      onClickCapture={played}
      aria-label={
        dragon
          ? t("阿霁的小书房", "Aji’s study")
          : t("墨团的小书房", "Motuan’s study")
      }
    >
      {!dragon && role!=="motuan" && <p>{t("共享书房 · 墨团来访","Shared study · Motuan visiting")} · {t("当前陪读","Reading companion")} {characterProfiles()[role].name}</p>}
      <div
        className="study-stage"
        data-dusk={dusk}
        data-ready={ready}
        data-animate={animate}
      >
        <WindowScene />
        <button
          type="button"
          className="study-sky"
          aria-label={t("暮色", "Dusk")}
          aria-pressed={dusk}
          onClick={() => change({ dusk: !dusk })}
        >
          {dusk ? <Moon size={16} /> : <Sun size={16} />}
        </button>
        <button
          type="button"
          className="study-cat"
          aria-label={name}
          title={name}
          onClick={() => {
            setReady(false);
            setReaction(reaction === "pet" ? null : "pet");
          }}
        >
          <Sprite
            mood={
              ready
                ? "held"
                : reaction === "pet" || reaction === "gift"
                  ? "happy"
                  : reaction === "touch" && !sill
                    ? "reading"
                    : "idle"
            }
            outfit={dragon && pond?.cloud ? 2 : 0}
            animate={false}
          />
        </button>
        {!ready && found && (
          <button
            type="button"
            className="study-prop"
            data-place={sill ? "sill" : "desk"}
            data-item={item}
            aria-label={place + " · " + items[item]}
            onClick={() => {
              setReaction("touch");
              change({ sill: !sill });
            }}
          >
            <Trinket item={item} />
          </button>
        )}
        {dragon ? (
          <RainDrops
            count={drops}
            cloud={!!pond?.cloud}
            onCollect={() => collect(drops + 1)}
          />
        ) : (
          <button
            type="button"
            className="study-ball"
            title={label}
            aria-label={t("玩纸团", "Toss paper")}
            onClick={toss}
          >
            <Trinket item="paper" />
          </button>
        )}
      </div>
      {dragon ? (
        <div className="study-play">
          <p role="status">
            {drops === 3
              ? t(
                  "三滴雨落进砚池，云纹浮上了水面。",
                  "Three drops reveal a cloud in the pond.",
                )
              : reaction === "pet"
                ? t("小角抖落一颗雨珠。", "A droplet falls from a tiny horn.")
                : t(
                    "指向雨珠，或按 Tab 和回车收集",
                    "Hover over the drop or use Tab and Enter",
                  )}{" "}
            · {drops}/3
          </p>
          <button
            type="button"
            className="primary"
            onClick={() => {
              if (drops === 3) {
                setDrops(0);
                setReaction(null);
              } else collect(3);
            }}
          >
            {drops === 3
              ? t("再玩一次", "Play again")
              : t("直接看结局", "Skip to the ending")}
          </button>
        </div>
      ) : (
        <div className="study-play">
          <p role="status">{reply}</p>
          <button type="button" className="primary" onClick={toss}>
            {label}
          </button>
        </div>
      )}
      {found && (
        <div className="study-shelf">
          <div role="group" aria-label={t("摆件", "Keepsakes")}>
            {(Object.keys(items) as (keyof typeof items)[]).map((value) => (
              <button
                key={value}
                aria-pressed={item === value}
                type="button"
                onClick={() => {
                  setReady(false);
                  setReaction("touch");
                  change({ item: value });
                }}
              >
                <Trinket item={value} />
                {items[value]}
              </button>
            ))}
          </div>
          <div role="group" aria-label={t("摆放位置", "Placement")}>
            {[true, false].map((value) => (
              <button
                type="button"
                key={String(value)}
                aria-pressed={sill === value}
                onClick={() => {
                  setReady(false);
                  setReaction("touch");
                  change({ sill: value });
                }}
              >
                {value ? t("窗台", "Sill") : t("案边", "Desk")}
              </button>
            ))}
          </div>
        </div>
      )}
      {!dragon && pond && <PondJourney pond={pond} study onChoose={onChoose} />}
      <StudyGifts dragon={dragon} />
      {temporary && (
        <p role="alert">
          {t(
            "本机暂时无法记录摆设，本次仍可继续玩。",
            "Storage unavailable. You can still play this time.",
          )}
        </p>
      )}
      {canFloat() && (
        <div className="study-desktop">
          <div>
            <button type="button" onClick={() => desktop("show")}>
              <Monitor size={15} />
              {dragon
                ? t("让阿霁来桌面", "Show Aji on desktop")
                : t("放到桌面", "Show on desktop")}
            </button>
            <button type="button" onClick={() => desktop("hide")}>
              <MonitorOff size={15} />
              {t("收起小窗", "Hide window")}
            </button>
          </div>
          <p>
            {dragon
              ? t(
                  "拖动可贴边，点小角接雨珠。退出应用时小窗一起关闭。",
                  "Drag to an edge or tap a horn. The window closes with Inkstone.",
                )
              : t(
                  "拖动小窗可贴边，点墨团互动。退出应用时小窗一起关闭。",
                  "Drag to an edge or tap Motuan. The window closes with Inkstone.",
                )}
          </p>
          {desktopError && (
            <p role="alert">
              {t(
                "桌面小窗暂时不可用，可继续在这里玩。",
                "Desktop window unavailable. Keep playing here.",
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
