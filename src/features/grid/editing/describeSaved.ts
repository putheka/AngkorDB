/** What a save did, in the word of its button: "Saved 3 rows". The kinds are named if it matters. */
export function describeSaved(result: { updated: number; deleted: number; inserted: unknown[] }): {
  title: string;
  description?: string;
} {
  const added = result.inserted.length;
  const total = result.updated + result.deleted + added;
  const kinds = [
    result.updated > 0 ? `${result.updated} changed` : null,
    added > 0 ? `${added} added` : null,
    result.deleted > 0 ? `${result.deleted} deleted` : null,
  ].filter((kind): kind is string => kind !== null);
  return {
    title: `Saved ${total.toLocaleString("en-US")} ${total === 1 ? "row" : "rows"}`,
    description: added + result.deleted > 0 ? kinds.join(" · ") : undefined,
  };
}
