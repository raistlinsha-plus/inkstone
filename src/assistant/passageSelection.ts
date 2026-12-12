import type { TextRange } from "./answerRevision";

export interface PassageSelection {
  text: string;
  /** The unmodified source string also identifies the version these offsets belong to. */
  source?: string;
  range?: TextRange;
  insideAnswer?: boolean;
  inline?: boolean;
}

const blockSelector = "p,h1,h2,h3,h4,h5,h6,td,th";

function mappedEdge(node: Text, offset: number, atStart: boolean, other: Text) {
  const leaf = node.parentElement!;
  let index = Number(leaf.dataset.mdFrom) + offset;
  for (
    let el = leaf.parentElement;
    el && !el.contains(other);
    el = el.parentElement
  ) {
    if (!el.hasAttribute("data-md-wrap")) continue;
    // Crossing a formatting delimiter requires including the entire boundary.
    // Keep the delimiters when both ends lie inside one formatted run.
    const remaining = document.createRange();
    remaining.selectNodeContents(el);
    if (atStart) remaining.setEnd(node, offset);
    else remaining.setStart(node, offset);
    if (remaining.toString()) return undefined;
    index = Number(atStart ? el.dataset.mdFrom : el.dataset.mdTo);
  }
  return index;
}

/** Map visible DOM text back to remark's UTF-16 offsets while the editor still owns the selection. */
export function capturePassage(
  answer: Element | null,
  source: string,
): PassageSelection {
  const sel = window.getSelection();
  if (!answer || !sel || sel.isCollapsed || sel.rangeCount !== 1)
    return { text: "" };
  const range = sel.getRangeAt(0);
  if (!range.intersectsNode(answer)) return { text: "" };
  const result: PassageSelection = { text: sel.toString(), source };
  if (
    !answer.contains(range.startContainer) ||
    !answer.contains(range.endContainer)
  )
    return result;
  result.insideAnswer = true;
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let first: Text | undefined;
  let last: Text | undefined;
  let start = 0;
  let end = 0;
  let block: Element | null = null;
  let link: Element | null = null;
  let visible = "";
  for (
    let n = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode();
    n;
    n = walker.nextNode()
  ) {
    if (!range.intersectsNode(n)) continue;
    const node = n as Text;
    const from = range.startContainer === node ? range.startOffset : 0;
    const to = range.endContainer === node ? range.endOffset : node.length;
    if (from === to) continue;
    const leaf = node.parentElement;
    if (
      !leaf?.hasAttribute("data-md-text") ||
      leaf.childNodes.length !== 1 ||
      source.slice(Number(leaf.dataset.mdFrom), Number(leaf.dataset.mdTo)) !==
        node.data
    )
      return result;
    const parent = leaf.closest(blockSelector);
    const anchor = leaf.closest("a");
    if (!parent || (first && (parent !== block || anchor !== link)))
      return result;
    // Autolinks, shortcut references and collapsed references derive their URL or
    // lookup key from the displayed label and cannot be safely renamed in place.
    if (anchor && !anchor.hasAttribute("data-md-edit-label")) return result;
    block = parent;
    link = anchor;
    if (!first) {
      first = node;
      start = from;
    }
    last = node;
    end = to;
    visible += node.data.slice(from, to);
  }
  if (
    !first ||
    !last ||
    !block ||
    !visible.trim() ||
    visible !== range.toString()
  )
    return result;
  // Explicit line breaks and interactive placeholders can have no text nodes.
  if (
    Array.from(block.querySelectorAll("br,button,code,img,input,a")).some(
      (el) => el !== link && range.intersectsNode(el),
    )
  )
    return result;
  const from = mappedEdge(first, start, true, last);
  const to = mappedEdge(last, end, false, first);
  if (from === undefined || to === undefined || from >= to) return result;
  // Expanding a formatted selection can include a hidden comment even when
  // the DOM selection begins just after it. Preserve the underlying source.
  for (const comment of block.querySelectorAll<HTMLElement>("[data-md-comment]")) {
    if (Number(comment.dataset.mdFrom) < to && Number(comment.dataset.mdTo) > from) return result;
  }
  return {
    ...result,
    range: { start: from, end: to },
    inline: !!(link || first.parentElement!.closest("strong,em,del,td,th")),
  };
}

/** Selected text is edited as visible text. Keep a model's punctuation literal in Markdown. */
export function literalPassage(text: string): string {
  return text.replace(/[\\`*_~\[\]<>|]/g, "\\$&");
}
