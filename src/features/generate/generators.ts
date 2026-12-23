/**
 * One way to invent a value for a column (ANG-106): what a person can pick in the dialog, how it
 * is drawn from a seeded stream, and how many different values it can give at most. Every value
 * is Postgres text (`2026-05-01`, `12.50`, `{a,b}`), which the server casts to the column's type.
 * Pure; no alias imports (unit-tested in Node).
 */
import type { Rng } from "./rng.ts";
import {
  CITIES,
  COMPANY_BASES,
  COMPANY_KINDS,
  COUNTRIES,
  DOMAINS,
  FIRST_NAMES,
  LAST_NAMES,
  LOREM,
  PHONE_PREFIXES,
  STREETS,
  TLDS,
} from "./words.ts";

export type GeneratorSpec =
  /** Not written: the column keeps its default (a sequence, `now()`). */
  | { kind: "skip" }
  /** Always `NULL`. */
  | { kind: "null" }
  /** No generator fits this type: a person has to pick one, or the column needs a default. */
  | { kind: "unsupported" }
  | { kind: "constant"; value: string }
  /** `start`, `start + 1`, …: always different. */
  | { kind: "sequence"; start: number }
  | { kind: "integer"; min: number; max: number }
  | { kind: "decimal"; min: number; max: number; scale: number }
  | { kind: "float"; min: number; max: number }
  | { kind: "boolean"; trueRatio: number }
  /** `YYYY-MM-DD` to `YYYY-MM-DD`, both included. */
  | { kind: "date"; from: string; to: string }
  /** ISO date-times; `zone` writes the `+00` a `timestamptz` column takes. */
  | { kind: "timestamp"; from: string; to: string; zone: boolean }
  | { kind: "time" }
  | { kind: "uuid" }
  | { kind: "enum"; values: string[] }
  | { kind: "firstName" }
  | { kind: "lastName" }
  | { kind: "fullName" }
  | { kind: "username" }
  | { kind: "email" }
  | { kind: "phone" }
  | { kind: "city" }
  | { kind: "country" }
  | { kind: "company" }
  | { kind: "street" }
  | { kind: "url" }
  | { kind: "ip" }
  /** Two letters, a dash and four digits: `KH-4821`. */
  | { kind: "code" }
  | { kind: "lorem"; minWords: number; maxWords: number }
  | { kind: "json" }
  /** A Postgres array of `min` to `max` values of `element`. */
  | { kind: "array"; element: GeneratorSpec; min: number; max: number };

export type GeneratorKind = GeneratorSpec["kind"];

/** Kinds a person can pick for a column, in the order of a menu. */
export const KIND_LABELS: Record<GeneratorKind, string> = {
  skip: "Use the default",
  null: "Always NULL",
  unsupported: "No generator for this type",
  constant: "Same value every row",
  sequence: "Counting up",
  integer: "Whole number in a range",
  decimal: "Decimal in a range",
  float: "Float in a range",
  boolean: "True or false",
  date: "Date in a range",
  timestamp: "Date and time in a range",
  time: "Time of day",
  uuid: "UUID",
  enum: "One of a list",
  firstName: "First name",
  lastName: "Last name",
  fullName: "Full name",
  username: "Username",
  email: "Email",
  phone: "Phone number",
  city: "City",
  country: "Country",
  company: "Company",
  street: "Street address",
  url: "Web address",
  ip: "IP address",
  code: "Code (KH-4821)",
  lorem: "Lorem ipsum text",
  json: "JSON object",
  array: "Array of values",
};

/** Raised for a spec that can't be generated, and when unique values run out. */
export class GenerateError extends Error {
  readonly column: string | null;

  constructor(message: string, column: string | null = null) {
    super(message);
    this.name = "GenerateError";
    this.column = column;
  }
}

const DAY_MS = 86_400_000;
/// Numbers bigger than this lose whole numbers in a JavaScript double.
const SAFE = Number.MAX_SAFE_INTEGER;

const two = (n: number) => String(n).padStart(2, "0");

function parseMs(text: string, column: string | null): number {
  // A date alone is read as UTC midnight; a date-time without a zone too.
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : text;
  const ms = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(ms)) throw new GenerateError(`"${text}" is not a date.`, column);
  return ms;
}

