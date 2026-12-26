import {addDays} from "../content/calendar";
import { DeskStories, type Pages } from "./DeskStories";
import { createContext, useContext, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PawPrint, X, ArrowUpRight } from "lucide-react";
import { translate as t } from "../i18n";
import type {
  CreationRecord,
  ImageRecord,
  VideoRun,
} from "../assistant/creationFlow";
import "./study-gifts.css";

type Link = { projectId: string; id: string; kind: "image" | "video" };
const key = "inkstone:study:gifts-v1";
const change = "inkstone:gift-change";
type Shelf = {
  pages?: Pages;
  dragon?: boolean;
  date?: string;
  boats?: number;
  work?: Link;
  delivery?: boolean;
};
function shelf(): Shelf {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "{}");
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}
function write(update: Shelf) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...shelf(), ...update }));
    window.dispatchEvent(new Event(change));
    return true;
  } catch {
    return false;
  }
}
function useShelf() {
  const [state, setState] = useState(shelf);
  useEffect(() => {
    const handle = () => setState(shelf());
    window.addEventListener(change, handle);
    return () => window.removeEventListener(change, handle);
  }, []);
  return state;
}
function signal(action: "letter" | "clearLetter") {
  if (/Mac/.test(navigator.platform))
    void invoke("motuan_desktop", {
      action,
      item: "paper",
      sill: true,
      english: false,
    }).catch(() => {});
}
function clearLetter() {
  window.dispatchEvent(new Event("inkstone:letter-clear"));
  signal("clearLetter");
}
// Dismissing the window is independent of opting out of deliveries.
// Dropping queued notices prevents an old gift resurfacing on return.
export function deliveryEnabled() {return shelf().delivery===true}
export function restoreDelivery(dragon:boolean){return write({delivery:true,dragon})}
export function stopDelivery() {
  const ok = shelf().delivery !== true || write({ delivery: false });
  clearLetter();
  return ok;
}
export function DeliveryPreference({
  dragon = false,
}: { dragon?: boolean } = {}) {
  const { delivery } = useShelf();
  const [error, setError] = useState(false);
  return (
    <>
      <label className="companion-check">
        <input
          type="checkbox"
          checked={delivery === true}
          onChange={(e) =>
            setError(
              !(e.target.checked
                ? write({ delivery: true, dragon })
                : stopDelivery()),
            )
          }
        />
        {dragon
          ? t(
              "创作室保存图片或下载视频后，让阿霁递张纸签",
              "Have Aji deliver a note after saving a creation",
            )
          : t(
              "创作室保存图片或下载视频后，让墨团递张纸签",
              "Have Motuan deliver a note when an image is saved or a clip downloaded",
            )}
      </label>
      {error && (
        <small role="alert">
          {t("无法保存到本机。", "Could not save on this device.")}
        </small>
      )}
    </>
  );
}
export function clearGifts() {
  try {
    localStorage.removeItem(key);
  } catch {
    /* read-only profile */
  }
  window.dispatchEvent(new Event(change));
  clearLetter();
}
export function workReady(link: Link) {
  if (shelf().delivery !== true || document.fullscreenElement) return;
  window.dispatchEvent(
    new CustomEvent("inkstone:work-ready", { detail: link }),
  );
  signal("letter");
}
export const GiftContext = createContext<
  ((project: string, record: CreationRecord) => Promise<boolean>) | null
