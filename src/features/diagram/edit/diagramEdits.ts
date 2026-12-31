/**
 * Editing tables in the ER diagram (ANG-109): a list of changes a person made, what the diagram
 * looks like with them applied, and the SQL that makes them real.
 *
 * Every change names things as they are *at that moment* (a column added to a table renamed
 * earlier uses the new table name). The list is replayed on a working copy of the diagram: that
 * gives the diagram to show, the marks for what changed, the problems to fix before anything
 * runs, and the statements. Later changes to a table made in the same list fold into its
 * `CREATE TABLE`; a column added and then dropped leaves nothing behind.
 *
 * The SQL comes in a safe order: renames, new tables, column renames, new columns, column
 * changes, dropped keys, new keys, then dropped columns and dropped tables last. Names are always
 * quoted. Types, defaults and `USING` are the person's own text, so they are checked and, if
 * anything is wrong, **no SQL is produced** (see `Built.ok`).
 *
 * Only type imports: this runs under plain Node in the unit tests.
 */
import type { ObjectKind, RefAction, SchemaDiagram } from "../../../bindings.ts";
import { cutText } from "../../../lib/cutText.ts";

// ---- the changes -----------------------------------------------------------------------------

export interface NewColumn {
  name: string;
  /** As SQL: `bigint`, `numeric(12,2)`, `text[]`. */
  typeName: string;
  nullable: boolean;
  /** A SQL expression: `now()`, `'x'`, `0`. */
  defaultValue: string | null;
  primaryKey: boolean;
}

export type DiagramChange =
  | { kind: "createTable"; schema: string; table: string; columns: NewColumn[] }
  | { kind: "renameTable"; schema: string; table: string; to: string }
  | { kind: "dropTable"; schema: string; table: string }
  | { kind: "addColumn"; schema: string; table: string; column: NewColumn }
  | { kind: "renameColumn"; schema: string; table: string; column: string; to: string }
  | { kind: "dropColumn"; schema: string; table: string; column: string }
  | {
      kind: "alterColumn";
      schema: string;
      table: string;
      column: string;
      /** Missing: not changed. */
      typeName?: string;
      /** `USING` for a type change the server can't cast by itself. */
      using?: string | null;
      nullable?: boolean;
      /** Missing: not changed. `null`: drop the default. */
      defaultValue?: string | null;
    }
  | {
      kind: "addForeignKey";
      schema: string;
      table: string;
      /** `null`: the server names it. */
      name: string | null;
      columns: string[];
      targetSchema: string;
      targetTable: string;
      targetColumns: string[];
      onDelete?: RefAction;
      onUpdate?: RefAction;
    }
  | { kind: "dropForeignKey"; schema: string; table: string; name: string };

export interface Listed {
  id: number;
  change: DiagramChange;
}

export interface EditList {
  items: Listed[];
  next: number;
}

export const EMPTY_EDITS: EditList = { items: [], next: 1 };

export const changesOf = (list: EditList): DiagramChange[] => list.items.map((i) => i.change);

export type Added = { ok: true; list: EditList } | { ok: false; error: string };

/** Add a change, unless it can't be applied to what the diagram has with the list so far. */
export function addChange(diagram: SchemaDiagram, list: EditList, change: DiagramChange): Added {
  const model = load(diagram);
  for (const item of list.items) apply(model, item.change);
  const error = apply(model, change);
  if (error !== null) return { ok: false, error };
  return {
    ok: true,
    list: { items: [...list.items, { id: list.next, change }], next: list.next + 1 },
  };
}

/**
 * The later changes that only make sense with this one (a column added to a table this change
 * created, a rename of a column in a table this change renamed): they go with it on undo.
 */
export function dependentsOf(diagram: SchemaDiagram, list: EditList, id: number): Listed[] {
  const rest = list.items.filter((i) => i.id !== id);
  const { failed } = replay(
    diagram,
    rest.map((i) => i.change),
  );
  const gone = new Set(failed.map((f) => f.index));
  return rest.filter((_, index) => gone.has(index));
}