/** `12.5` with scale 2 → `12.50`, for any size up to a safe integer of scaled units. */
export function formatScaled(scaled: number, scale: number): string {
  const negative = scaled < 0;
  const digits = String(Math.abs(scaled)).padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  return `${negative ? "-" : ""}${whole}${scale > 0 ? `.${fraction}` : ""}`;
}

function arrayLiteral(items: string[]): string {
  const quoted = items.map((i) => `"${i.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`);
  return `{${quoted.join(",")}}`;
}

const lower = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * How many different values a spec can give at most. A number that is too small for the rows
 * asked for is reported before generating (see `RowGenerator`). Big or unknown: `Infinity`.
 */
export function capacity(spec: GeneratorSpec): number {
  switch (spec.kind) {
    case "null":
    case "constant":
      return 1;
    case "boolean":
      return spec.trueRatio <= 0 || spec.trueRatio >= 1 ? 1 : 2;
    case "enum":
      return new Set(spec.values).size;
    case "integer":
      return Math.max(0, Math.floor(spec.max) - Math.ceil(spec.min) + 1);
    case "decimal":
      return Math.max(0, Math.floor((spec.max - spec.min) * 10 ** spec.scale) + 1);
    case "date":
      return Math.max(0, Math.floor((Date.parse(spec.to) - Date.parse(spec.from)) / DAY_MS) + 1);
    case "timestamp":
      return Math.max(0, Math.floor((Date.parse(spec.to) - Date.parse(spec.from)) / 1000) + 1);
    case "time":
      return 86_400;
    case "firstName":
      return FIRST_NAMES.length;
    case "lastName":
      return LAST_NAMES.length;
    case "fullName":
      return FIRST_NAMES.length * LAST_NAMES.length;
    case "city":
      return CITIES.length;
    case "country":
      return COUNTRIES.length;
    case "company":
      return COMPANY_BASES.length * COMPANY_KINDS.length;
    case "array":
      return capacity(spec.element) === 1 && spec.min === spec.max ? 1 : Infinity;
    default:
      return Infinity;
  }
}

/**
 * Check a spec before using it: the problems a person can fix (an empty range, a list with
 * nothing in it). `null` when it is fine.
 */
export function problemWith(spec: GeneratorSpec): string | null {
  switch (spec.kind) {
    case "unsupported":
      return "There is no generator for this type: pick one, or give the column a default.";
    case "integer":
    case "decimal":
    case "float":
      if (!(spec.min <= spec.max)) return "The lowest value is above the highest.";
      if (Math.abs(spec.min) > SAFE || Math.abs(spec.max) > SAFE) return "That range is too wide.";
      return null;
    case "boolean":
      return spec.trueRatio < 0 || spec.trueRatio > 1 ? "The ratio is from 0 to 1." : null;
    case "date":
    case "timestamp":
      if (Number.isNaN(Date.parse(spec.from)) || Number.isNaN(Date.parse(spec.to))) {
        return "A date is not a date.";
      }
      return Date.parse(spec.from) > Date.parse(spec.to)
        ? "The first date is after the last."
        : null;
    case "enum":
      return spec.values.length === 0 ? "The list is empty." : null;
    case "lorem":
      return spec.minWords < 1 || spec.maxWords < spec.minWords
        ? "The word counts are wrong."
        : null;
    case "array":
      return spec.min < 0 || spec.max < spec.min
        ? "The sizes are wrong."
        : problemWith(spec.element);
    default:
      return null;
  }
}

