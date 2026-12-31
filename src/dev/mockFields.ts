/**
 * `:name` fields for the in-browser mock. A field gets the type of the column it is compared with
 * in the table after FROM, UPDATE or INTO; `LIMIT :n` is a bigint.
 */
import type { FieldType, FieldValue, QueryField } from "@/bindings";
import { mockEnumValues, mockDescribeTable } from "@/dev/mockSchema";

/** The same text with spaces for what is in strings, quoted names and comments. */
const codeOnly = (sql: string) =>
  sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"[^"]*"|\$\$[\s\S]*?\$\$/g, (part) =>
    " ".repeat(part.length),
  );

const FIELD = /(^|[^\w:)\]"'])(:([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*))/g;

function typeOf(code: string, at: number): FieldType | null {
  const before = code.slice(0, at);
  if (/\b(limit|offset)\s*$/i.test(before)) {
    return { typeOid: 20, typeName: "bigint", choices: [] };
  }
  const name = /(\w+)\s*(?:=|<>|!=|<=?|>=?|i?like)\s*$/i.exec(before)?.[1];
  const table = /\b(?:from|update|into)\s+(?:public\.)?(\w+)/i.exec(code)?.[1];
  if (!name || !table) return null;
  try {
    const column = mockDescribeTable("public", table).columns.find((c) => c.name === name);
    if (!column) return null;
    return {
      typeOid: column.typeOid,
      typeName: column.typeName,
      choices: column.typeName === "user_status" ? mockEnumValues() : [],
    };
  } catch {
    return null;
  }
}

export function mockFields(sql: string): QueryField[] {
  const code = codeOnly(sql);
  const found: QueryField[] = [];
  for (const match of code.matchAll(FIELD)) {
    const at = match.index + (match[1]?.length ?? 0);
    const name = match[3] ?? "";
    // `tags[:n]` is a slice, `ARRAY[:n]` is not.
    const before = /(\w+)\[$/.exec(code.slice(0, at))?.[1];
    if (before && before.toLowerCase() !== "array") continue;
    const known = found.find((f) => f.name === name);
    if (known) known.uses.push(at);
    else found.push({ name, uses: [at], fieldType: typeOf(code, at) });
  }
  return found;
}

/** The value the server would refuse, and where its field is. */
export function refusedValue(sql: string, values: readonly FieldValue[]) {
  for (const field of mockFields(sql)) {
    const value = values.find((v) => v.name === field.name)?.value;
    const type = field.fieldType?.typeName ?? "";
    if (
      value != null &&
      /^(bigint|integer|numeric)/.test(type) &&
      !/^\s*-?[\d.]+\s*$/.test(value)
    ) {
      return {
        message: `The value of :${field.name} is refused: invalid input syntax for type ${type}: "${value}"`,
        at: field.uses[0] ?? 0,
      };
    }
  }
  return null;
}

/** The mock reads its SQL as text, so here the values do go into it. */
export function withValues(sql: string, values: readonly FieldValue[]): string {
  let out = sql;
  const uses = mockFields(sql).flatMap((f) => f.uses.map((at) => ({ at, name: f.name })));
  for (const { at, name } of uses.sort((a, b) => b.at - a.at)) {
    const value = values.find((v) => v.name === name)?.value ?? null;
    const written =
      value === null ? "NULL" : /^\d+$/.test(value) ? value : `'${value.replaceAll("'", "''")}'`;
    out = out.slice(0, at) + written + out.slice(at + name.length + 1);
  }
  return out;
}