/** Take a change back, with the changes that depend on it. */
export function undoChange(diagram: SchemaDiagram, list: EditList, id: number): EditList {
  const dependents = new Set(dependentsOf(diagram, list, id).map((i) => i.id));
  return {
    items: list.items.filter((i) => i.id !== id && !dependents.has(i.id)),
    next: list.next,
  };
}

/** `Add column email to users`, for the list of changes. */
export function describeChange(change: DiagramChange): string {
  switch (change.kind) {
    case "createTable":
      return `Create table ${change.table}`;
    case "renameTable":
      return `Rename table ${change.table} to ${change.to}`;
    case "dropTable":
      return `Drop table ${change.table}`;
    case "addColumn":
      return `Add column ${change.column.name} to ${change.table}`;
    case "renameColumn":
      return `Rename column ${change.table}.${change.column} to ${change.to}`;
    case "dropColumn":
      return `Drop column ${change.table}.${change.column}`;
    case "alterColumn": {
      const parts = [
        change.typeName !== undefined ? `type ${change.typeName}` : null,
        change.nullable !== undefined ? (change.nullable ? "allow NULL" : "NOT NULL") : null,
        change.defaultValue !== undefined
          ? change.defaultValue === null
            ? "no default"
            : `default ${change.defaultValue}`
          : null,
      ].filter((p) => p !== null);
      return `Change ${change.table}.${change.column}: ${parts.join(", ") || "nothing"}`;
    }
    case "addForeignKey":
      return `Add foreign key ${change.table} (${change.columns.join(", ")}) → ${change.targetTable} (${change.targetColumns.join(", ")})`;
    case "dropForeignKey":
      return `Drop foreign key ${change.name} on ${change.table}`;
  }
}

// ---- the working copy ------------------------------------------------------------------------

interface WCol {
  name: string;
  /** `null`: added by the list. */
  origName: string | null;
  typeName: string;
  nullable: boolean;
  defaultValue: string | null;
  defaultChanged: boolean;
  using: string | null;
  primaryKey: boolean;
  origType: string | null;
  origNullable: boolean | null;
  /** Unique alone, as the database says (a column added by the list is worked out at the end). */
  origUnique: boolean;
  dropped: boolean;
}

interface WTable {
  schema: string;
  name: string;
  /** `null`: created by the list. */
  origName: string | null;
  kind: ObjectKind;
  columns: WCol[];
  dropped: boolean;
}

interface WFk {
  name: string | null;
  origName: string | null;
  /** The table the key is on; `null` when it is in another schema (not editable here). */
  owner: WTable | null;
  ownerSchema: string;
  ownerTable: string;
  columns: string[];
  targetSchema: string;
  targetTable: string;
  targetColumns: string[];
  onDelete: RefAction;
  onUpdate: RefAction;
  /** Gone, and no statement needed: its table or column went. */
  dropped: boolean;
  implicit: boolean;
}

interface Model {
  schema: string;
  tables: WTable[];
  fks: WFk[];
  truncated: boolean;
}

const norm = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

export const defaultForeignKeyName = (table: string, columns: readonly string[]) =>
  `${table}_${columns.join("_")}_fkey`;

const fkName = (fk: WFk) => fk.name ?? defaultForeignKeyName(fk.ownerTable, fk.columns);

function load(diagram: SchemaDiagram): Model {
  const tables = diagram.tables.map((t): WTable => ({
    schema: diagram.schema,
    name: t.name,
    origName: t.name,
    kind: t.kind,
    dropped: false,
    columns: t.columns.map((c) => ({
      name: c.name,
      origName: c.name,
      typeName: c.typeName,
      nullable: c.nullable,
      defaultValue: null,
      defaultChanged: false,
      using: null,
      primaryKey: c.primaryKey,
      origType: c.typeName,
      origNullable: c.nullable,
      origUnique: c.unique,
      dropped: false,
    })),
  }));
  const fks = diagram.foreignKeys.map((k): WFk => ({
    name: k.name,
    origName: k.name,
    owner: k.schema === diagram.schema ? (tables.find((t) => t.name === k.table) ?? null) : null,
    ownerSchema: k.schema,
    ownerTable: k.table,
    columns: [...k.columns],
    targetSchema: k.targetSchema,
    targetTable: k.targetTable,
    targetColumns: [...k.targetColumns],
    onDelete: "noAction",
    onUpdate: "noAction",
    dropped: false,
    implicit: false,
  }));
  return { schema: diagram.schema, tables, fks, truncated: diagram.truncated };
}

