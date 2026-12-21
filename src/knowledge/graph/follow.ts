import { type Field, type Reply, fieldName } from "./model";
import { translate as t } from "../../i18n";

// Only expand an explicit follow-up. The server supplies the unique root
// of its last successful lookup. Neither the answer nor its values are reused.
export function followUp(
  previous: string,
  reply: Reply,
  input: string,
  fields: Field[],
) {
  if (reply.status !== "full" || !reply.ids.length) return "";
  const text = input
    .trim()
    .replace(/[?？。]+$/u, "")
    .trim();
  if (reply.aggregate) {
    const season = text.match(
      /^(?:那|换成|再看)?\s*(春季|夏季|秋季|冬季)\s*(?:呢)?$/u,
    );
    if (season && previous.match(/春季|夏季|秋季|冬季/gu)?.length === 1)
      return previous.replace(/春季|夏季|秋季|冬季/u, season[1]);
    const term = text.match(
      /^(?:and |what about |how about )?(spring|summer|fall|autumn|winter)$/i,
    );
    if (
      term &&
      previous.match(/\b(spring|summer|fall|autumn|winter)\b/gi)?.length === 1
    )
      return previous.replace(
        /\b(spring|summer|fall|autumn|winter)\b/i,
        term[1].toLowerCase() === "fall" ? "autumn" : term[1],
      );
    return "";
  }
  if (!reply.anchor || !reply.subject) return "";
  const token = text
    .replace(/^(?:那|它的|他的|她的|and |what about |how about )/i, "")
    .replace(/(?:呢|是多少|是什么|是谁)$/u, "")
    .trim()
    .toLowerCase();
  if (!token) return "";
  const found = fields.filter((f) =>
    [f.name, fieldName(f), ...(f.aliases ?? [])].some(
      (name) => name.toLowerCase() === token,
    ),
  );
  if (found.length !== 1) return "";
  const f = found[0];
  // A dated property needs an explicit date. The previous date might
  // qualify a different event or relation, so never carry it over silently.
  if (f.temporal) return "";
  const name =
    f.aliases?.find((a) => /^[a-z][a-z ]*$/i.test(a)) ?? fieldName(f);
  return t(
    reply.anchor +
      " 的" +
      f.name +
      (f.kind === "number" ? "是多少？" : "是什么？"),
    "What is the " + name + " of " + reply.anchor + "?",
  );
}
