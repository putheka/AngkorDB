import type { ColumnInfo } from "@/bindings";

/** Which editor a column gets, from its Postgres type. */
export type EditorKind =
  | "text"
  | "json"
  | "bool"
  | "integer"
  | "decimal"
  | "uuid"
  | "date"
  | "time"
  | "timestamp"
  | "timestamptz"
  /** A type made by the user: an enum gets a dropdown, anything else falls back to text. */
  | "userType";

/** First OID Postgres hands out to objects created by users. */
const FIRST_USER_OID = 16384;

export function editorKindOf(column: Pick<ColumnInfo, "typeOid">): EditorKind {
  switch (column.typeOid) {
    case 16:
      return "bool";
    case 20:
    case 21:
    case 23:
    case 26:
      return "integer";
    case 700:
    case 701:
    case 1700:
      return "decimal";
    case 2950:
      return "uuid";
    case 1082:
      return "date";
    case 1083:
    case 1266:
      return "time";
    case 1114:
      return "timestamp";
    case 1184:
      return "timestamptz";
    case 114:
    case 3802:
      return "json";
    default:
      return column.typeOid >= FIRST_USER_OID ? "userType" : "text";
  }
}

/** Generated columns can't be written, and `GENERATED ALWAYS AS IDENTITY` refuses updates. */
export const isEditableColumn = (column: ColumnInfo) =>
  !column.generated && column.identity !== "always";

/** Number types are trimmed (Postgres ignores the spaces); everything else is kept exactly. */
export function normalize(kind: EditorKind, text: string): string {
  return kind === "integer" || kind === "decimal" ? text.trim() : text;
}