const findTable = (model: Model, schema: string, name: string): WTable | undefined =>
  schema === model.schema ? model.tables.find((t) => !t.dropped && t.name === name) : undefined;

const findColumn = (table: WTable, name: string): WCol | undefined =>
  table.columns.find((c) => !c.dropped && c.name === name);

const liveFks = (model: Model) => model.fks.filter((k) => !k.dropped);

function fromNew(column: NewColumn): WCol {
  return {
    name: column.name,
    origName: null,
    typeName: column.typeName,
    nullable: column.primaryKey ? false : column.nullable,
    defaultValue: column.defaultValue,
    defaultChanged: column.defaultValue !== null,
    using: null,
    primaryKey: column.primaryKey,
    origType: null,
    origNullable: null,
    origUnique: false,
    dropped: false,
  };
}

/**
 * Keys that go with a dropped table or column: the server drops them itself, so a key from the
 * database is only marked, and one this list added is forgotten.
 */
function dropKeys(model: Model, goes: (fk: WFk) => boolean): void {
  for (const fk of liveFks(model)) {
    if (!goes(fk)) continue;
    if (fk.origName === null) model.fks.splice(model.fks.indexOf(fk), 1);
    else fk.dropped = fk.implicit = true;
  }
}

/** Why a change can't be applied to what is there, or `null` once it has been. */
function apply(model: Model, change: DiagramChange): string | null {
  if (change.kind === "createTable") {
    if (change.schema !== model.schema) return `${change.schema} is not the schema shown.`;
    if (findTable(model, change.schema, change.table)) {
      return `${change.table} already exists.`;
    }
    model.tables.push({
      schema: change.schema,
      name: change.table,
      origName: null,
      kind: "table",
      dropped: false,
      columns: change.columns.map(fromNew),
    });
    return null;
  }

  const table = findTable(model, change.schema, change.table);
  if (!table) return `There is no table ${change.table}.`;
  if (table.kind !== "table" && table.kind !== "partitionedTable") {
    return `${change.table} is not a table, so it can't be changed here.`;
  }

  switch (change.kind) {
    case "renameTable": {
      if (findTable(model, change.schema, change.to)) return `${change.to} already exists.`;
      for (const fk of model.fks) {
        if (fk.owner === table) fk.ownerTable = change.to;
        if (fk.targetSchema === table.schema && fk.targetTable === table.name) {
          fk.targetTable = change.to;
        }
      }
      table.name = change.to;
      return null;
    }
    case "dropTable": {
      dropKeys(model, (fk) => fk.owner === table);
      if (table.origName === null) model.tables.splice(model.tables.indexOf(table), 1);
      else table.dropped = true;
      return null;
    }
    case "addColumn": {
      if (findColumn(table, change.column.name)) {
        return `${change.table} already has a column ${change.column.name}.`;
      }
      table.columns.push(fromNew(change.column));
      return null;
    }
    case "renameColumn": {
      const column = findColumn(table, change.column);
      if (!column) return `${change.table} has no column ${change.column}.`;
      if (findColumn(table, change.to)) return `${change.table} already has a column ${change.to}.`;
      for (const fk of model.fks) {
        if (fk.owner === table)
          fk.columns = fk.columns.map((c) => (c === column.name ? change.to : c));
        if (fk.targetSchema === table.schema && fk.targetTable === table.name) {
          fk.targetColumns = fk.targetColumns.map((c) => (c === column.name ? change.to : c));
        }
      }
      column.name = change.to;
      return null;
    }
    case "dropColumn": {
      const column = findColumn(table, change.column);
      if (!column) return `${change.table} has no column ${change.column}.`;
      dropKeys(model, (fk) => fk.owner === table && fk.columns.includes(column.name));
      if (column.origName === null) table.columns.splice(table.columns.indexOf(column), 1);
      else column.dropped = true;
      return null;
    }
    case "alterColumn": {
      const column = findColumn(table, change.column);
      if (!column) return `${change.table} has no column ${change.column}.`;
      if (change.typeName !== undefined) column.typeName = change.typeName;
      if (change.using !== undefined) column.using = change.using;
      if (change.nullable !== undefined) column.nullable = change.nullable;
      if (change.defaultValue !== undefined) {
        column.defaultValue = change.defaultValue;
        column.defaultChanged = true;
      }
      return null;
    }
    case "addForeignKey": {
      if (change.columns.length === 0) return "A foreign key needs at least one column.";
      if (change.columns.length !== change.targetColumns.length) {
        return "A foreign key needs as many referenced columns as it has columns.";
      }
      for (const name of change.columns) {
        if (!findColumn(table, name)) return `${change.table} has no column ${name}.`;
      }
      const target = findTable(model, change.targetSchema, change.targetTable);
      if (change.targetSchema === model.schema) {
        if (!target) return `There is no table ${change.targetTable}.`;
        for (const name of change.targetColumns) {
          if (!findColumn(target, name)) return `${change.targetTable} has no column ${name}.`;
        }
      }
      const wanted = change.name ?? defaultForeignKeyName(table.name, change.columns);
      if (liveFks(model).some((k) => k.owner === table && fkName(k) === wanted)) {
        return `${change.table} already has a foreign key ${wanted}.`;
      }
      model.fks.push({
        name: change.name,
        origName: null,
        owner: table,
        ownerSchema: table.schema,
        ownerTable: table.name,
        columns: [...change.columns],
        targetSchema: change.targetSchema,
        targetTable: change.targetTable,
        targetColumns: [...change.targetColumns],
        onDelete: change.onDelete ?? "noAction",
        onUpdate: change.onUpdate ?? "noAction",
        dropped: false,
        implicit: false,
      });
      return null;
    }
    case "dropForeignKey": {
      const fk = liveFks(model).find((k) => k.owner === table && fkName(k) === change.name);
      if (!fk) return `${change.table} has no foreign key ${change.name}.`;
      if (fk.origName === null) model.fks.splice(model.fks.indexOf(fk), 1);
      else fk.dropped = true;
      return null;
    }
  }
}

