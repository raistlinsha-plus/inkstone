// Synthetic holdout for the local context selector only. Each project has a
// different name and four conversations over 19 days. None of this corpus
// is indexed or imported into the app. Keep this separate from eval37.
import { test, expect } from "vitest";
import type { Card } from "./PersonalMemory";
import { rankMemory, token } from "./memoryRanking";

const corpus = [
  [
    "zh-CN",
    "灯塔桥 银杉峡 琥珀丘 白芦堤 鸣笛岗 石榴溪 水牛港 灰鹤岭 燕尾浜 碧玉汀",
    "下一步：复核@的路线",
    "能接着谈@吗？",
    "上周@定了什么？",
    "明天再确认@的路线",
  ],
  [
    "zh-TW",
    "花磚亭 山茶苑 聽雨樓 藍鯨島 朱槿崗 楓樹門 海草巷 綠蠵灣 松竹站 紙鳶園",
    "目標：檢查@的進度",
    "@現在怎麼做？",
    "上週提過@嗎？",
    "請整理@的進度",
  ],
  [
    "en",
    "Copperleaf Blueglass Honeysuckle Northpine Mapletown Kestrel Brookside Nightjar Amberstone Hazelmere",
    "Goal: review the @ route",
    "Can we revisit @?",
    "What about @ last week?",
    "Check the @ route",
  ],
  [
    "ja",
    "白波台 流星森 金平山 鈴蘭川 箱庭峠 夕暮原 朝焼浜 雲雀沢 月夜池 木漏庭",
    "次の作業：@の日程を確認",
    "@の続きは？",
    "先週の@を教えて",
    "@の日程を確認して",
  ],
  [
    "ko",
    "하늘빛 달구름 미리내 푸른별 단풍길 모래섬 꽃나무 고운집 구슬비 눈송이",
    "다음 단계: @ 일정 확인",
    "@ 관련 내용은?",
    "지난 주 @ 계획은?",
    "@ 일정 확인해 주세요",
  ],
  [
    "es",
    "Aguamarina Brumaverde Colorín Vistalba Arbolada Miraflores Monteluna Palomera Castañal Valdeluz",
    "Objetivo: revisar @",
    "¿Seguimos con @?",
    "¿Qué pasó la semana pasada en @?",
    "Revisar @ ahora",
  ],
  [
    "fr",
    "Clairval Mésange Héliotrope Châtaigne Rouvrière Belvédère Liseron Églantine Bellefontaine Tournesol",
    "Objectif : vérifier @",
    "On reprend @ ?",
    "La semaine dernière pour @ ?",
    "Vérifier @ demain",
  ],
  [
    "de",
    "Herbstwind Felsenwald Blütenmeer Sommerau Blaubeere Grünspecht Königshof Morgenrot Bärenfels Sonnenhang",
    "Ziel: @ prüfen",
    "Wie geht es mit @ weiter?",
    "Was geschah letzte Woche bei @?",
    "Bitte @ prüfen",
  ],
] as const;
const today = new Date(2026, 9, 22, 11, 30);
const at = (days: number) => new Date(2026, 9, 22 - days, 11, 30).toISOString();
function task(id: string, body: string, days: number): Card {
  return {
    id: "auto:" + id,
    body,
    revision: 1,
    progress: true,
    enabled: true,
    global: false,
    updated: at(days),
    formatOnly: false,
    source: id,
    expires: null,
  };
}
test("3.9.2 · 80 held-out progress stories · 480 offline cases across eight languages", () => {
  const found: string[] = [],
    unrelated: string[] = [],
    leaks: string[] = [],
    ambiguity: string[] = [];
  const totals: Record<string, number[]> = {};
  const seen = new Set<string>();
  for (const [locale, names, text, resume, dated, other] of corpus) {
    const list = names.split(" ");
    const counts = (totals[locale] = [0, 0, 0, 0, 0, 0]);
    for (const [i, name] of list.entries()) {
      expect(seen.has(name)).toBe(false);
      seen.add(name);
      const key = locale + "-" + i;
      const fill = (s: string, n = name) => s.replace("@", n);
      const goal = task(key, fill(text), 8);
      const distractor = task(
        key + "-other",
        fill(text, list[(i + 3) % 10]),
        4,
      );
      const expired = task(key + "-expired", fill(text), 19);
      const second = task(key + "-same", fill(text), 1);
      const chats = [expired, distractor, goal];
      const run = (
        q: string,
        limited = false,
        blocked: string[] = [],
        active = chats,
      ) => rankMemory(active, q, limited, [], blocked, today);
      for (const [index, q] of [resume, dated].entries()) {
        const result = run(fill(q)).selected;
        if (result.length === 1 && result[0] === goal) {
          found.push(key);
          counts[index]++;
        }
        if (result.some((c) => c !== goal)) unrelated.push(key);
      }
      if (run(fill(other, list[(i + 6) % 10])).selected.length)
        unrelated.push(key);
      else counts[2]++;
      if (run(fill(resume), true).selected.length) leaks.push(key + "-scope");
      else counts[3]++;
      if (run(fill(resume), false, [token(goal)]).selected.length)
        leaks.push(key + "-excluded");
      else counts[4]++;
      const conflict = run(fill(resume), false, [], [...chats, second]);
      if (!conflict.ambiguous || conflict.selected.length) ambiguity.push(key);
      else counts[5]++;
    }
  }
  console.info(
    "memory-holdout",
    JSON.stringify({
      projects: seen.size,
      queries: seen.size * 6,
      correct: found.length,
      positives: 160,
      unrelated: unrelated.length,
      negatives: 80,
      leaks: leaks.length,
      blocked: 160,
      ambiguityMiss: ambiguity.length,
      ambiguous: 80,
      byLocale: totals,
    }),
  );
  expect(seen.size).toBe(80);
  expect(leaks).toEqual([]);
  expect(found.length / 160).toBeGreaterThanOrEqual(0.9);
  expect(unrelated.length / 80).toBeLessThanOrEqual(0.02);
  expect(ambiguity).toEqual([]);
});
