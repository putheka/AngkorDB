/** What to call a row: the value a person would recognise it by. */

/** Columns that usually name a row, best first. */
const NAMES = ["name", "full_name", "display_name", "title", "label", "username", "email", "slug"];
const LIKE_A_NAME = /(name|title|email)/i;

/** The columns that may name a row, best first. */
export const nameColumns = (columns: readonly { name: string }[]): string[] => [
  ...NAMES.flatMap((name) => columns.find((c) => c.name.toLowerCase() === name)?.name ?? []),
  ...columns.filter((c) => LIKE_A_NAME.test(c.name)).map((c) => c.name),
];

export function rowTitle(
  columns: { name: string }[],
  valueOf: (column: string) => string | null,
  fallback: string,
): string {
  for (const column of nameColumns(columns)) {
    const value = valueOf(column)?.trim();
    if (value) return value;
  }
  return fallback;
}
