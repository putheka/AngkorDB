/** Why the rows of a table can't be changed, and what to do about it. Pure (tested in Node). */
import type { ObjectKind, RowIdentity, SafeMode } from "@/bindings";

export interface ReadOnly {
  reason: string;
  /** The one way out: change the connection's safe mode, or look at how the table is made. */
  wayOut: { label: string; to: "safeMode" | "columns" | "definition" };
}

const DEFINITION = { label: "Show its definition", to: "definition" } as const;

/** `null`: the rows can be changed. `identity` is left out while it isn't known yet. */
export function readOnlyBecause(
  safeMode: SafeMode,
  kind: ObjectKind,
  identity?: RowIdentity,
): ReadOnly | null {
  if (safeMode === "read-only") {
    return {
      reason: "This connection is set to read-only.",
      wayOut: { label: "Change safe mode…", to: "safeMode" },
    };
  }
  switch (kind) {
    case "view":
      return {
        reason: "This is a view. Change the tables its rows come from.",
        wayOut: DEFINITION,
      };
    case "materializedView":
      return {
        reason: "This is a materialized view. Its rows only change when it is refreshed.",
        wayOut: DEFINITION,
      };
    case "foreignTable":
      return {
        reason: "This is a foreign table. Its rows are on another server.",
        wayOut: DEFINITION,
      };
    default:
  }
  if (identity?.kind !== "readOnly") return null;
  return {
    reason: "Without a primary key, rows in different partitions can't be told apart.",
    wayOut: { label: "Open the structure", to: "columns" },
  };
}
