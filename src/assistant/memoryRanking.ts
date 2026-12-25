// Rank only cards already visible to this workspace. Progress stays opt-in.
// The backend independently checks every card's owner/revision at submission.
import { overridden, preferenceKind } from "./memoryIntent";
import type { Card } from "./PersonalMemory";

const generic = new Set(
  (
    "最近 什么 什麼 哪些 谁是 誰是 项目 項目 方案 问题 問題 如何 这个 這個 关于 關於 之前 上次 上周 本周 昨天 今天 这次 這次 继续 繼續 上月 本月 日期 最新 时候 時候 帮我 幫我 需要 请问 請問 讨论 討論 记忆 記憶 情况 情況 内容 內容 计划 計畫 进度 進度 预算 預算 " +
    "今日 昨日 先週 今週 先月 今月 計画 予算 一覧 確認 前回 資料 资料 して です ます どこ から たい つい いて 今日 今回 " +
    "예산 지난 오늘 어제 주에 이번 자료 계획 대해 내용 알려 주세 세요 " +
    "the this that with what where could would should have how does did can about tell please for from and when are last week month today yesterday project budget " +
    "les pour dans avec quelle quels sur mon des cette est projet avant cette dernier derniere hier semaine mois " +
    "que por los las del como esta sobre semana pasada anterior ayer hoy proyecto " +
    "von uber der wie die das ist mit wochen letzte letzten woche monat fur bitte den ein eine was und projekt"
  ).split(/\s+/),
);
// Words often shared by unrelated tasks cannot justify transferring a
// prior chat automatically. The full card is still available manually.
const taskBoilerplate = new Set(
  (
    "目标 目標 下步 进度 進度 待办 待辦 确认 確認 对照 对比 复核 復核 检查 檢查 核查 安排 完成 整理 路线 路線 方案 计划 計劃 日期 时间 時間 再開 作業 予定 日程 進捗 次回 確認 " +
    "다음 단계 목표 예정 작업 일정 확인 검토 진행 " +
    "goal next step todo task check review revise plan progress schedule route prepare continue verify resume finish " +
    "objetivo siguiente paso revisar comprobar confirmar retomar continuar ruta " +
    "objectif faire etape verifier reprendre continuer trajet " +
    "ziel nachster schritt prufen fortsetzen aufgabe bestatigen"
  ).split(/\s+/),
);
// Strip filler before building pairs. For example "最近有哪些" should
// generate no terms, including spurious shared boundaries such as "些计".
const filler = new RegExp(
  Array.from(generic)
    .filter((word) => /^[^a-z]+$/.test(word))
    .sort((a, b) => b.length - a.length)
    .join("|"),
  "gu",
);
const fold = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC");

// Overlap pairs so that particles and word offsets don't hide a CJK name.
// Match alphabetic words whole so "art" cannot match "partial".
function terms(s: string) {
  const keys = new Set<string>();
  for (const match of s
    .replace(filler, " ")
    .matchAll(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+|[\p{Script=Latin}\d]+(?:-[\p{Script=Latin}\d]+)*/gu,
    )) {
    const word = match[0];
    if (/^[\p{Script=Latin}\d]/u.test(word)) {
      if (word.length >= 3 && /\p{L}/u.test(word) && !generic.has(word))
        keys.add(word);
    } else {
      const chars = Array.from(word);
      for (let i = 1; i < chars.length; i++) {
        const pair = chars[i - 1] + chars[i];
        if (
          !generic.has(pair) &&
          !/[的了在和与與是吗嗎呢有为為到都我你想能做用要请請让讓查说說对對个個再下这這幫帮去看来來把过過]/.test(
            pair,
          )
        )
          keys.add(pair);
      }
    }
  }
  return keys;
}

