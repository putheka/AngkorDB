/** The last values per saved query, as they are kept. Pure (unit-tested in Node). */
import type { FieldValues } from "./fields.ts";

/** By the id of the saved query. The one that ran last is the last. */
export type FieldMemory = Readonly<Record<string, FieldValues>>;

const MOST_QUERIES = 200;
/** A longer value is more likely a document than something to use again. */
const LONGEST = 2000;

export function remember(memory: FieldMemory, savedId: number, values: FieldValues): FieldMemory {
  const kept = Object.fromEntries(
    Object.entries({ ...memory[savedId], ...values }).filter(
      ([, value]) => value === null || value.length <= LONGEST,
    ),
  );
  if (Object.keys(kept).length === 0) return memory;
  // Ids are numbers, and an object lists those by size: the order is not worth keeping there.
  const others = Object.entries(memory).filter(([id]) => id !== String(savedId));
  return Object.fromEntries([...others.slice(-(MOST_QUERIES - 1)), [String(savedId), kept]]);
}

/** Without what `savedId` had. The database gives the number of a deleted query to a later one. */
export const forget = (memory: FieldMemory, savedId: number): FieldMemory =>
  Object.fromEntries(Object.entries(memory).filter(([id]) => id !== String(savedId)));

/** Whatever is in storage, reduced to what is really a memory. */
export function readMemory(value: unknown): FieldMemory {
  if (typeof value !== "object" || value === null || !("bySaved" in value)) return {};
  const saved = value.bySaved;
  if (typeof saved !== "object" || saved === null) return {};
  const result: Record<string, FieldValues> = {};
  for (const [id, values] of Object.entries(saved as Record<string, unknown>)) {
    if (typeof values !== "object" || values === null || !/^\d+$/.test(id)) continue;
    const good = Object.entries(values as Record<string, unknown>).filter(
      (entry): entry is [string, string | null] =>
        entry[1] === null || typeof entry[1] === "string",
    );
    if (good.length > 0) result[id] = Object.fromEntries(good);
  }
  return result;
}
