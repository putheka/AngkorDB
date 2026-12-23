/**
 * The small pure parts of diagram edit mode (ANG-110): where the cards of an edited diagram start,
 * names for new things, and how the column form turns into changes. Only type imports from
 * aliases (unit-tested in Node).
 */
import type { DiagramChange, Marks, NewColumn } from "./diagramEdits.ts";
import { cardId, type Card, type Point } from "../layout.ts";

/** Type names offered while typing a column's type. */
export const PG_TYPES: readonly string[] = [
  "bigint",
  "integer",
  "smallint",
  "text",
  "varchar(255)",
  "boolean",
  "numeric(12,2)",
  "real",
  "double precision",
  "date",
  "time",
  "timestamp",
  "timestamptz",
  "interval",
  "uuid",
  "json",
  "jsonb",
  "bytea",
  "inet",
  "text[]",
];

/** `new_table`, then `new_table_2`, `new_table_3`…: the first name not in `taken`. */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base}_${n}`;
    if (!used.has(name)) return name;
  }
}

const GAP = 48;

/**
 * Where each card of the edited diagram starts. In order of preference: where it already is on
 * the canvas, where the person left it (kept), where it was placed (a new table), where the
 * automatic layout put it. A renamed table keeps the place of the name it had. A card with none
 * of these goes in a row below everything else.
 */
export function startPositions(
  cards: readonly Card[],
  context: {
    marks: Marks;
    /** Cards on the canvas now, by id. */
    existing: ReadonlyMap<string, Point>;
    kept: Readonly<Record<string, Point>>;
    /** New tables, by name. */
    placed: Readonly<Record<string, Point>>;
    automatic: ReadonlyMap<string, Point>;
  },
): Map<string, Point> {
  const result = new Map<string, Point>();
  const lost: Card[] = [];
  for (const card of cards) {
    const from = card.kind === null ? undefined : context.marks.tables[card.name]?.renamedFrom;
    const oldId = from ? cardId(card.schema, from) : null;
    const at =
      context.existing.get(card.id) ??
      (oldId ? context.existing.get(oldId) : undefined) ??
      context.kept[card.id] ??
      (oldId ? context.kept[oldId] : undefined) ??
      context.placed[card.name] ??
      context.automatic.get(card.id) ??
      (oldId ? context.automatic.get(oldId) : undefined);
    if (at) result.set(card.id, at);
    else lost.push(card);
  }
  let bottom = 0;
  for (const card of cards) {
    const at = result.get(card.id);
    if (at) bottom = Math.max(bottom, at.y + card.height);
  }
  lost.forEach((card, i) => result.set(card.id, { x: i * (card.width + GAP), y: bottom + GAP }));
  return result;
}

/**
 * What to keep when cards were moved on the canvas of an edited diagram: ids of renamed tables
 * are turned back into the id they have in the database (that is what the saved places are
 * under), and tables that don't exist yet are left out.
 */
export function baseIdsOf(
  now: ReadonlyMap<string, Point>,
  cards: readonly Card[],
  marks: Marks,
): Map<string, Point> {
  const out = new Map<string, Point>();
  for (const card of cards) {
    const at = now.get(card.id);
    const mark = marks.tables[card.name];
    if (!at || card.kind === null || mark?.state === "new") continue;
    out.set(mark?.renamedFrom ? cardId(card.schema, mark.renamedFrom) : card.id, at);
  }
  return out;
}

// ---- the column form -------------------------------------------------------------------------

export interface ColumnForm {
  name: string;
  typeName: string;
  nullable: boolean;
  /** Empty: none (a new column) or unchanged (an existing one). */
  defaultValue: string;
  /** For a type change; empty: no `USING`. */
  using: string;
  primaryKey: boolean;
}

export const blankColumnForm = (name = ""): ColumnForm => ({
  name,
  typeName: "text",
  nullable: true,
  defaultValue: "",
  using: "",
  primaryKey: false,
});

export function newColumnOf(form: ColumnForm): NewColumn {
  return {
    name: form.name.trim(),
    typeName: form.typeName.trim(),
    nullable: form.nullable,
    defaultValue: form.defaultValue.trim() === "" ? null : form.defaultValue.trim(),
    primaryKey: form.primaryKey,
  };
}

const sameType = (a: string, b: string) =>
  a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/** The changes that take a column from how it is to what the form says; none if it is the same. */
export function changesForEdit(
  schema: string,
  table: string,
  current: { name: string; typeName: string; nullable: boolean },
  form: ColumnForm,
): DiagramChange[] {
  const out: DiagramChange[] = [];
  const typeChanged = !sameType(form.typeName, current.typeName);
  const nullableChanged = form.nullable !== current.nullable;
  const defaultSet = form.defaultValue.trim() !== "";
  if (typeChanged || nullableChanged || defaultSet) {
    out.push({
      kind: "alterColumn",
      schema,
      table,
      column: current.name,
      ...(typeChanged
        ? {
            typeName: form.typeName.trim(),
            using: form.using.trim() === "" ? null : form.using.trim(),
          }
        : {}),
      ...(nullableChanged ? { nullable: form.nullable } : {}),
      ...(defaultSet ? { defaultValue: form.defaultValue.trim() } : {}),
    });
  }
  if (form.name.trim() !== current.name) {
    out.push({ kind: "renameColumn", schema, table, column: current.name, to: form.name.trim() });
  }
  return out;
}
