import type { ResultColumn } from "../../bindings.ts";

/** What a status says: fine, wait, wrong, under way, or nothing we know a color for. */
export type ChipTone = "success" | "warning" | "danger" | "info" | "neutral";

const WORDS: Record<Exclude<ChipTone, "neutral">, string> = {
  success:
    "active paid success successful succeeded complete completed done ok approved delivered enabled verified healthy published resolved accepted confirmed settled live passed online",
  warning:
    "pending waiting paused hold on_hold draft review in_review partial degraded warning unpaid overdue expiring trial suspended unverified awaiting medium",
  danger:
    "failed failure error cancelled canceled rejected declined blocked banned expired deleted refunded disputed critical down offline high urgent overdrawn fraud",
  info: "processing running shipped in_progress progress new open queued scheduled sent started in_transit syncing",
};
const TONES = new Map<string, ChipTone>(
  Object.entries(WORDS).flatMap(([tone, words]) =>
    words.split(" ").map((word) => [word, tone as ChipTone] as const),
  ),
);

/** The tone of one value. `in progress`, `In-Progress` and `in_progress` are the same word. */
export function chipTone(value: string): ChipTone {
  return (
    TONES.get(
      value
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_"),
    ) ?? "neutral"
  );
}

const STATUS_NAME = /(^|_)(status|state|stage|phase|severity|priority|health|outcome)$/i;
/** Types made in the database (an enum, a domain) have OIDs from here up. */
const FIRST_USER_OID = 16384;
const TEXT_OIDS = new Set([25, 1042, 1043]);
const ONE_LABEL = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,23}$/u;
const MAX_LABELS = 12;
const SAMPLE_ROWS = 200;

/**
 * Whether a column holds a status, so its values are drawn as chips: an enum, or a text column
 * named like one, whose values are a few short labels. Anything else stays plain text: a chip on
 * a name or a code would only be noise.
 */
export function isStatusColumn(
  column: ResultColumn,
  index: number,
  rows: readonly (string | null)[][],
): boolean {
  const named = STATUS_NAME.test(column.name);
  const custom = column.typeOid >= FIRST_USER_OID;
  if (!custom && !(named && TEXT_OIDS.has(column.typeOid))) return false;
  const labels = new Set<string>();
  for (const row of rows.slice(0, SAMPLE_ROWS)) {
    const value = row[index];
    if (value === null || value === undefined) continue;
    if (!ONE_LABEL.test(value)) return false;
    labels.add(value);
    if (labels.size > MAX_LABELS) return false;
  }
  return labels.size > 0;
}