/** Make the function that draws one value of `spec`. Some keep a count (`sequence`). */
export function makeValue(spec: GeneratorSpec, column: string | null = null): (rng: Rng) => string {
  const problem = problemWith(spec);
  if (problem) throw new GenerateError(problem, column);
  switch (spec.kind) {
    case "skip":
    case "null":
      return () => "";
    case "unsupported":
      throw new GenerateError("There is no generator for this type.", column);
    case "constant":
      return () => spec.value;
    case "sequence": {
      let next = spec.start;
      return () => String(next++);
    }
    case "integer": {
      const min = Math.ceil(spec.min);
      const max = Math.floor(spec.max);
      return (rng) => String(rng.int(min, max));
    }
    case "decimal": {
      const factor = 10 ** spec.scale;
      const min = Math.ceil(spec.min * factor - 1e-9);
      const max = Math.floor(spec.max * factor + 1e-9);
      return (rng) => formatScaled(rng.int(min, max), spec.scale);
    }
    case "float":
      return (rng) => String(Number(rng.between(spec.min, spec.max).toFixed(4)));
    case "boolean":
      return (rng) => (rng.chance(spec.trueRatio) ? "true" : "false");
    case "date": {
      const from = Math.floor(parseMs(spec.from, column) / DAY_MS);
      const to = Math.floor(parseMs(spec.to, column) / DAY_MS);
      return (rng) => new Date(rng.int(from, to) * DAY_MS).toISOString().slice(0, 10);
    }
    case "timestamp": {
      const from = Math.floor(parseMs(spec.from, column) / 1000);
      const to = Math.floor(parseMs(spec.to, column) / 1000);
      return (rng) =>
        `${new Date(rng.int(from, to) * 1000).toISOString().slice(0, 19).replace("T", " ")}${spec.zone ? "+00" : ""}`;
    }
    case "time":
      return (rng) => `${two(rng.int(0, 23))}:${two(rng.int(0, 59))}:${two(rng.int(0, 59))}`;
    case "uuid":
      return (rng) => {
        const hex = (n: number) =>
          Array.from({ length: n }, () => rng.int(0, 15).toString(16)).join("");
        // Version 4: the 13th digit is 4, the 17th is 8, 9, a or b.
        return `${hex(8)}-${hex(4)}-4${hex(3)}-${rng.pick(["8", "9", "a", "b"])}${hex(3)}-${hex(12)}`;
      };
    case "enum":
      return (rng) => rng.pick(spec.values);
    case "firstName":
      return (rng) => rng.pick(FIRST_NAMES);
    case "lastName":
      return (rng) => rng.pick(LAST_NAMES);
    case "fullName":
      return (rng) => `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`;
    case "username":
      return (rng) =>
        `${lower(rng.pick(FIRST_NAMES))}${lower(rng.pick(LAST_NAMES))}${rng.int(1, 999)}`;
    case "email":
      return (rng) =>
        `${lower(rng.pick(FIRST_NAMES))}.${lower(rng.pick(LAST_NAMES))}${rng.int(1, 9999)}@${rng.pick(DOMAINS)}`;
    case "phone":
      return (rng) => `+855 ${rng.pick(PHONE_PREFIXES)} ${rng.int(100, 999)} ${rng.int(100, 999)}`;
    case "city":
      return (rng) => rng.pick(CITIES);
    case "country":
      return (rng) => rng.pick(COUNTRIES);
    case "company":
      return (rng) => `${rng.pick(COMPANY_BASES)} ${rng.pick(COMPANY_KINDS)}`;
    case "street":
      return (rng) => `${rng.int(1, 999)} ${rng.pick(STREETS)} Street`;
    case "url":
      return (rng) =>
        `https://www.${lower(rng.pick(COMPANY_BASES))}${rng.int(1, 99)}.${rng.pick(TLDS)}/${rng.pick(LOREM)}`;
    case "ip":
      return (rng) => `${rng.int(1, 223)}.${rng.int(0, 255)}.${rng.int(0, 255)}.${rng.int(1, 254)}`;
    case "code": {
      const letter = (rng: Rng) => String.fromCharCode(65 + rng.int(0, 25));
      return (rng) => `${letter(rng)}${letter(rng)}-${String(rng.int(0, 9999)).padStart(4, "0")}`;
    }
    case "lorem":
      return (rng) =>
        Array.from({ length: rng.int(spec.minWords, spec.maxWords) }, () => rng.pick(LOREM)).join(
          " ",
        );
    case "json":
      return (rng) =>
        JSON.stringify({
          id: rng.int(1, 100_000),
          name: `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`,
          active: rng.chance(0.5),
          tags: Array.from({ length: rng.int(0, 3) }, () => rng.pick(LOREM)),
        });
    case "array": {
      const element = makeValue(spec.element, column);
      return (rng) =>
        arrayLiteral(Array.from({ length: rng.int(spec.min, spec.max) }, () => element(rng)));
    }
  }
}
