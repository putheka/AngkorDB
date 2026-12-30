import type { EditorKind } from "./editorKind.ts";

/** What of a column a value is checked against. */
export interface CheckedColumn {
  typeOid: number;
  /** As Postgres prints it: `numeric(6,2)`, `character varying(20)`. */
  typeName: string;
}

const INTEGERS: Record<number, { name: string; min: bigint; max: bigint }> = {
  21: { name: "smallint", min: -(2n ** 15n), max: 2n ** 15n - 1n },
  23: { name: "integer", min: -(2n ** 31n), max: 2n ** 31n - 1n },
  20: { name: "bigint", min: -(2n ** 63n), max: 2n ** 63n - 1n },
  // `-1` is read as the largest one, as in C.
  26: { name: "oid", min: -(2n ** 31n), max: 2n ** 32n - 1n },
};
const REAL = 700;
const DOUBLE = 701;
const VARCHAR = 1043;
const CHAR = 1042;

const WHOLE = /^[+-]?\d+$/;
/** `1_000`, `0x1F`: PostgreSQL 16 and later take them, so it is asked. */
const NEW_NUMBER = /^[+-]?(0[xob][0-9a-f_]+|\d[\d_]*(\.[\d_]*)?([eE][+-]?\d[\d_]*)?)$/i;
const DECIMAL = /^([+-]?)(\d*)\.?(\d*)(?:[eE]([+-]?\d+))?$/;
const SPECIAL_NUMBER = /^[+-]?(nan|infinity|inf)$/i;

/** `1,300` or `12,50`: what the comma was meant to be is for the person to say. */
const hasComma = (value: string) => /\d,\d/.test(value);

function checkInteger(typeOid: number, value: string): string | null {
  if (!WHOLE.test(value)) {
    if (NEW_NUMBER.test(value) && !/[.e]/i.test(value.replace(/^[+-]?0x/i, ""))) return null;
    if (/^[+-]?0x[0-9a-f_]+$/i.test(value)) return null;
    if (hasComma(value)) return "No commas: write it like 1250.";
    if (/^[+-]?\d*\.\d*$/.test(value) && /\d/.test(value)) {
      return "This column has no decimals. Use a whole number, like 12.";
    }
    return "Use a whole number, like 12.";
  }
  const range = INTEGERS[typeOid];
  if (!range) return null;
  const n = BigInt(value.replace(/^\+/, ""));
  if (n >= range.min && n <= range.max) return null;
  const limit = (n > range.max ? range.max : range.min).toLocaleString("en-US");
  return n > range.max
    ? `Too large. The largest ${range.name} is ${limit}.`
    : `Too small. The smallest ${range.name} is ${limit}.`;
}

/** Would `value` round to more digits than `numeric(precision, scale)` has? Exact, as text. */
function overflows(value: string, precision: number, scale: number): boolean {
  const [, , whole = "", fraction = "", exponent = "0"] = DECIMAL.exec(value) ?? [];
  const digits = `${whole}${fraction}`.replace(/^0+/, "");
  if (digits === "") return false;
  // The value is `digits` × 10^power, in units of the last decimal the column keeps.
  const power = Number(exponent) - fraction.length + scale;
  if (digits.length + power > precision) return true;
  if (digits.length + power < precision) return false;
  // As many digits as fit: only rounding up (999.995 → 1000.00) can add one.
  if (power >= 0) return false;
  const kept = digits.slice(0, power);
  return /^9*$/.test(kept) && (digits.at(power) ?? "0") >= "5";
}

function checkDecimal(column: CheckedColumn, value: string): string | null {
  const limits = /^numeric\((\d+),(-?\d+)\)/.exec(column.typeName);
  if (SPECIAL_NUMBER.test(value)) {
    return limits && !/nan/i.test(value) ? "This column has a size limit, so no infinity." : null;
  }
  if (!DECIMAL.test(value) || !/\d/.test(value.replace(/[eE].*$/, ""))) {
    if (NEW_NUMBER.test(value)) return null;
    return hasComma(value)
      ? "No commas: a point starts the decimals, like 1250.50."
      : "Use a number, like 12.50.";
  }
  if (limits) {
    const [precision, scale] = [Number(limits[1]), Number(limits[2])];
    if (!overflows(value, precision, scale)) return null;
    if (scale < 0 || scale > precision) return `Too large for ${column.typeName}.`;
    const before = precision - scale;
    return before === 0
      ? "Too large. It must be smaller than 1."
      : `Too large. ${before === 1 ? "One digit fits" : `${before} digits fit`} before the decimal point.`;
  }
  const n = Number(value);
  if (column.typeOid === REAL && !Number.isFinite(Math.fround(n))) return "Too large for real.";
  if (column.typeOid === DOUBLE && !Number.isFinite(n)) return "Too large for double precision.";
  return null;
}

