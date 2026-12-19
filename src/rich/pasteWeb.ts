import DOMPurify from "dompurify";

// Use only supported Markdown structure. In particular no src/style attributes,
// so a paste cannot silently request a remote image or a tracking pixel.
export function structuredPaste(html: string) {
  if (
    !html ||
    /\bdata-pm-slice[=]/.test(html) ||
    !/<(?:table|[uod]l|li|h[1-6]|blockquote|strong|pre|a|code|img)\b/i.test(
      html,
    )
  )
    return;
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      "a",
      "b",
      "blockquote",
      "br",
      "code",
      "del",
      "div",
      "em",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "hr",
      "i",
      "li",
      "ol",
      "p",
      "pre",
      "s",
      "strong",
      "table",
      "tbody",
      "td",
      "th",
      "thead",
      "tr",
      "u",
      "ul",
    ],
    ALLOWED_ATTR: ["href", "title"],
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?:\/\/|#)/i,
  });
  if (!clean.trim()) return;
  return { html: clean, hasImages: /<img\b/i.test(html) };
}