function replay(
  diagram: SchemaDiagram,
  changes: readonly DiagramChange[],
): { model: Model; failed: { index: number; message: string }[] } {
  const model = load(diagram);
  const failed: { index: number; message: string }[] = [];
  changes.forEach((change, index) => {
    const message = apply(model, change);
    if (message !== null) failed.push({ index, message });
  });
  return { model, failed };
}

// ---- what the diagram shows ------------------------------------------------------------------

export type MarkState = "new" | "changed" | "dropped" | "unchanged";

export interface TableMark {
  state: MarkState;
  /** The name it had in the database, when it was renamed. */
  renamedFrom: string | null;
}

export interface ColumnMark {
  state: MarkState;
  renamedFrom: string | null;
  /** The type it had in the database, when it changed. */
  typeFrom: string | null;
}

export interface Marks {
  /** By table name (the new name, for a renamed table). */
  tables: Record<string, TableMark>;
  /** By `columnKey(table, column)`. */
  columns: Record<string, ColumnMark>;
  /** By `foreignKeyKey(table, name)`; keys that did not change are missing. */
  foreignKeys: Record<string, "new" | "dropped">;
}

export const columnKey = (table: string, column: string) => `${table}.${column}`;
export const foreignKeyKey = (table: string, name: string) => `${table}.${name}`;

const sameType = (a: string | null, b: string) => a !== null && norm(a) === norm(b);

function columnMark(column: WCol): ColumnMark {
  const renamedFrom =
    column.origName !== null && column.origName !== column.name ? column.origName : null;
  if (column.origName === null) return { state: "new", renamedFrom: null, typeFrom: null };
  const typeChanged = !sameType(column.origType, column.typeName);
  const changed =
    typeChanged || column.nullable !== column.origNullable || column.defaultChanged || renamedFrom;
  return {
    state: column.dropped ? "dropped" : changed ? "changed" : "unchanged",
    renamedFrom,
    typeFrom: typeChanged ? column.origType : null,
  };
}

