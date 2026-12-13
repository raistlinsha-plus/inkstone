import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import type { Conversation, Turn } from "./types";
import { paragraphs } from "./answerRevision";

export interface RevisionTarget {
  grounded?: boolean;
  general: boolean;
  conversationId: string;
  turnId: string;
  candidateId: string;
  branchId: string;
}
type Version = { number: number; text: string; label: string };
export type RevisionDraft = {
  evidence?: number[];
  origin?: number[];
  text: string;
  versions: Version[];
  audience: string;
  limit: string;
  notes: string;
  overrides?: { audience: boolean; limit: boolean };
  locked: string;
  instruction: string;
  interrupted: boolean;
  proposal: { base: string; text: string; request: string } | null;
};
export type StoredDraft = { revision: number; draft: RevisionDraft | null };

// Continuing the first path keeps its draft. An edited question creates a
// sibling turn, so even an earlier answer has a distinct copy on that fork.
export function revisionTarget(
  c: Conversation,
  path: Turn[],
  turn: Turn,
  candidateId: string,
  general: boolean,
): RevisionTarget {
  let branchId = turn.id;
  for (const child of path.slice(path.indexOf(turn) + 1)) {
    if (
      c.turns.find((item) => item.parentTurnId === child.parentTurnId)?.id !==
      child.id
    )
      branchId = child.id;
  }
  return {
    general,
    conversationId: c.id,
    turnId: turn.id,
    candidateId,
    branchId,
  };
}

export function detectRequirements(request: string) {
  const audience =
    request.match(
      /(?:收件人(?:改为|是|换成)|(?:改成|改为|改|发|写)给|面向|给(?=[^，。,.\s；;、]{1,24}?(?:写一|写个|起草)))([^，。,.\s；;、]{1,32}?)(?=写一|写个|发送|起草|[，。,.\s；;、]|$)/u,
    )?.[1] ??
    request
      .match(
        /\b(?:address (?:it )?to|rewrite for|adapt (?:it )?for|send (?:it )?to) ([^.,;\n]{1,64})/i,
      )?.[1]
      ?.trim();
  const limit = request.match(
    /(?:最多|至多|限制在|不超过|压到|压缩到|缩至|控制在|上限为?)\s*([1-9]\d{0,4})\s*字|([1-9]\d{0,4})\s*字(?:以内|内|以下)|(?:at most|within|up to|max(?:imum)?(?: of)?|under)\s*([1-9]\d{0,4})\s*(?:characters|chars)\b/iu,
  );
  return {
    audience: audience ?? "",
    limit: limit?.slice(1).find(Boolean) ?? "",
  };
}

export function newDraft(text: string, question: string): RevisionDraft {
  return {
    text,
    ...detectRequirements(question),
    locked: "",
    notes: "",
    instruction: "",
    interrupted: false,
    proposal: null,
    versions: [{ number: 1, text, label: t("原回答", "Original answer") }],
  };
}

export function nextVersion(
  d: RevisionDraft,
  text: string,
  label: string,
): RevisionDraft {
  const versions = d.versions.slice();
  const append = (s: string, caption: string) => {
    const last = versions.at(-1)!;
    if (last.text !== s && s.trim())
      versions.push({
        number: last.number + 1,
        text: s,
        label: Array.from(caption).slice(0, 100).join(""),
      });
  };
  append(d.text, t("手动编辑", "Manual edit"));
  append(text, label);
  return { ...d, text, versions: versions.slice(-20), proposal: null };
}

