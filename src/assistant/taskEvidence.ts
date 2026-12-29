import { translate as t } from "../i18n";

export type Assessment = {
  status: "ready" | "review" | "blocked";
  reason: string;
  evidence: string;
  context?: string;
};

// This is a conservative local consistency check, not a judgment about intent.
// A model can suggest a task, never authorize it. Keep the entire source line.
const negated =
  /无需|无须|不必|不用|不要|暂不|不再|不得|禁止|停止|暂停|取消|撤销|作废|不需要|不应|勿|请别|不允许|暂缓|无需再|\b(?:do not|don't|must not|never|cancelled|canceled|no need to|skip)\b/i;
const completed =
  /已(?:经)?(?:完成|处理|通知|发送|确认|提交|核对|支付|退款|办结)|完成了|已[^\s，。]{0,10}完毕|无后续|[【\[]\s*[xX✓]\s*[】\]]|\b(?:already|completed|done|finished)\b/i;
const conditional =
  /如果|若|如需|如获|除非|待.{0,14}(?:后|再|才)|仅在|前提|通过后|批准后|确认后|届时|可能|拟议|是否|尚未确定|未定|待定|待确认|待核实|未知|有待|[?？]|\b(?:if|unless|provided|only after|pending|unknown|unclear|might|perhaps|when)\b/i;
const correction =
  /更正|撤回|最新通知|更改|作废|取消|改为|改至|不再|无需|不用|不必|修订|已完成|已办结|\b(?:correction|superseded|instead|cancelled|no longer)\b/i;
const owner =
  /(?:由|交给|指派给|分配给)\s*([\p{L}·]{1,16}?)(?:负责|执行|完成|处理|通知|提交|跟进)|([\p{L}·]{1,16}?)\s*(?:负责|承担|跟进一下|来通知)|\b([a-z]+)\s+(?:will|must|is responsible for)\b/iu;
const timing =
  /(?:周|星期|礼拜)[一二三四五六日天1-7]|今天|明天|后天|下周|今晚|本周|\d{1,4}(?:[-/.:年月日号点时分]\d{0,4})*|[一二三四五六七八九十]{1,3}点|\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi;
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
const positive = (s: string) =>
  s.replace(
    /不要忘记|别忘了|别忘记|不要忘了|请勿忘记|do not forget to|don't forget to/gi,
    "",
  );
const parts = (s: string) =>
  s
    .split(/[，,。！？!?；;]|但是|不过|然而|但(?=请|需|要)|\bbut\b/i)
    .map((x) => x.trim())
    .filter(Boolean);
function shared(a: string, b: string) {
  const x = normalize(a),
    y = normalize(b);
  for (let i = 0; i + 1 < x.length; i++)
    if (y.includes(x.slice(i, i + 2))) return true;
  return false;
}
function matchUnique(lines: string[], quote: string) {
  let found = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      start = line.indexOf(quote);
    if (start < 0) continue;
    if (found >= 0 || line.indexOf(quote, start + 1) >= 0) return -1;
    found = i;
  }
  return found;
}