/**
 * The diagram with the changes applied, and what to mark on it. Dropped tables, columns and keys
 * stay in the result (marked `dropped`) so the cards can show what is going away. A change that
 * can't be applied is skipped and reported in `failed`.
 */
export function applyChanges(
  diagram: SchemaDiagram,
  changes: readonly DiagramChange[],
): { diagram: SchemaDiagram; marks: Marks; failed: { index: number; message: string }[] } {
  const { model, failed } = replay(diagram, changes);
  const marks: Marks = { tables: {}, columns: {}, foreignKeys: {} };

  for (const fk of model.fks) {
    if (fk.owner === null) continue;
    if (fk.origName === null) marks.foreignKeys[foreignKeyKey(fk.ownerTable, fkName(fk))] = "new";
    else if (fk.dropped) marks.foreignKeys[foreignKeyKey(fk.ownerTable, fkName(fk))] = "dropped";
  }

  const tables = model.tables.map((t) => {
    let touched = t.origName !== null && t.origName !== t.name;
    for (const c of t.columns) {
      const mark = columnMark(c);
      marks.columns[columnKey(t.name, c.name)] = mark;
      if (mark.state !== "unchanged") touched = true;
    }
    for (const key of Object.keys(marks.foreignKeys)) {
      if (key.startsWith(`${t.name}.`)) touched = true;
    }
    marks.tables[t.name] = {
      state:
        t.origName === null ? "new" : t.dropped ? "dropped" : touched ? "changed" : "unchanged",
      renamedFrom: t.origName !== null && t.origName !== t.name ? t.origName : null,
    };
    return {
      name: t.name,
      kind: t.kind,
      columns: t.columns.map((c) => ({
        name: c.name,
        typeName: c.typeName,
        nullable: c.nullable,
        primaryKey: c.primaryKey,
        // A new column is unique alone when it is the whole primary key.
        unique:
          c.origName !== null
            ? c.origUnique
            : c.primaryKey && t.columns.filter((x) => !x.dropped && x.primaryKey).length === 1,
      })),
    };
  });

  return {
    diagram: {
      schema: model.schema,
      tables,
      foreignKeys: model.fks.map((fk) => ({
        name: fkName(fk),
        schema: fk.ownerSchema,
        table: fk.ownerTable,
        columns: fk.columns,
        targetSchema: fk.targetSchema,
        targetTable: fk.targetTable,
        targetColumns: fk.targetColumns,
      })),
      truncated: model.truncated,
    },
    marks,
    failed,
  };
}

// ---- checks ----------------------------------------------------------------------------------

/** The server's limit for any name. */
const NAME_BYTES = 63;

function checkName(what: string, name: string): string | null {
  if (name.trim() === "") return `Give the ${what} a name.`;
  if (new TextEncoder().encode(name).length > NAME_BYTES) {
    return `The ${what} name "${cutText(name, 20)}" is longer than ${NAME_BYTES} bytes: PostgreSQL would cut it.`;
  }
  return null;
}

/** The same rule as the backend's `check_fragment`: no `;`, no comments, no open quote. */
export function checkFragment(text: string, what: string): string | null {
  const chars = [...text];
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (c === "'" || c === '"') {
      const escapes =
        c === "'" &&
        i > 0 &&
        (chars[i - 1] === "e" || chars[i - 1] === "E") &&
        (i < 2 || !/[\p{L}\p{N}_]/u.test(chars[i - 2] ?? ""));
      i += 1;
      for (;;) {
        const d = chars[i];
        if (d === undefined) return `${what}: a quote is never closed.`;
        if (d === "\\" && escapes) i += 2;
        else if (d === c) {
          if (chars[i + 1] === c) i += 2;
          else {
            i += 1;
            break;
          }
        } else i += 1;
      }
    } else if (c === ";") return `${what}: it can't contain a ";".`;
    else if (c === "-" && chars[i + 1] === "-") return `${what}: it can't contain a "--" comment.`;
    else if (c === "/" && chars[i + 1] === "*")
      return `${what}: it can't contain a "/* */" comment.`;
    else i += 1;
  }
  return null;
}

