// A block-level HTML token can also contain visible text or tags after a comment.
// Only suppress tokens consisting entirely of closed comments and whitespace.
export function isHtmlComment(value: unknown): value is string {
  if (typeof value !== "string") return false;
  let rest = value.trim();
  while (rest.startsWith("<!--")) {
    const end = rest.indexOf("-->", 4);
    if (end < 0) return false;
    rest = rest.slice(end + 3).trimStart();
    if (!rest) return true;
  }
  return false;
}
