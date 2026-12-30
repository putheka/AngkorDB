/** Which indexes and checks use a column, for the marks beside it. Pure (unit-tested in Node). */
import type { TableStructure } from "../../bindings.ts";

export interface ColumnUses {
  /** It alone is unique. */
  unique: boolean;
  /** One line for each index it is in: "orders_user_idx, column 2 of 3". */
  indexes: string[];
  /** One line for each check or exclusion on it. */
  checks: string[];
}

/** `"Order Id"` as the server prints it is the column `Order Id`. */
const unquote = (name: string) =>
  /^".*"$/s.test(name) ? name.slice(1, -1).replaceAll('""', '"') : name;

/** The primary key and foreign keys have their own marks, so they are left out here. */
export function columnUses(
  structure: Pick<TableStructure, "columns" | "indexes" | "constraints">,
): Map<string, ColumnUses> {
  const uses = new Map<string, ColumnUses>(
    structure.columns.map((c) => [c.name, { unique: false, indexes: [], checks: [] }]),
  );
  for (const index of structure.indexes) {
    if (index.primary) continue;
    index.columns.forEach((column, at) => {
      const found = uses.get(unquote(column));
      if (!found) return; // an expression
      const several = index.columns.length > 1;
      if (index.unique && !index.partial && !several) found.unique = true;
      const place = several ? `, column ${at + 1} of ${index.columns.length}` : "";
      found.indexes.push(`${index.name}${place}${index.partial ? ", some rows only" : ""}`);
    });
  }
  for (const constraint of structure.constraints) {
    if (constraint.kind !== "check" && constraint.kind !== "exclusion") continue;
    for (const column of constraint.columns) {
      uses.get(column)?.checks.push(`${constraint.name}: ${constraint.definition}`);
    }
  }
  return uses;
}
