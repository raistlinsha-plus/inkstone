import { translate as t } from "../i18n";

const delimiters: Record<string, string> = {
  bold: "**",
  italic: "*",
  strike: "~~",
  inline: String.fromCharCode(96),
};
export function sourceFormat(
  id: string,
  input: string,
  from: number,
  to: number,
) {
  const selection = input.slice(from, to);
  if (id === "math" || id === "inline-math") {
    const display = id === "math";
    const body = selection || "E = mc^2";
    const before = display
      ? (from && input[from - 1] !== "\n" ? "\n\n" : "") + "$$\n"
      : "$";
    const after = display
      ? "\n$$" + (to < input.length && input[to] !== "\n" ? "\n\n" : "")
      : "$";
    const anchor = from + before.length;
    return {
      from,
      to,
      insert: before + body + after,
      anchor,
      head: anchor + body.length,
    };
  }
  const mark = delimiters[id];
  if (mark) {
    const wrapped =
      from >= mark.length &&
      input.slice(from - mark.length, from) === mark &&
      input.slice(to, to + mark.length) === mark;
    return wrapped
      ? {
          from: from - mark.length,
          to: to + mark.length,
          insert: selection,
          anchor: from - mark.length,
          head: to - mark.length,
        }
      : {
          from,
          to,
          insert: mark + selection + mark,
          anchor: from + mark.length,
          head: to + mark.length,
        };
  }
  if (id === "link") {
    const text = selection || t("链接", "Link");
    const anchor = from + text.length + 3;
    return {
      from,
      to,
      insert: "[" + text + "](https://)",
      anchor,
      head: anchor + 8,
    };
  }
  if (
    ["bullet", "ordered", "task", "quote", "text"].includes(id) ||
    /^h[1-6]$/.test(id)
  ) {
    const start = from > 0 ? input.lastIndexOf("\n", from - 1) + 1 : 0;
    const end = input.indexOf("\n", to > from ? to - 1 : to);
    const last = end < 0 ? input.length : end;
    const insert = input
      .slice(start, last)
      .split("\n")
      .map((line, i) => {
        if (id === "text" || id[0] === "h")
          return (
            (id === "text" ? "" : "#".repeat(+id[1]) + " ") +
            line.replace(/^#{1,6}\s+/, "")
          );
        return (
          (id === "quote"
            ? "> "
            : id === "ordered"
              ? String(i + 1) + ". "
              : id === "task"
                ? "- [ ] "
                : "- ") + line
        );
      })
      .join("\n");
    return {
      from: start,
      to: last,
      insert,
      anchor: start + insert.length,
      head: start + insert.length,
    };
  }
}
