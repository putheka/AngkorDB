/**
 * Values written for reading: what a JSON or array holds, a date apart from its time. Display
 * only, and every one gives back `null` for anything it doesn't fully understand, so the value is
 * then shown as the database sent it. No alias imports (unit-tested in Node).
 */

const KEYS_SHOWN = 4;

/** A value longer than this is not read for a summary: it is shown cut, as any long text is. */
const MAX_READ = 100_000;
/** No column is wide enough for more, and drawing has to stay quick whatever the value. */
const MAX_ITEMS = 50;
const MAX_ITEM_CHARS = 100;

/** `{ n, tags, … }` for an object, `[3 items]` for an array, `null` for anything else. */
export function jsonSummary(text: string): string | null {
  const start = text.trimStart()[0];
  if ((start !== "{" && start !== "[") || text.length > MAX_READ) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "[]" : `[${value.length} ${value.length === 1 ? "item" : "items"}]`;
  }
  if (typeof value !== "object" || value === null) return null;
  const keys = Object.keys(value);
  if (keys.length === 0) return "{}";
  const more = keys.length > KEYS_SHOWN ? ", …" : "";
  return `{ ${keys.slice(0, KEYS_SHOWN).join(", ")}${more} }`;
}

/**
 * The items of a one-dimensional array as Postgres prints it: `{a,"b c",NULL}`. `null` for a
 * nested array or anything that isn't one.
 */
export function arrayItems(text: string): string[] | null {
  if (!text.startsWith("{") || !text.endsWith("}")) return null;
  const body = text.slice(1, -1);
  if (body === "") return [];
  const items: string[] = [];
  let item = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted && c === "\\") item += body[++i] ?? "";
    else if (c === '"') quoted = !quoted;
    else if (!quoted && c === ",") {
      items.push(item);
      item = "";
    } else if (!quoted && c === "{") return null;
    else item += c;
  }
  if (quoted) return null;
  items.push(item);
  return items;
}

const DATE_TIME = /^(\d{4}-\d{2}-\d{2})([ T])(\d{2}:\d{2}.*)$/;

/** What there is to draw of an array: its first items, each cut short, and how many there are. */
export function arrayPreview(text: string): { items: string[]; total: number } | null {
  if (text.length > MAX_READ) return null;
  const all = arrayItems(text);
  if (!all) return null;
  const items = all
    .slice(0, MAX_ITEMS)
    .map((item) => (item.length > MAX_ITEM_CHARS ? `${item.slice(0, MAX_ITEM_CHARS)}…` : item));
  return { items, total: all.length };
}

/** `2026-01-05` and `07:00:00+07`, when the text is a date followed by a time. */
export function splitDateTime(text: string): { date: string; time: string } | null {
  const found = DATE_TIME.exec(text);
  return found ? { date: found[1] ?? "", time: found[3] ?? "" } : null;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/** "3 days ago", from the text the database sent. A time without a zone counts as this Mac's. */
export function relativeTime(text: string, now: number): string | null {
  // `2026-01-05 07:00:00+07` as JavaScript reads dates: a `T`, and minutes in the offset.
  const iso = text.replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T").replace(/([+-]\d{2})$/, "$1:00");
  if (!/^\d{4}-\d{2}-\d{2}(T|$)/.test(iso)) return null;
  const then = Date.parse(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(then)) return null;
  const seconds = (then - now) / 1000;
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return "just now";
}