>(null);
function OpenWork({ link, done }: { link: Link; done?: () => void }) {
  const open = useContext(GiftContext);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  async function visit() {
    if (!open || loading) return;
    setLoading(true);
    setError("");
    try {
      const { projectId, id, kind } = link;
      const match =
        kind === "image"
          ? (await invoke<ImageRecord[]>("creation_list", { projectId })).find(
              (item) => item.id === id,
            )
          : (await invoke<VideoRun[]>("video_list", { projectId })).find(
              (item) => item.id === id && item.status === "downloaded",
            );
      if (!match) throw Error();
      if (await open(projectId, { ...match, kind } as CreationRecord)) done?.();
      else setError(t("请先关闭当前作品。", "Close the current work first."));
    } catch {
      setError(t("作品已移除或暂时无法读取。", "Work removed or unavailable."));
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="button small"
        disabled={loading}
        onClick={() => void visit()}
      >
        {t("查看作品", "View work")}
        <ArrowUpRight size={13} />
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
export function KeepWork({ projectId, id, kind }: Link) {
  const { work } = useShelf();
  const chosen =
    work?.id === id && work.kind === kind && work.projectId === projectId;
  const [failed, setFailed] = useState(false);
  const title = chosen
    ? t("取下小书房纪念物", "Remove keepsake")
    : t("设为小书房纪念物", "Keep in the study");
  return (
    <>
      <button
        type="button"
        title={title}
        aria-label={title}
        aria-pressed={chosen}
        className="studio-keepsake"
        onClick={() =>
          setFailed(
            !write({ work: chosen ? undefined : { projectId, id, kind } }),
          )
        }
      >
        <PawPrint size={16} />
      </button>
      {failed && <small role="alert">{t("无法保存", "Save failed")}</small>}
    </>
  );
}
function day() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}
export function StudyGifts({ dragon = false }: { dragon?: boolean } = {}) {
  const { date, boats = 0, work, pages } = useShelf();
  const [today, setDay] = useState(day),
    [error, setError] = useState(false);
  useEffect(() => {
    let timer: number;
    function check() {
      clearTimeout(timer);
      if (document.hidden) return;
      setDay(day());
      const now = new Date(),
        next = new Date(now);
      next.setHours(24, 0, 0, 50);
      timer = window.setTimeout(check, next.getTime() - now.getTime());
    }
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);
  const ready = date && date < today;
  const save = (s: Shelf) => setError(!write(s));
  return (
    <section className="study-gifts">
      <DeskStories
        dragon={dragon}
        pages={pages}
        today={today}
        save={(next) => save({ pages: next })}
      />
      <div>
        <svg
          viewBox="0 0 32 26"
          shapeRendering="crispEdges"
          width={44}
          aria-hidden="true"
        >
          <path d="M1 23h14v2H1zm17 0h11v2H18zM4 19h24v2H4z" fill="#78afa1" />
          <path
            d="M6 14h2v-2h2v-2h2V8h2V6h2V4h2v3h2v3h2v3h2v2H6z"
            fill="#bc8148"
          />
          <path d="M7 15h2v-2h2v-2h2V9h2V7h1v8z" fill="#f9e3b7" />
          <path
            d="M1 12h5v1h6v1h8v-1h6v-1h5v2h-2v2h-2v2h-2v2H7v-2H5v-2H3v-2H1z"
            fill="#dba069"
          />
          <path
            d="M8 20h17v-2h2v-2h2v-2h2v-2h-3v1h-4v1h-4v1h-4v1h-4v2H8z"
            fill="#f4cd90"
          />
        </svg>
        <div>
          <strong>
            {dragon
              ? t("书房纸船", "Paper boats")
              : t("墨团的纸船", "Paper boats")}{" "}
            · {boats}
          </strong>
          <small>{t("全书房共享","Shared study")} {date && " · "+t("可收日期 ","Collect from ")+addDays(date,1)}</small>
          <p>
            {ready
              ? t(
                  "纸船叠好啦，随时来收。",
                  "Your boat is ready whenever you are.",
                )
              : date
                ? t(
                    "纸片藏好了，明天再来看看。",
                    "Come back tomorrow to see the new keepsake.",
                  )
                : t(
                    "留下一张纸片，隔天收一只小船。",
                    "Leave a scrap of paper. Pick up a boat another day.",
                  )}
          </p>
        </div>
        <button
          type="button"
          className="button small"
          disabled={!!date && !ready}
          onClick={() => {
            const current=shelf();
            if(current.date!==date || (current.boats??0)!==boats)return;
            if(ready && (!current.date || current.date>=day()))return;
            save(ready ? { date: undefined, boats: boats + 1 } : { date: day() });
          }}
        >
          {ready
            ? t("收下小船", "Collect boat")
            : date
              ? t("正在折纸", "Folding…")
              : t("藏纸片", "Tuck away paper")}
        </button>
      </div>
      {work && (
        <div>
          <PawPrint size={16} />
          <strong>{t("我的纪念物", "My keepsake")}</strong>
          <OpenWork key={work.id} link={work} />
          <button
            className="button small"
            type="button"
            onClick={() => save({ work: undefined })}
          >
            {t("取下", "Remove")}
          </button>
        </div>
      )}
      <DeliveryPreference dragon={dragon} />
      {error && (
        <small role="alert">
          {t("无法保存到本机。", "Could not save on this device.")}
        </small>
      )}
    </section>
  );
}
export function StudyLetter({ hidden }: { hidden: boolean }) {
  const [link, setLink] = useState<Link>();
  useEffect(() => {
    const ready = (event: Event) =>
        setLink((event as CustomEvent<Link>).detail),
      clear = () => setLink(undefined);
    window.addEventListener("inkstone:work-ready", ready);
    window.addEventListener("inkstone:letter-clear", clear);
    return () => {
      window.removeEventListener("inkstone:work-ready", ready);
      window.removeEventListener("inkstone:letter-clear", clear);
    };
  }, []);
  if (!link || hidden) return null;
  return (
    <aside role="status" className="study-letter">
      <PawPrint size={16} />
      {shelf().dragon
        ? t("阿霁送来了创作纸签", "A note from Aji")
        : t("墨团送来了创作纸签", "A note from Motuan")}
      <OpenWork key={link.id} link={link} done={clearLetter} />
      <button
        type="button"
        aria-label={t("收起纸签", "Dismiss note")}
        className="icon-button"
        onClick={clearLetter}
      >
        <X size={15} />
      </button>
    </aside>
  );
}
