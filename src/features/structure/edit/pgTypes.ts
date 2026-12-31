/** Type names offered while a column's type is typed. Pure (unit-tested in Node). */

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

/** What people call a type in other places. */
const OTHER_WORDS: Readonly<Record<string, readonly string[]>> = {
  text: ["string"],
  "varchar(255)": ["string", "character varying"],
  integer: ["number"],
  bigint: ["number", "long"],
  smallint: ["short"],
  "numeric(12,2)": ["number", "decimal", "money", "price"],
  real: ["float"],
  "double precision": ["float"],
  timestamptz: ["datetime", "timestamp with time zone"],
  timestamp: ["datetime"],
  bytea: ["binary", "blob"],
  inet: ["ip"],
  interval: ["duration"],
  "text[]": ["array", "list"],
};

/** The types that go with what is typed, the best first. Everything when it is one of them. */
export function matchTypes(typed: string, types: readonly string[]): string[] {
  const query = typed.trim().toLowerCase();
  if (query === "" || types.some((t) => t.toLowerCase() === query)) return [...types];
  const rank = (type: string) => {
    const name = type.toLowerCase();
    if (name.startsWith(query)) return 0;
    if (OTHER_WORDS[type]?.some((word) => word.startsWith(query))) return 1;
    return name.includes(query) ? 2 : 3;
  };
  return types
    .map((type) => ({ type, rank: rank(type) }))
    .filter((t) => t.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .map((t) => t.type);
}

/** The part of a long list that is shown, so that the marked one is in it. */
export function windowOf(count: number, active: number, size: number): [number, number] {
  const from = Math.max(0, Math.min(active - Math.floor(size / 2), count - size));
  return [from, Math.min(count, from + size)];
}
