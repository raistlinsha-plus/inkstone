export type Field = {
  id: string;
  name: string;
  kind: "text" | "number" | "date" | "select" | "boolean" | "entity" | "multi";
  hint: string;
  options: string;
};
export type Source = {
  hash: string;
  text: string;
  partial: boolean;
  target: string;
  model: string;
  host: string;
};
export type Hit = { value: string; line: number; field: string };
export type Cell = {
  hits: Hit[];
  hash: string;
  origin: "ai" | "local" | "manual";
  accepted?: string;
  locked?: boolean;
  entity?: string;
  rejected?: boolean;
};
export type Row = {
  cells: Record<string, Cell>;
  hash: string;
  partial: boolean;
  schema: string;
};
export type Sheet = {
  fields: Field[];
  rows: Record<string, Row>;
  changes?: string[];
  view?: { query: string; filter: string; sort: string };
};
export const schema = (fields: Field[]) =>
  JSON.stringify(
    fields.map(({ id, kind, options, hint }) => [id, kind, options, hint]),
  );
export const newField = (
  name: string,
  kind: Field["kind"] = "text",
  options = "",
  hint = "",
): Field => ({ id: crypto.randomUUID(), name, kind, hint, options });
export function validValue(f: Field, s: string) {
  if (
    !s.trim() ||
    s.length > 256 ||
    /^(另行通知|待定|未知|未提及|无|未定|待确认|N\/A|null)$/i.test(s)
  )
    return false;
  switch (f.kind) {
    case "number":
      return /^[-+]?\d+(\.\d+)?\s*[^\d\s]*$/.test(s);
    case "boolean":
      return /^(true|false|是|否|yes|no)$/i.test(s);
    case "date": {
      const date = s.match(
        /^(\d{4})[-年/](\d\d?)[-月/](\d\d?)日?(?:[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:0\d|1[0-4]):?[0-5]\d)?)?$/,
      );
      if (!date) return false;
      const d = new Date(+date[1], +date[2] - 1, +date[3]);
      return (
        d.getMonth() === +date[2] - 1 &&
        d.getDate() === +date[3] &&
        d.getFullYear() === +date[1]
      );
    }
    case "select":
      return f.options
        .split(/[,，、]/)
        .map((v) => v.trim())
        .includes(s);
    default:
      return true;
  }
}
export function localHits(text: string, fields: Field[]): Hit[] {
  const hits: Hit[] = [];
  let fence = "";
  text.split("\n").forEach((raw, i) => {
    const l = raw.trim(),
      mark = l.match(/^(?:`{3,}|~{3,})/)?.[0];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark.startsWith(fence)) fence = "";
      return;
    }
    if (fence) return;
    const m = l.match(/^(?:[-*+]\s+)?(?:\*\*)?([^:：]{1,48}?)\s*[:：]\s*(.+)$/);
    if (!m) return;
    const f = fields.find(
      (f) =>
        f.name.toLowerCase() === m[1].replace(/\*\*$/, "").trim().toLowerCase(),
    );
    if (!f) return;
    const value = m[2]
      .replace(/^\*\*|\*\*$/g, "")
      .trim()
      .replace(/^["'](.*)["']$/, "$1");
    for (const part of f.kind === "multi" ? value.split(/[、,，]/) : [value]) {
      if (part.trim() && hits.length < 500)
        hits.push({ field: f.id, value: part.trim(), line: i + 1 });
    }
  });
  return hits;
}
export function extract(
  fields: Field[],
  s: Source,
  prior?: Row,
  model?: Hit[],
): Row {
  const local = localHits(s.text, fields);
  const row: Row = {
    cells: {},
    hash: s.hash,
    partial: s.partial,
    schema: schema(fields),
  };
  for (const f of fields) {
    const prev = prior?.cells[f.id];
    if (prev?.locked) {
      row.cells[f.id] = prev;
      continue;
    }
    const fromLine = local.filter((v) => v.field === f.id);
    const all = fromLine.length
      ? fromLine
      : (model?.filter((v) => v.field === f.id) ?? []);
    const hits = all
      .filter((h, i) => all.findIndex((v) => v.value === h.value) === i)
      .slice(0, 20);
    row.cells[f.id] = {
      hits,
      hash: s.hash,
      origin: fromLine.length || !model ? "local" : "ai",
    };
  }
  return row;
}
export function countable(c: Cell | undefined, hash?: string) {
  return !!hash && c?.hash === hash && !!c.accepted && !c.rejected;
}
export function evidence(sheet: Sheet, hashes: Record<string, string>) {
  return Object.keys(hashes).flatMap((doc) =>
    sheet.fields.flatMap((field) => {
      const c = sheet.rows[doc]?.cells[field.id];
      if (!c?.entity || !countable(c, hashes[doc])) return [];
      return [{ doc, field, entity: c.entity, value: c.accepted!, cell: c }];
    }),
  );
}
export function csvCell(value: string) {
  const s = /^\s*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + s.replace(/"/g, '""') + '"';
}