/** A type as the person writes it: `numeric(10, 2)`, `timestamp with time zone`, `int[]`. */
function checkType(text: string): string | null {
  if (text.trim() === "") return "Give the column a type.";
  if (!/^[\p{L}\p{N}_$".,()[\] ]+$/u.test(text)) {
    return `"${text}" is not a type name: it can have letters, digits, spaces and _ $ " . , ( ) [ ].`;
  }
  return checkFragment(text, "The type");
}

function checkExpression(text: string, what: string): string | null {
  if (text.trim() === "") return `${what} is empty.`;
  return checkFragment(text, what);
}

/** Everything wrong with the diagram as it would be, so nothing is sent until it is fixed. */
function problemsOf(model: Model): string[] {
  const out: string[] = [];
  const add = (message: string | null) => {
    if (message !== null && !out.includes(message)) out.push(message);
  };
  const live = model.tables.filter((t) => !t.dropped);
  const dbNameTaken = (table: WTable, name: string) =>
    model.tables.some((t) => t !== table && t.dropped && t.origName === name);

  for (const table of live) {
    add(checkName("table", table.name));
    if (table.origName === null || table.origName !== table.name) {
      if (dbNameTaken(table, table.name)) {
        add(`The name ${table.name} is still used by a table that is dropped: use another name.`);
      }
    }
    const columns = table.columns.filter((c) => !c.dropped);
    if (table.origName === null && columns.length === 0) {
      add(`${table.name} has no columns.`);
    }
    const pks = columns.filter((c) => c.primaryKey);
    for (const column of columns) {
      add(checkName("column", column.name));
      const isNew = column.origName === null;
      if (isNew || column.origName !== column.name) {
        if (table.columns.some((c) => c.dropped && c.origName === column.name)) {
          add(`${table.name}.${column.name} is dropped and its name used again: use another name.`);
        }
      }
      if (isNew || !sameType(column.origType, column.typeName)) {
        const typeProblem = checkType(column.typeName);
        add(typeProblem === null ? null : `${table.name}.${column.name}: ${typeProblem}`);
      }
      if (column.defaultChanged && column.defaultValue !== null) {
        add(checkExpression(column.defaultValue, `The default of ${table.name}.${column.name}`));
      }
      if (column.using !== null && !isNew && !sameType(column.origType, column.typeName)) {
        add(checkExpression(column.using, `USING for ${table.name}.${column.name}`));
      }
      if (isNew && table.origName !== null && column.primaryKey && pks.length > 1) {
        add(`${table.name} already has a primary key: a new column can't be one too.`);
      }
    }
  }

  for (const fk of model.fks) {
    if (fk.dropped || fk.owner === null) continue;
    const from = `${fk.ownerTable} (${fk.columns.join(", ")})`;
    if (fk.name !== null) add(checkName("foreign key", fk.name));
    if (fk.targetSchema !== model.schema) continue;
    const target = model.tables.find((t) => t.name === fk.targetTable);
    if (!target || target.dropped) {
      add(`${from} points at ${fk.targetTable}, which is dropped: drop the foreign key too.`);
      continue;
    }
    for (const name of fk.targetColumns) {
      if (!target.columns.some((c) => !c.dropped && c.name === name)) {
        add(
          `${from} points at ${fk.targetTable}.${name}, which is dropped: drop the foreign key too.`,
        );
      }
    }
  }
  for (const fk of model.fks) {
    // A key from another schema into a table that is going away.
    if (fk.dropped || fk.owner !== null || fk.targetSchema !== model.schema) continue;
    const target = model.tables.find((t) => t.name === fk.targetTable);
    const columnsLeft = target?.columns.filter((c) => !c.dropped).map((c) => c.name) ?? [];
    if (!target || target.dropped || fk.targetColumns.some((c) => !columnsLeft.includes(c))) {
      add(
        `${fk.ownerSchema}.${fk.ownerTable} still points at ${fk.targetTable}: drop that foreign key first.`,
      );
    }
  }
  return out;
}

/** Things that will work but that the person should know before they run. */
function warningsOf(model: Model): string[] {
  const out: string[] = [];
  for (const table of model.tables) {
    if (table.origName !== null && table.dropped) {
      out.push(`Dropping ${table.origName} deletes the table and all its rows.`);
      continue;
    }
    for (const column of table.columns) {
      if (table.origName === null) continue;
      const name = `${table.name}.${column.name}`;
      if (column.origName !== null && column.dropped) {
        out.push(`Dropping ${table.name}.${column.origName} deletes its data.`);
      } else if (column.origName === null && !column.nullable && column.defaultValue === null) {
        out.push(`${name} is NOT NULL with no default: adding it fails if ${table.name} has rows.`);
      } else if (column.origName !== null && column.origNullable && !column.nullable) {
        out.push(`${name} becomes NOT NULL: it fails if any row has NULL there.`);
      }
      if (
        column.origName !== null &&
        !column.dropped &&
        !sameType(column.origType, column.typeName)
      ) {
        out.push(
          column.using === null || column.using.trim() === ""
            ? `${name} changes type with no USING: it fails if the values can't be cast.`
            : `${name} changes type: PostgreSQL rewrites the table.`,
        );
      }
    }
  }
  return out;
}

// ---- the SQL ---------------------------------------------------------------------------------

export type Stage =
  "rename" | "create" | "dropKey" | "addColumn" | "alter" | "addKey" | "dropColumn" | "dropTable";

export interface Statement {
  stage: Stage;
  sql: string;
  /** Throws data away. */
  destructive: boolean;
}

export interface Built {
  /** `false` while there are problems: then `statements` is empty. */
  ok: boolean;
  problems: string[];
  warnings: string[];
  statements: Statement[];
  /** The statements as text, one after the other. */
  sql: string;
}

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
const rel = (schema: string, table: string) => `${q(schema)}.${q(table)}`;

const ACTION_SQL: Record<RefAction, string> = {
  noAction: "NO ACTION",
  restrict: "RESTRICT",
  cascade: "CASCADE",
  setNull: "SET NULL",
  setDefault: "SET DEFAULT",
};

/**
 * Renames in an order that never hits a name still in use (`a→b` before `b→c`), parking one name
 * aside when they swap.
 */
function orderRenames(pairs: { from: string; to: string }[]): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  const pending = pairs.map((p) => ({ ...p }));
  let parked = 0;
  while (pending.length > 0) {
    const free = pending.findIndex((p) => !pending.some((o) => o !== p && o.from === p.to));
    const next = free >= 0 ? pending[free] : undefined;
    if (next !== undefined) {
      out.push(next);
      pending.splice(free, 1);
    } else {
      const p = pending[0];
      if (p === undefined) break;
      parked += 1;
      const temp = `${p.from}_parked_${parked}`;
      out.push({ from: p.from, to: temp });
      p.from = temp;
    }
  }
  return out;
}

