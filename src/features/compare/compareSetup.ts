/**
 * Setting up a data compare (ANG-113): can these two tables be compared, on which key and
 * columns, and what is kept in the Compare tab. Pure; only type imports from aliases
 * (unit-tested in Node).
 */
import type { ObjectKind } from "../../bindings.ts";
import { checkFragment } from "../diagram/edit/diagramEdits.ts";
import { typesCompatible } from "../diagram/edit/foreignKeyDraft.ts";

/** The parts of a table's structure the check reads (a `TableStructure` has them all). */
export interface CompareTable {
  schema: string;
  name: string;
  kind: ObjectKind;
  columns: readonly { name: string; typeName: string }[];
  constraints: readonly { kind: string; columns: readonly string[] }[];
}

/** One column that both tables have. */
export interface SharedColumn {
  name: string;
  sourceType: string;
  targetType: string;
  /** Not the same type name: its values are compared as text. */
  differs: boolean;
}

export interface CompareCheck {
  /** Why the two can't be compared; empty when they can. */
  problems: string[];
  /** The primary key, in the source's order. Empty when there are problems with it. */
  key: string[];
  /** Columns both have, key columns included, in the source's order. */
  shared: SharedColumn[];
  onlySource: string[];
  onlyTarget: string[];
}

const COMPARABLE: readonly ObjectKind[] = ["table", "partitionedTable"];

const primaryKey = (t: CompareTable): string[] | null =>
  t.constraints.find((c) => c.kind === "primaryKey")?.columns.slice() ?? null;

const label = (t: CompareTable) => `${t.schema}.${t.name}`;

/**
 * Whether the rows of `source` can be matched with the rows of `target`: rows are matched by
 * primary key, so both need the same one, with comparable types (the rows are read in key
 * order on both sides and merged).
 */
export function checkCompare(source: CompareTable, target: CompareTable): CompareCheck {
  const problems: string[] = [];
  for (const t of [source, target]) {
    if (!COMPARABLE.includes(t.kind)) {
      problems.push(`${label(t)} is not a table: only the rows of tables can be compared.`);
    }
  }

  const sourceKey = COMPARABLE.includes(source.kind) ? primaryKey(source) : null;
  const targetKey = COMPARABLE.includes(target.kind) ? primaryKey(target) : null;
  for (const [t, key] of [
    [source, sourceKey],
    [target, targetKey],
  ] as const) {
    if (COMPARABLE.includes(t.kind) && key === null) {
      problems.push(
        `${label(t)} has no primary key: without one its rows can't be matched with the other table's.`,
      );
    }
  }

  let key: string[] = [];
  if (sourceKey && targetKey) {
    const same =
      sourceKey.length === targetKey.length && sourceKey.every((c) => targetKey.includes(c));
    if (!same) {
      problems.push(
        `The primary keys differ: ${source.name} (${sourceKey.join(", ")}) and ${target.name} (${targetKey.join(", ")}).`,
      );
    } else {
      key = sourceKey;
    }
  }

  const targetColumns = new Map(target.columns.map((c) => [c.name, c.typeName]));
  const sourceNames = new Set(source.columns.map((c) => c.name));
  const shared: SharedColumn[] = [];
  const onlySource: string[] = [];
  for (const c of source.columns) {
    const other = targetColumns.get(c.name);
    if (other === undefined) onlySource.push(c.name);
    else {
      shared.push({
        name: c.name,
        sourceType: c.typeName,
        targetType: other,
        differs: c.typeName !== other,
      });
    }
  }
  const onlyTarget = target.columns.filter((c) => !sourceNames.has(c.name)).map((c) => c.name);

  // The rows are read in key order on both sides and merged: a key that sorts differently on
  // the two sides would pair the wrong rows.
  for (const name of key) {
    const c = shared.find((s) => s.name === name);
    if (c && !typesCompatible(c.sourceType, c.targetType)) {
      problems.push(
        `The key column ${name} is ${c.sourceType} in ${source.name} but ${c.targetType} in ${target.name}: the rows can't be matched by it.`,
      );
    }
  }

  return { problems, key, shared, onlySource, onlyTarget };
}

/** The columns to compare unless the person picks: every shared column that is not the key. */
export const defaultColumns = (check: CompareCheck): string[] =>
  check.shared.filter((c) => !check.key.includes(c.name)).map((c) => c.name);

/** Why the filter can't be used, or `null` (empty is fine: no filter). */
export function checkFilter(text: string): string | null {
  if (text.trim() === "") return null;
  return checkFragment(text, "The filter");
}

/** What a Compare tab is about, as kept with the workspace. */
export interface CompareSpec {
  /** In the connection whose workspace the tab belongs to. */
  source: {
    schema: string;
    table: string;
    /** For the title. Tabs that were kept by an older version don't have it. */
    connectionName?: string;
  };
  target: {
    connectionId: string;
    /** For showing, if that connection is not open when the tab is. */
    connectionName: string;
    schema: string;
    table: string;
  };
  /** The primary key columns the rows are matched by. */
  key: string[];
  /** The other columns whose values are compared. */
  columns: string[];
  /** `WHERE` condition applied to both sides; empty for none. */
  where: string;
}

/** What the tab's title says. */
export function compareTitle({ source, target }: CompareSpec): string {
  const here = source.connectionName;
  const there = target.connectionName;
  if (!here) {
    return source.table === target.table
      ? `Compare ${source.table}`
      : `Compare ${source.table} with ${target.table}`;
  }
  if (here !== there) {
    return source.table === target.table
      ? `${source.table}: ${here}, ${there}`
      : `${source.table} in ${here}, ${target.table} in ${there}`;
  }
  return source.table === target.table
    ? `${source.schema}.${source.table}, ${target.schema}.${target.table}: ${here}`
    : `${source.table}, ${target.table}: ${here}`;
}

/** The spec for a check that passed, with the columns and filter the person chose. */
export function buildSpec(
  check: CompareCheck,
  pick: {
    source: CompareSpec["source"];
    target: CompareSpec["target"];
    columns: readonly string[];
    where: string;
  },
): CompareSpec | { error: string } {
  if (check.problems.length > 0) return { error: check.problems[0] ?? "These can't be compared." };
  const filter = checkFilter(pick.where);
  if (filter !== null) return { error: filter };
  const allowed = new Set(defaultColumns(check));
  const columns = pick.columns.filter((c) => allowed.has(c));
  return {
    source: pick.source,
    target: pick.target,
    key: check.key,
    columns,
    where: pick.where.trim(),
  };
}

/** A table as picked: where it is and what it is called. */
export interface Picked {
  connectionId: string;
  schema: string;
  table: string;
}

/** Why this pair can't be compared whatever their structure, or `null`. */
export function checkPick(source: Picked, target: Picked | null): string | null {
  if (!target) return "Pick the table to compare with.";
  if (
    source.connectionId === target.connectionId &&
    source.schema === target.schema &&
    source.table === target.table
  ) {
    return "That is the same table: pick another one, or one in another connection.";
  }
  return null;
}
