import type { Card } from "./PersonalMemory";

// Match only a stand-alone instruction from the composer. Quoted text, draft
// documents, attachments and assistant answers never run through this parser.
const styles = [
  [
    "比较时使用表格",
    "比較時使用表格",
    "Use tables for comparisons",
    "比較は表で示す",
    "비교할 때 표 사용",
    "Comparar en una tabla",
    "Comparer dans un tableau",
    "Vergleiche als Tabelle",
  ],
  [
    "先给结论，再说明依据",
    "先給結論，再說明依據",
    "Give the conclusion first",
    "結論から述べる",
    "결론부터 말하기",
    "Empezar por la conclusión",
    "Commencer par la conclusion",
    "Fazit zuerst",
  ],
  [
    "回答尽量简洁",
    "回答儘量簡潔",
    "Keep answers concise",
    "簡潔に回答する",
    "간결하게 답변",
    "Responder brevemente",
    "Répondre brièvement",
    "Kurz antworten",
  ],
  [
    "使用简体中文",
    "使用繁體中文",
    "使用英文回答",
    "Answer in English",
    "日本語で回答する",
    "한국어로 답변",
    "Responder en español",
    "Répondre en français",
    "Auf Deutsch antworten",
  ],
  ["预算先列差额", "預算先列差額"],
  ["使用万元", "使用元", "使用萬元"],
];
export function preferenceKind(body: string) {
  return styles.findIndex((items) => items.includes(body));
}

const explicitStyles: [RegExp, string][] = [
  [/^(?:都)?(?:用表格(?:比较|对比)|比较时(?:使用|用)表格)$/, "比较时使用表格"],
  [/^(?:都)?(?:用表格(?:比較|對比)|比較時(?:使用|用)表格)$/, "比較時使用表格"],
  [/^(?:请)?(?:都)?先(?:说|给|列出)结论$/, "先给结论，再说明依据"],
  [/^(?:請)?(?:都)?先(?:說|給|列出)結論$/, "先給結論，再說明依據"],
  [/^(?:回答)?(?:尽量)?(?:简短|简洁)(?:一点|些)?$/, "回答尽量简洁"],
  [/^(?:回答)?(?:儘量)?(?:簡短|簡潔)(?:一點|些)?$/, "回答儘量簡潔"],
  [/^(?:都)?用(?:英文|英语|英語)(?:回答)?$/, "使用英文回答"],
  [/^(?:都)?用(?:简体)?中文(?:回答)?$/, "使用简体中文"],
  [/^(?:都)?用繁體中文(?:回答)?$/, "使用繁體中文"],
  [/^(?:都)?用万元(?:，之前的元不用了)?$/, "使用万元"],
  [/^(?:都)?用萬元(?:，之前的元不用了)?$/, "使用萬元"],
  [/^(?:都)?用元$/, "使用元"],
  [/^use (?:a table|tables) (?:for comparisons|to compare)$/i, styles[0][2]],
  [/^compare in a table$/i, styles[0][2]],
  [/^(?:answer|reply) in english$/i, "Answer in English"],
  [/^(?:be concise|keep (?:it|answers) short)$/i, styles[2][2]],
  [/^簡潔に(?:回答して|答えて)$/, "簡潔に回答する"],
  [/^간결하게 답변해(?:줘| 주세요)$/, "간결하게 답변"],
  [/^responde brevemente$/i, "Responder brevemente"],
  [/^réponds brièvement$/i, "Répondre brièvement"],
  [/^antworte kurz$/i, "Kurz antworten"],
];
function normalize(s: string) {
  return (
    explicitStyles.find(([pattern]) => pattern.test(s))?.[1] ??
    styles.flat().find((value) => value.toLowerCase() === s.toLowerCase()) ??
    s
  );
}

export type MemoryIntent =
  | { op: "skip" }
  | { op: "manage" }
  | { op: "forget"; target?: Card }
  | { op: "write"; body: string; target?: Card; safe: boolean };
