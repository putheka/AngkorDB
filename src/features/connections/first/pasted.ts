/** Pure parts of the first launch (ANG-163); no alias imports at run time (tested in Node). */
import type { DbObject } from "@/bindings";

/**
 * Whether what is in the field holds something that looks like a password, so it is shown as dots.
 * `user:` is enough; `host:5432` is a port.
 */
export function holdsSecret(text: string): boolean {
  return (
    /:\/\/[^\s/@:]*:(?!\d{1,5}(?:[/?]|\s*$))[^\s]/.test(text) || /passw(or)?d\s*=\s*\S/i.test(text)
  );
}

/** The table to start with: the one with the most rows, or any other thing that has rows. */
export function firstTable(objects: readonly DbObject[]): DbObject | null {
  const rows = (o: DbObject) => o.rowEstimate ?? 0;
  const most = (kinds: readonly string[]) =>
    objects
      .filter((o) => kinds.includes(o.kind))
      .reduce<DbObject | null>((best, o) => (best && rows(best) >= rows(o) ? best : o), null);
  return (
    most(["table", "partitionedTable"]) ??
    most(["materializedView", "foreignTable"]) ??
    most(["view"])
  );
}