function columnSql(column: WCol, withKey: boolean): string {
  let sql = `${q(column.name)} ${column.typeName.trim()}`;
  if (column.defaultValue !== null) sql += ` DEFAULT ${column.defaultValue.trim()}`;
  if (!column.nullable) sql += " NOT NULL";
  if (withKey && column.primaryKey) sql += " PRIMARY KEY";
  return sql;
}

/**
 * The SQL for the changes, in a safe order: renames, new tables, dropped keys, new columns,
 * column changes, new keys, then dropped columns and dropped tables. Every name is quoted. When
 * anything is wrong (`problems`), no SQL is produced at all.
 */
export function buildSql(diagram: SchemaDiagram, changes: readonly DiagramChange[]): Built {
  const { model, failed } = replay(diagram, changes);
  const problems = [...failed.map((f) => f.message), ...problemsOf(model)];
  const warnings = warningsOf(model);
  if (problems.length > 0) return { ok: false, problems, warnings, statements: [], sql: "" };

  const statements: Statement[] = [];
  const push = (stage: Stage, sql: string, destructive = false) =>
    statements.push({ stage, sql: `${sql};`, destructive });
  const schema = model.schema;
  const kept = model.tables.filter((t) => !t.dropped);
  const existing = kept.filter((t) => t.origName !== null);
  const cols = (t: WTable) => t.columns.filter((c) => !c.dropped);

  for (const r of orderRenames(
    existing
      .filter((t) => t.origName !== t.name)
      .map((t) => ({ from: t.origName as string, to: t.name })),
  )) {
    push("rename", `ALTER TABLE ${rel(schema, r.from)} RENAME TO ${q(r.to)}`);
  }
  for (const table of existing) {
    const pairs = cols(table)
      .filter((c) => c.origName !== null && c.origName !== c.name)
      .map((c) => ({ from: c.origName as string, to: c.name }));
    for (const r of orderRenames(pairs)) {
      push(
        "rename",
        `ALTER TABLE ${rel(schema, table.name)} RENAME COLUMN ${q(r.from)} TO ${q(r.to)}`,
      );
    }
  }

  for (const table of kept.filter((t) => t.origName === null)) {
    const columns = cols(table);
    const lines = columns.map((c) => `  ${columnSql(c, false)}`);
    const pk = columns.filter((c) => c.primaryKey).map((c) => q(c.name));
    if (pk.length > 0) lines.push(`  PRIMARY KEY (${pk.join(", ")})`);
    push("create", `CREATE TABLE ${rel(schema, table.name)} (\n${lines.join(",\n")}\n)`);
  }

  for (const fk of model.fks) {
    if (fk.origName === null || !fk.dropped || fk.implicit || fk.owner === null) continue;
    if (fk.owner.dropped) continue;
    push("dropKey", `ALTER TABLE ${rel(schema, fk.owner.name)} DROP CONSTRAINT ${q(fkName(fk))}`);
  }

  for (const table of existing) {
    for (const column of cols(table).filter((c) => c.origName === null)) {
      push(
        "addColumn",
        `ALTER TABLE ${rel(schema, table.name)} ADD COLUMN ${columnSql(column, true)}`,
      );
    }
  }

  for (const table of existing) {
    for (const column of cols(table).filter((c) => c.origName !== null)) {
      const on = `ALTER TABLE ${rel(schema, table.name)} ALTER COLUMN ${q(column.name)}`;
      if (!sameType(column.origType, column.typeName)) {
        const using =
          column.using !== null && column.using.trim() !== ""
            ? ` USING ${column.using.trim()}`
            : "";
        push("alter", `${on} TYPE ${column.typeName.trim()}${using}`);
      }
      if (column.defaultChanged) {
        push(
          "alter",
          column.defaultValue === null
            ? `${on} DROP DEFAULT`
            : `${on} SET DEFAULT ${column.defaultValue.trim()}`,
        );
      }
      if (column.nullable !== column.origNullable) {
        push("alter", `${on} ${column.nullable ? "DROP" : "SET"} NOT NULL`);
      }
    }
  }

  for (const fk of model.fks) {
    if (fk.origName !== null || fk.dropped || fk.owner === null) continue;
    let sql = `ALTER TABLE ${rel(schema, fk.owner.name)} ADD`;
    if (fk.name !== null) sql += ` CONSTRAINT ${q(fk.name)}`;
    sql += ` FOREIGN KEY (${fk.columns.map(q).join(", ")}) REFERENCES ${rel(fk.targetSchema, fk.targetTable)} (${fk.targetColumns.map(q).join(", ")})`;
    if (fk.onDelete !== "noAction") sql += ` ON DELETE ${ACTION_SQL[fk.onDelete]}`;
    if (fk.onUpdate !== "noAction") sql += ` ON UPDATE ${ACTION_SQL[fk.onUpdate]}`;
    push("addKey", sql);
  }

  for (const table of existing) {
    for (const column of table.columns.filter((c) => c.dropped && c.origName !== null)) {
      push(
        "dropColumn",
        `ALTER TABLE ${rel(schema, table.name)} DROP COLUMN ${q(column.origName as string)}`,
        true,
      );
    }
  }
  for (const table of model.tables.filter((t) => t.dropped && t.origName !== null)) {
    push("dropTable", `DROP TABLE ${rel(schema, table.origName as string)}`, true);
  }

  return {
    ok: true,
    problems: [],
    warnings,
    statements,
    sql: statements.map((s) => s.sql).join("\n"),
  };
}
