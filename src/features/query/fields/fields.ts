/**
 * Fill-in fields of a query (ANG-203): `:user_id` in the SQL. Rust finds them and sends the
 * values; this is what the row of boxes needs to know. Pure (unit-tested in Node).
 */
import type { FieldValue, QueryField } from "../../../bindings.ts";
import { checkValue } from "../../grid/editing/checkValue.ts";
import { editorKindOf, type EditorKind } from "../../grid/editing/editorKind.ts";
import { cutText } from "../../../lib/cutText.ts";

/** By name. `null` is NULL; a name that is not there was never filled in. */
export type FieldValues = Readonly<Record<string, string | null>>;

/** Could there be a field in `sql`? Cheap, and yes too often: Rust says it for sure. */
export const mayHaveFields = (sql: string) => /(^|[^:]):[^\s\d:=]/.test(sql);

export const valueOf = (values: FieldValues, name: string): string | null | undefined =>
  Object.hasOwn(values, name) ? values[name] : undefined;

export function kindOf(field: QueryField): EditorKind {
  const type = field.fieldType;
  return type ? editorKindOf({ typeOid: type.typeOid }) : "text";
}

/** What there is to choose from, for a yes or no and for an enum. */
export function choicesOf(field: QueryField): readonly string[] {
  if (kindOf(field) === "bool") return ["true", "false"];
  return field.fieldType?.choices ?? [];
}

/** text, varchar, char, name, "char". */
const TEXT_TYPES = new Set([25, 1043, 1042, 19, 18]);

/** Is an empty box a value here? Only in a text: nowhere else is it a number, a date, …. */
export const takesEmpty = (field: QueryField) =>
  !field.fieldType ||
  TEXT_TYPES.has(field.fieldType.typeOid) ||
  field.fieldType.typeName === "citext";

/** Nothing was filled in yet, so the query can't run. */
export function isMissing(field: QueryField, values: FieldValues): boolean {
  const value = valueOf(values, field.name);
  if (value === undefined) return true;
  return value !== null && value.trim() === "" && !takesEmpty(field);
}

/** Why Postgres would refuse what is in the box, or `null`. */
export function problemOf(field: QueryField, values: FieldValues): string | null {
  const value = valueOf(values, field.name);
  if (value == null || !field.fieldType || isMissing(field, values)) return null;
  const kind = kindOf(field);
  if (kind === "bool" || choicesOf(field).length > 0) return null;
  return checkValue(kind, field.fieldType, value)?.replace("This column has", "It has") ?? null;
}

export const toSend = (fields: readonly QueryField[], values: FieldValues): FieldValue[] =>
  fields.map(({ name }) => ({ name, value: valueOf(values, name) ?? null }));

/** `:user_id = 5, :until = NULL`, for a question before a write. */
export const inWords = (values: readonly FieldValue[]) =>
  values
    .map(({ name, value }) => {
      if (value === null) return `:${name} = NULL`;
      const line = value.replace(/\s+/g, " ");
      return `:${name} = ${cutText(line, 40) || "empty text"}`;
    })
    .join(", ");

/** The name of the field that starts at `offset`: where the server pointed when it refused one. */
export function fieldAt(sql: string, offset: number): string | null {
  return /^:([^\s\d:=][\w\u0080-\uffff]*)/.exec(sql.slice(offset))?.[1] ?? null;
}
