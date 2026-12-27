/** What to call a row: the value a person would recognise it by. */

/** Columns that usually name a row, best first. */
const NAMES = ["name", "full_name", "display_name", "title", "label", "username", "email", "slug"];
const LIKE_A_NAME = /(name|title|email)/i;

export function rowTitle(
  columns: { name: string }[],
  valueOf: (column: string) => string | null,
  fallback: string,
): string {
  const candidates = [
    ...NAMES.filter((name) => columns.some((c) => c.name.toLowerCase() === name)).map(
      (name) => columns.find((c) => c.name.toLowerCase() === name)?.name ?? name,
    ),
    ...columns.filter((c) => LIKE_A_NAME.test(c.name)).map((c) => c.name),
  ];
  for (const column of candidates) {
    const value = valueOf(column)?.trim();
    if (value) return value;
  }
  return fallback;
}