/** The words that stand for a date or a time without a digit in them. */
const DATE_WORDS = /now|today|tomorrow|yesterday|epoch|infinity|allballs/i;

const daysIn = (year: number, month: number) =>
  new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate();

/** Only what is wrong however Postgres reads it: it takes many ways of writing a date. */
function checkTemporal(kind: EditorKind, value: string): string | null {
  const text = value.trim();
  const example = {
    date: "2026-12-30",
    time: "14:30",
    timestamp: "2026-12-30 14:30",
    timestamptz: "2026-12-30 14:30+07",
  }[kind as "date" | "time" | "timestamp" | "timestamptz"];
  const word = kind === "time" ? "now" : "today";
  if (!/\d/.test(text) && !DATE_WORDS.test(text)) {
    return `Use ${kind === "time" ? "a time" : "a date"}, like ${example}, or ${word}.`;
  }
  const date = /^(\d{4})-(\d{1,2})-(\d{1,2})(?=$|[T\s])/i.exec(text);
  if (date && kind !== "time" && !/bc/i.test(text)) {
    const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3])];
    if (year === 0) return "There is no year 0.";
    if (month < 1 || month > 12) return `There is no month ${month}. Write it as ${example}.`;
    if (day < 1 || day > daysIn(year, month)) {
      const name = new Date(Date.UTC(2000, month - 1, 1)).toLocaleDateString("en-US", {
        month: "long",
        timeZone: "UTC",
      });
      return `${name}${month === 2 ? ` ${year}` : ""} has ${daysIn(year, month)} days.`;
    }
  }
  const clock =
    kind === "time" ? text : date && kind !== "date" ? text.slice(date[0].length + 1).trim() : "";
  const time = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.\d*)?)?$/.exec(clock);
  if (time) {
    const [hour, minute, second] = [Number(time[1]), Number(time[2]), Number(time[3] ?? 0)];
    if (hour > 24 || minute > 59 || second > 60) {
      return "Hours go up to 23, minutes and seconds to 59.";
    }
  }
  return null;
}

function checkJson(value: string): string | null {
  if (value.trim() === "") return "Use JSON, like {} or [], or set NULL.";
  try {
    JSON.parse(value);
    return null;
  } catch (error) {
    if (/^\s*[{[]/.test(value) && /'/.test(value) && !/"/.test(value)) {
      return 'JSON needs double quotes, like {"key": 1}.';
    }
    return /^\s*[\p{L}_]/u.test(value)
      ? 'Text in JSON needs double quotes, like "text".'
      : `Not valid JSON: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function checkLength(column: CheckedColumn, value: string): string | null {
  const limit = Number(/^character(?: varying)?\((\d+)\)$/.exec(column.typeName)?.[1] ?? NaN);
  if (Number.isNaN(limit)) return null;
  const characters = [...value];
  // Spaces that don't fit are dropped, not refused.
  if (characters.length <= limit || characters.slice(limit).every((c) => c === " ")) return null;
  return `Too long: ${characters.length} characters, and ${limit} ${limit === 1 ? "fits" : "fit"}.`;
}

/**
 * What is wrong with `value` for this column and how to put it right, or `null`. Told without
 * asking the server, so only what Postgres refuses for sure: a value it would take must never be
 * refused here. Numbers are looked at as text (a JS number would round them).
 */
export function checkValue(kind: EditorKind, column: CheckedColumn, value: string): string | null {
  switch (kind) {
    case "integer":
      return checkInteger(column.typeOid, value.trim());
    case "decimal":
      return checkDecimal(column, value.trim());
    case "uuid":
      return /^[0-9a-f]{32}$/i.test(value.replace(/[{}-]/g, ""))
        ? null
        : "Use a UUID: 32 digits or letters a to f. Generate makes one.";
    case "json":
      return checkJson(value);
    case "date":
    case "time":
    case "timestamp":
    case "timestamptz":
      return checkTemporal(kind, value);
    case "bool":
      return /^\s*(t|tr|tru|true|f|fa|fal|fals|false|y|ye|yes|n|no|on|of|off|1|0)\s*$/i.test(value)
        ? null
        : "Use true or false.";
    default:
      return column.typeOid === VARCHAR || column.typeOid === CHAR
        ? checkLength(column, value)
        : null;
  }
}