type Window = { start: number; end: number };
function period(q: string, now: Date): Window | undefined {
  // Relative time refers to the date the card was updated, never the date
  // of a fact inside a note. Use calendar arithmetic to handle local DST.
  const windows: Window[] = [];
  function range(days: number, offset: number) {
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offset,
    );
    const end = new Date(start);
    end.setDate(end.getDate() + days);
    windows.push({ start: +start, end: +end });
  }
  if (/昨天|昨日|어제|\b(yesterday|hier|ayer|gestern)\b/.test(q)) range(1, -1);
  if (/今天|今日|오늘|\b(today|aujourd['’]hui|hoy|heute)\b/.test(q))
    range(1, 0);
  const day = (now.getDay() + 6) % 7;
  if (
    /上周|上週|上个星期|上個星期|先週|지난\s*주|\b(last week|semaine derniere|semana pasada|letzte[nr]? woche)\b/.test(
      q,
    )
  )
    range(7, -day - 7);
  if (
    /本周|本週|这周|這週|今週|이번\s*주|\b(this week|cette semaine|esta semana|diese[rn]? woche)\b/.test(
      q,
    )
  )
    range(7, -day);
  if (
    /上月|上个月|上個月|先月|지난\s*달|\b(last month|mois dernier|mes pasado|letzte[nr]? monat)\b/.test(
      q,
    )
  ) {
    windows.push({
      start: +new Date(now.getFullYear(), now.getMonth() - 1, 1),
      end: +new Date(now.getFullYear(), now.getMonth(), 1),
    });
  }
  return windows.length === 1 ? windows[0] : undefined;
}

export const token = (c: Pick<Card, "id" | "revision">) =>
  c.id + "." + c.revision;
function valid(c: Card, limited: boolean, today: string) {
  return (
    c.enabled &&
    (!c.expires || c.expires >= today) &&
    (!limited || (c.formatOnly && !c.progress))
  );
}

export function rankMemory(
  cards: Card[],
  question: string,
  limited: boolean,
  explicit: string[],
  excluded: string[],
  now = new Date(),
) {
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  const q = fold(question),
    wanted = terms(q),
    window = period(q, now);
  const rows = cards
    .filter((c) => valid(c, limited, today))
    .map((card) => {
      const key = token(card);
      const chosen = explicit.includes(key);
      const blocked = excluded.includes(key);
      const updated = Date.parse(card.updated);
      const inPeriod =
        !!window && updated >= window.start && updated < window.end;
      const matches = wanted.size
        ? [...terms(fold(card.body))].filter((w) => wanted.has(w))
        : [];
      const family = preferenceKind(card.body);
      const styles = card.formatOnly && !overridden(question, card.body);
      const auto = card.formatOnly
        ? styles
        : matches.length > 0 && (!window || inPeriod);
      const anchors = matches.filter((w) => !taskBoilerplate.has(w));
      const task =
        card.id.startsWith("auto:") &&
        card.progress &&
        auto &&
        updated <= now.getTime() &&
        updated > now.getTime() - 14 * 86400000 &&
        (anchors.length >= 2 || anchors.some((w) => w.length >= 5));
      const allowed = !blocked && (chosen || (!card.progress && auto));
      const priority =
        (chosen ? 1000 : 0) +
        (card.global ? 0 : 1) +
        (inPeriod && !card.formatOnly ? 50 : 0) +
        Math.min(20, matches.length) * 2;
      return {
        card,
        chosen,
        allowed,
        priority,
        inPeriod,
        updated,
        family,
        task,
        blocked,
      };
    });
  const compare = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    b.priority - a.priority || b.updated - a.updated;
  const tasks = rows.filter((r) => r.task && !r.blocked);
  const automatic =
    tasks.length === 1 && !rows.some((r) => r.chosen && r.card.progress)
      ? tasks[0]
      : undefined;
  const seen = new Set<number>();
  return {
    ambiguous:
      tasks.length > 1 && !rows.some((r) => r.chosen && r.card.progress),
    selected: rows
      .filter((r) => r.allowed || r === automatic)
      .sort(compare)
      .filter((r) => {
        if (r.family < 0 || r.card.progress) return true;
        if (seen.has(r.family)) return false;
        seen.add(r.family);
        return true;
      })
      .slice(0, 3)
      .map((r) => r.card),
    choices: rows.map((r) => r.card),
    progress: rows
      .filter((r) => r.card.progress)
      .sort(compare)
      .map((r) => r.card),
    inPeriod: new Set(rows.filter((r) => r.inPeriod).map((r) => r.card.id)),
  };
}

export function selectCards(
  cards: Card[],
  question: string,
  limited: boolean,
  explicit: string[],
  excluded: string[],
) {
  return rankMemory(cards, question, limited, explicit, excluded).selected;
}