export function assessTask(
  task: string,
  quote: string,
  source: string,
  line?: number,
): Assessment {
  const lines = source.split("\n");
  const n = line === undefined ? matchUnique(lines, quote) : line - 1;
  const evidence = lines[n]?.trim() ?? "";
  const review = (reason: string, context?: string): Assessment => ({
    status: "review",
    reason,
    evidence,
    context,
  });
  const blocked = (reason: string, context?: string): Assessment => ({
    status: "blocked",
    reason,
    evidence,
    context,
  });
  if (
    !task.trim() ||
    !quote.trim() ||
    !evidence.includes(quote.trim()) ||
    evidence.indexOf(quote) !== evidence.lastIndexOf(quote)
  )
    return review(
      t("请重新定位唯一的原句。", "Locate one unambiguous source sentence."),
    );
  const normalizedTask = normalize(task);
  const segments = parts(evidence);
  const scoped = segments.filter((clause) =>
    normalize(clause).includes(normalizedTask),
  );
  const relevant = scoped.length
    ? scoped
    : segments.filter((clause) => shared(clause, task));
  if (!relevant.length)
    return review(
      t(
        "原句没有明确支持这一行动。",
        "The source does not establish this action.",
      ),
    );
  if (relevant.some((clause) => negated.test(positive(clause))))
    return blocked(
      t("原文已否定或取消这项安排。", "The source says not to do this."),
    );
  if (
    completed.test(evidence) &&
    (!scoped.length ||
      scoped.some((clause) => completed.test(clause)) ||
      /已完成[：:]|[【\[]\s*[xX✓]/.test(evidence))
  )
    return blocked(
      t(
        "原文显示已经办完，建议只记录事实。",
        "Already completed. Record this as a fact.",
      ),
    );
  for (const later of lines.slice(n + 1)) {
    if (
      correction.test(later) &&
      (shared(later, task) ||
        (/更正|撤回/.test(later) && negated.test(positive(later))))
    )
      return blocked(
        t(
          "后文有更正，请以新说明为准。",
          "A later correction supersedes this action.",
        ),
        later.trim(),
      );
  }
  const next = lines[n + 1]?.trim();
  if (
    conditional.test(evidence) ||
    (next &&
      /^(仅在|前提|条件|待.+(?:后|再)|only if|provided|unless)/i.test(next))
  )
    return review(
      t(
        "执行条件尚待确认，建议改为待确认问题。",
        "Check the condition before creating a task.",
      ),
      conditional.test(evidence) ? undefined : next,
    );
  const who = evidence.match(owner);
  const name = who && (who[1] || who[2] || who[3]);
  if (name && !normalizedTask.includes(normalize(name)))
    return review(
      t(
        "请在标题中保留原文的负责人。",
        "Keep the original owner in the title.",
      ),
    );
  if (
    (task.match(timing) ?? []).some(
      (term) => !evidence.toLowerCase().includes(term.toLowerCase()),
    )
  )
    return review(
      t(
        "日期或数额与依据不一致。",
        "The date or amount differs from the source.",
      ),
    );
  if (!normalizedTask || !normalize(evidence).includes(normalizedTask))
    return review(
      t(
        "行动与原句不完全一致，请保留原文措辞或改为待确认。",
        "Keep the original wording or record an open question.",
      ),
    );
  return { status: "ready", reason: "", evidence };
}

// Additional material is checked locally. Never append neighboring lines to a prompt.
export function taskAssessment(
  task: string,
  quote: string,
  source: number,
  line: number,
  passages: { text: string; total: number; start: number }[],
): Assessment {
  const selected = passages[source - 1];
  const result = assessTask(task, quote, selected?.text ?? "", line);
  if (result.status !== "ready") return result;
  if (!result.evidence.toLowerCase().includes(task.trim().toLowerCase()))
    return {
      ...result,
      status: "review",
      reason: t(
        "请沿用原句中的行动措辞。",
        "Keep the action exactly as written.",
      ),
    };
  if (
    selected.start !== 0 ||
    (selected.text.split("\n").length === line &&
      [...selected.text].length < selected.total)
  )
    return {
      ...result,
      status: "review",
      reason: t(
        "当前行被截断，请先补读原文。",
        "Load the full source line first.",
      ),
    };
  for (const [index, s] of passages.entries()) {
    if (index + 1 === source) continue;
    const changed = s.text
      .split("\n")
      .find(
        (x) =>
          correction.test(x) && shared(x, task) && negated.test(positive(x)),
      );
    if (changed)
      return {
        ...result,
        status: "review",
        reason: t(
          "其他资料有冲突，请核实适用版本。",
          "A second document may supersede this action.",
        ),
        context: changed.trim(),
      };
  }
  return result;
}