export const charCount = (s: string) => Array.from(s.trim()).length;
export function lockedLines(text: string) {
  return [
    ...new Set(
      text
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}
export function constraintWarning(d: RevisionDraft, text?: string) {
  const n = Number(d.limit),
    required = lockedLines(d.locked);
  if (d.limit && (!Number.isInteger(n) || n < 1 || n > 12000))
    return t(
      "字数上限应为 1 到 12,000 之间的整数。",
      "Choose a whole number from 1 to 12,000.",
    );
  if (n && required.some((line) => charCount(line) > n))
    return t(
      "必留原句本身已超过上限。请调整字数或解除逐字保留。",
      "A required phrase exceeds the limit. Raise the limit or remove that phrase.",
    );
  if (text === undefined) {
    const conflicting = required.find(
      (line) =>
        d.instruction.includes(line) &&
        /(?:删掉|去掉|移除|删除|\bremove\b|\bdelete\b)/i.test(
          d.instruction.split(line)[0].slice(-12),
        ),
    );
    if (conflicting)
      return t(
        "要求删除的文字也在必留原句中。请先解除保留或修改要求。",
        "A phrase marked for removal is also required. Review the request or the phrase.",
      );
    return "";
  }
  if (n && charCount(text) > n)
    return t(
      "超出上限 " + (charCount(text) - n) + " 字。可编辑建议或调整上限。",
      "Over by " +
        (charCount(text) - n) +
        " characters. Edit the suggestion or change the limit.",
    );
  const missing = required.find((line) => !text.includes(line));
  return missing
    ? t(
        "缺少指定原句「" + missing + "」",
        "Missing required phrase “" + missing + "”",
      )
    : "";
}
export function revisionInstructions(d: RevisionDraft) {
  return [
    d.instruction.trim(),
    d.audience.trim() &&
      t("目标读者为", "Intended audience — ") + d.audience.trim(),
    d.notes.trim() &&
      t("持续遵守以下要求", "Keep these requirements — ") + d.notes.trim(),
    d.locked.trim() &&
      t("下列原句须逐字保留", "Retain these phrases verbatim") +
        "\n" +
        lockedLines(d.locked).join("\n"),
    t("保留交付、展示、确认等动作之间的区别，以及执行人、对象和时间。不要合并不同角色的责任或重复同一条要求。", "Keep each actor, action, object and time distinct. Distinguish showing from handing over. Avoid duplicate instructions."),
    t(
      "换读者时保留原来每个人各自的行动和条件，切勿把部分人的要求扩大到全员。",
      "When changing audience, retain each person's responsibilities and conditions. Do not assign them to everyone.",
    ),
  ]
    .filter(Boolean)
    .join("\n");
}

// Keep track of each occurrence, including repeated paragraphs. The quadratic
// part is bounded for pasted logs; for long inputs use the changed range only.
export function changedPassages(old: string, next: string) {
  const parts = (s: string) =>
    paragraphs(s).map(({ start, end }) => s.slice(start, end));
  const a = parts(old),
    b = parts(next);
  let front = 0;
  while (front < a.length && front < b.length && a[front] === b[front]) ++front;
  while (a.length > front && b.length > front && a.at(-1) === b.at(-1)) {
    a.pop();
    b.pop();
  }
  const changes: { before: string; after: string }[] = [];
  const push = (i: number, j: number, k: number, l: number) => {
    if (i !== k || j !== l)
      changes.push({
        before: a.slice(i, k).join("\n\n"),
        after: b.slice(j, l).join("\n\n"),
      });
  };
  if (
    (a.length - front) * (b.length - front) > 40000 ||
    front === a.length ||
    front === b.length
  ) {
    push(front, front, a.length, b.length);
  } else {
    const grid = Array.from(
      { length: a.length - front + 1 },
      () => new Uint16Array(b.length - front + 1),
    );
    for (let i = a.length - 1; i >= front; --i)
      for (let j = b.length - 1; j >= front; --j) {
        const x = i - front,
          y = j - front;
        grid[x][y] =
          a[i] === b[j]
            ? 1 + grid[x + 1][y + 1]
            : Math.max(grid[x + 1][y], grid[x][y + 1]);
      }
    let i = front,
      j = front,
      k = i,
      l = j;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        push(k, l, i, j);
        k = ++i;
        l = ++j;
      } else if (
        grid[i - front + 1][j - front] > grid[i - front][j - front + 1]
      )
        ++i;
      else ++j;
    }
    push(k, l, a.length, b.length);
  }
  if (!changes.length && old !== next)
    changes.push({ before: old, after: next });
  return changes;
}

// A single writer coalesces keystrokes while the previous snapshot is in flight.
// Even if the dialog closes, the next load must observe the last successful flush.
export class RevisionWriter {
  private pending?: RevisionDraft;
  private saving?: Promise<void>;
  constructor(
    private target: RevisionTarget,
    private revision: number,
  ) {}
  queue(draft: RevisionDraft) {
    this.pending = draft;
  }
  discardPending() {
    this.pending = undefined;
  }
  flush(): Promise<void> {
    if (this.saving) return this.saving;
    if (!this.pending) return Promise.resolve();
    this.saving = this.write().finally(() => {
      this.saving = undefined;
    });
    return this.saving;
  }
  private async write() {
    while (this.pending) {
      const draft = this.pending;
      this.revision = await invoke<number>("assistant_save_revision", {
        target: this.target,
        expectedRevision: this.revision,
        draft,
      });
      if (this.pending === draft) this.pending = undefined;
    }
  }
}
export const openRevisions = new Set<() => Promise<void>>();
export async function flushRevisions() {
  await Promise.all(Array.from(openRevisions, (save) => save()));
}