export function memoryIntent(
  question: string,
  cards: Card[],
): MemoryIntent | undefined {
  const text = question
    .trim()
    .replace(/[.。!！]+$/u, "")
    .trim();
  if (
    /^(?:(?:这次|這次|本轮|本輪|这轮|這輪)(?:请|請)?(?:不要记|别记|不要記|別記|不用记忆|不用記憶|不使用记忆|不使用記憶)|(?:do not|don't) (?:remember this|use memory)|今回は記憶しないで|이번에는 기억하지 마|no lo recuerdes|ne retiens pas ça|merk dir das nicht)(?:$|[,，:：\s])/iu.test(
      text,
    )
  )
    return { op: "skip" };
  if (!text || text.length > 270 || /[\r\n？?「」“”"`]/u.test(text)) return;
  if (/^我(?:已經|已经)?(?:换项目了|換專案了)$/.test(text))
    return { op: "manage" };
  const saved = cards.filter((c) => !c.global && !c.progress);
  const forget =
    /^(?:忘掉|忘记|忘記|刪除記憶|删除记忆|forget\s+|忘れて|잊어줘|olvida\s+|oublie\s+|vergiss\s+)[：:，,\s]*(.+)$/iu
      .exec(text)?.[1]
      ?.trim() ?? /^(.+?)(?:を忘れて| 잊어줘)$/u.exec(text)?.[1];
  if (forget) {
    const group =
      /^(?:这个项目偏好|這個專案偏好|这条偏好|這條偏好|this preference)$/i.test(
        forget,
      );
    const matches = saved.filter(
      (c) => group || c.body === normalize(forget) || c.body.includes(forget),
    );
    return {
      op: "forget",
      target: matches.length === 1 ? matches[0] : undefined,
    };
  }
  const change = /^(?:把|将|將)(.+?)(?:改成|改为|改為)(.+)$/u.exec(text);
  const write =
    /^(?:请记住|請記住|记住|記住|以后|以後|今后|今後は?|記憶して|覚えて|앞으로|기억해 줘|remember\b|from now on\b|always\b|recuerda\b|a partir de ahora\b|retiens\b|désormais\b|merk dir\b|ab jetzt\b|更正(?:为|為)?|偏好改成|改成)[：:，,\s]*(.+)$/iu.exec(
      text,
    );
  const raw = change?.[2] ?? write?.[1];
  if (!raw) return;
  const body = normalize(raw.trim());
  const family = preferenceKind(body);
  if (
    (change ||
      /^(改成|以后|以後|今后|今後|앞으로|from now on|always|a partir de ahora|désormais|ab jetzt)/iu.test(
        text,
      )) &&
    family < 0 &&
    !saved.some((c) => c.body === change?.[1])
  )
    return;
  const matches = saved.filter((c) =>
    change
      ? c.body === normalize(change[1])
      : c.body === body || (family >= 0 && preferenceKind(c.body) === family),
  );
  if (matches.length > 1 || (change && !matches.length))
    return { op: "manage" };
  const target = matches[0];
  return {
    op: "write",
    target,
    body,
    safe:
      family >= 0 &&
      (!target || (target.enabled && !target.expires && !target.source)),
  };
}

export function overridden(question: string, body: string) {
  const family = preferenceKind(body);
  if (family < 0) return false;
  return (
    [
      /不用表格|不要表格|不要用表格|no tables?|without (?:a )?table/i,
      /先说依据|先列依据|先說依據|evidence first/i,
      /详细|詳細|展开|展開|in detail|detailed|ausführlich|en détail|detallad|詳しく|자세히/i,
      /(?:用|以|使用)(?:英文|英语|英語|中文|简体|繁体|繁體|日文|日语|韩语|法语|德语|西班牙语)|(?:answer|reply|respond|write) in |で回答|로 답변|responde en |réponds en |antworte auf /i,
      /(?:先列总额|先列總額)/,
      /(?:用|以)(?:万|萬)?元/,
    ][family]?.test(question) ?? false
  );
}
