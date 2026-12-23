/**
 * What the Generate rows dialog shows and edits (ANG-107): the guess for each column, the
 * choices a person made over it, the rows that follow, the warnings, and the first `INSERT`.
 * Pure; only type imports from aliases (unit-tested in Node).
 */
import type { CheckRule, GeneratorPlan, PlanColumn } from "../../bindings.ts";
import {
  GenerateError,
  KIND_LABELS,
  type GeneratorKind,
  type GeneratorSpec,
} from "./generators.ts";
import { guessSpec, type Guess } from "./guess.ts";
import {
  RowGenerator,
  type ColumnChoice,
  type GenerateInput,
  type ParentChoice,
} from "./rowGenerator.ts";

/** The most rows one run writes. */
export const MAX_ROWS = 100_000;
export const DEFAULT_ROWS = 100;
/** Rows of the preview grid and of the first `INSERT`. */
export const PREVIEW_ROWS = 10;

/** What a person changed for one column; a foreign key is keyed `fk:<constraint name>`. */
export interface ColumnEdit {
  spec?: GeneratorSpec;
  /** 0 to 1. */
  nullRate?: number;
}

export interface GenerateForm {
  rowCount: number;
  seed: number;
  edits: Record<string, ColumnEdit>;
}

export const fkKey = (name: string) => `fk:${name}`;

/** A seed a person can read and type: up to nine digits. */
export function newSeed(random: () => number = Math.random): number {
  return 1 + Math.floor(random() * 999_999_999);
}

export function defaultForm(seed: number): GenerateForm {
  return { rowCount: DEFAULT_ROWS, seed, edits: {} };
}

export interface Resolved {
  choices: ColumnChoice[];
  parents: ParentChoice[];
  input: GenerateInput;
}

/** The guess with a person's choices laid over it. */
export function resolve(guess: Guess, form: GenerateForm): Resolved {
  const choices = guess.choices.map((c) => {
    const edit = form.edits[c.column];
    return { ...c, spec: edit?.spec ?? c.spec, nullRate: edit?.nullRate ?? c.nullRate };
  });
  const parents = guess.parents.map((p) => ({
    ...p,
    nullRate: form.edits[fkKey(p.name)]?.nullRate ?? p.nullRate,
  }));
  return {
    choices,
    parents,
    input: {
      seed: form.seed,
      rowCount: form.rowCount,
      order: guess.order,
      columns: choices,
      parents,
      unique: guess.unique,
    },
  };
}

// ---- Generators a column can take -------------------------------------------------------

/** Every generator but the two that are not a choice: the type has none, or the server writes it. */
export function kindsFor(column: PlanColumn): GeneratorKind[] {
  if (column.generated) return ["skip"];
  const all = (Object.keys(KIND_LABELS) as GeneratorKind[]).filter((k) => k !== "unsupported");
  return column.nullable ? all : all.filter((k) => k !== "null");
}

/** The options a generator starts with when a person picks it for a column. */
export function defaultSpec(kind: GeneratorKind, column: PlanColumn, now: Date): GeneratorSpec {
  const guessed = guessSpec(
    { ...column, identity: null, defaultValue: null },
    {
      now,
      rules: [],
      unique: false,
    },
  );
  if (guessed.kind === kind) return guessed;
  const year = now.getUTCFullYear();
  const scale = column.numericScale ?? 2;
  switch (kind) {
    case "skip":
    case "null":
    case "unsupported":
    case "time":
    case "uuid":
    case "firstName":
    case "lastName":
    case "fullName":
    case "username":
    case "email":
    case "phone":
    case "city":
    case "country":
    case "company":
    case "street":
    case "url":
    case "ip":
    case "code":
    case "json":
      return { kind } as GeneratorSpec;
    case "constant":
      return { kind, value: "" };
    case "sequence":
      return { kind, start: 1 };
    case "integer":
      return { kind, min: 1, max: 1000 };
    case "decimal":
      return { kind, min: 1, max: 1000, scale };
    case "float":
      return { kind, min: 0, max: 1000 };
    case "boolean":
      return { kind, trueRatio: 0.5 };
    case "date":
      return { kind, from: `${year - 3}-01-01`, to: now.toISOString().slice(0, 10) };
    case "timestamp":
      return {
        kind,
        from: `${year - 3}-01-01T00:00:00Z`,
        to: `${now.toISOString().slice(0, 10)}T00:00:00Z`,
        zone: column.baseType === "timestamptz",
      };
    case "enum":
      return { kind, values: column.enumLabels ?? ["a", "b", "c"] };
    case "lorem":
      return { kind, minWords: 3, maxWords: 8 };
    case "array":
      return {
        kind,
        element:
          guessed.kind === "array" ? guessed.element : { kind: "lorem", minWords: 1, maxWords: 1 },
        min: 0,
        max: 3,
      };
  }
}

// ---- Rows --------------------------------------------------------------------------------

export type Preview =
  | { ok: true; names: string[]; rows: (string | null)[][] }
  | { ok: false; message: string; column: string | null };

/** The first rows of a run, or why there are none. */
export function preview(input: GenerateInput, count = PREVIEW_ROWS): Preview {
  try {
    const generator = new RowGenerator(input);
    return {
      ok: true,
      names: generator.names,
      rows: generator.take(Math.min(count, input.rowCount)),
    };
  } catch (error) {
    if (error instanceof GenerateError)
      return { ok: false, message: error.message, column: error.column };
    throw error;
  }
}

/**
 * A text literal that means the same whatever `standard_conforming_strings` is: with a
 * backslash it is an E-string with backslashes and quotes both doubled.
 */
export function literal(text: string): string {
  const quoted = text.replaceAll("'", "''");
  return text.includes("\\") ? `E'${quoted.replaceAll("\\", "\\\\")}'` : `'${quoted}'`;
}

/**
 * `INSERT INTO schema.table (columns) VALUES …` for the rows given. Values are text literals:
 * the server casts them to the column's type, as it does for any untyped literal.
 */
export function insertSql(
  table: string,
  names: string[],
  rows: (string | null)[][],
  quote: (name: string) => string,
): string {
  if (names.length === 0) return `INSERT INTO ${table} DEFAULT VALUES;`;
  const values = rows.map(
    (row) => `  (${row.map((v) => (v === null ? "NULL" : literal(v))).join(", ")})`,
  );
  return `INSERT INTO ${table} (${names.map(quote).join(", ")}) VALUES\n${values.join(",\n")};`;
}

// ---- Warnings ----------------------------------------------------------------------------

export interface Warning {
  /** `error`: the rows can't be written as set; `warning`: they can, but some may be refused. */
  level: "error" | "warning";
  /** The column or foreign key it is about, to show beside its row. */
  column: string | null;
  message: string;
}

const percent = (rate: number) => `${Math.round(rate * 100)}%`;

function numericProblem(rule: CheckRule, spec: GeneratorSpec): string | null {
  if (rule.kind === "oneOf" || rule.text) return null;
  const bound = Number(rule.value);
  if (Number.isNaN(bound)) return null;
  const low =
    spec.kind === "integer" || spec.kind === "decimal" || spec.kind === "float"
      ? spec.min
      : spec.kind === "sequence"
        ? spec.start
        : null;
  const high =
    spec.kind === "integer" || spec.kind === "decimal" || spec.kind === "float" ? spec.max : null;
  if (rule.kind === "min" && low !== null && (rule.inclusive ? low < bound : low <= bound)) {
    return `needs ${rule.inclusive ? "at least" : "more than"} ${rule.value}, but its generator starts at ${low}`;
  }
  if (rule.kind === "max" && high !== null && (rule.inclusive ? high > bound : high >= bound)) {
    return `needs ${rule.inclusive ? "at most" : "less than"} ${rule.value}, but its generator goes up to ${high}`;
  }
  return null;
}

function dateProblem(rule: CheckRule, spec: GeneratorSpec): string | null {
  if (rule.kind === "oneOf" || !rule.text) return null;
  const bound = Date.parse(rule.value);
  if (Number.isNaN(bound) || (spec.kind !== "date" && spec.kind !== "timestamp")) return null;
  if (rule.kind === "min" && Date.parse(spec.from) < bound) {
    return `needs dates from ${rule.value}, but its generator starts at ${spec.from.slice(0, 10)}`;
  }
  if (rule.kind === "max" && Date.parse(spec.to) > bound) {
    return `needs dates up to ${rule.value}, but its generator goes up to ${spec.to.slice(0, 10)}`;
  }
  return null;
}

function listProblem(rule: CheckRule, spec: GeneratorSpec): string | null {
  if (rule.kind !== "oneOf") return null;
  const allowed = new Set(rule.values);
  const shown = rule.values.join(", ");
  switch (spec.kind) {
    case "skip":
    case "null":
      return null;
    case "enum":
      return spec.values.every((v) => allowed.has(v))
        ? null
        : `only takes ${shown}, but its list has other values`;
    case "constant":
      return allowed.has(spec.value)
        ? null
        : `only takes ${shown}, but its value is "${spec.value}"`;
    default:
      return `only takes ${shown}: use "${KIND_LABELS.enum}" with those values`;
  }
}

/** What a person should know before generating: each one names the column it is about. */
export function warnings(plan: GeneratorPlan, resolved: Resolved, form: GenerateForm): Warning[] {
  const out: Warning[] = [];
  const add = (level: Warning["level"], column: string | null, message: string) =>
    out.push({ level, column, message });

  if (!Number.isInteger(form.rowCount) || form.rowCount < 1 || form.rowCount > MAX_ROWS) {
    add(
      "error",
      null,
      `Rows must be a whole number from 1 to ${MAX_ROWS.toLocaleString("en-US")}.`,
    );
  }

  const byName = new Map(plan.columns.map((c) => [c.name, c]));
  for (const choice of resolved.choices) {
    const column = byName.get(choice.column);
    if (!column) continue;
    const { spec } = choice;
    if (spec.kind === "unsupported") {
      add(
        "error",
        choice.column,
        `${choice.column}: ${column.typeName} has no generator yet. Pick one, or the column needs a default.`,
      );
    }
    if (!column.nullable && choice.nullRate > 0 && spec.kind !== "skip") {
      add(
        "warning",
        choice.column,
        `${choice.column} is NOT NULL: its null rate of ${percent(choice.nullRate)} is ignored.`,
      );
    }
    if (
      spec.kind === "skip" &&
      !column.nullable &&
      column.defaultValue === null &&
      !column.generated &&
      column.identity === null
    ) {
      add(
        "error",
        choice.column,
        `${choice.column} is NOT NULL and has no default: each row needs a value for it.`,
      );
    }
    if (spec.kind === "null" && !column.nullable) {
      add("error", choice.column, `${choice.column} is NOT NULL: it can't always be NULL.`);
    }
    if (column.identity === "always" && spec.kind !== "skip") {
      add(
        "warning",
        choice.column,
        `${choice.column} is GENERATED ALWAYS: the server refuses a value for it unless the insert says OVERRIDING SYSTEM VALUE.`,
      );
    }
  }

  for (const parent of resolved.parents) {
    const key = plan.foreignKeys.find((k) => k.name === parent.name);
    const label = parent.columns.join(", ");
    if (!key) continue;
    if (key.problem) {
      add(
        parent.nullable ? "warning" : "error",
        label,
        `${label}: ${parent.table} could not be read (${key.problem}).`,
      );
    } else if (key.parentsEmpty && !key.selfReference) {
      add(
        parent.nullable ? "warning" : "error",
        label,
        parent.nullable
          ? `${parent.table} has no rows: ${label} will be NULL.`
          : `${parent.table} has no rows for ${label} to point at: add rows to it first.`,
      );
    } else if (key.parentsEmpty && key.selfReference && !parent.nullable) {
      add(
        "error",
        label,
        `${label} points at this table, which is empty: make it nullable or add a first row.`,
      );
    }
    if (key.moreParents) {
      add(
        "warning",
        label,
        `${parent.table} has more rows than the ${parent.keys.length.toLocaleString("en-US")} read: only those are used.`,
      );
    }
  }

  const specOf = (column: string) =>
    resolved.choices.find((c) => c.column === column)?.spec ?? null;
  for (const check of plan.checks) {
    if (!check.understood) {
      add(
        "warning",
        check.columns[0] ?? null,
        `The check ${check.name} can't be read, so some rows may be refused by it.`,
      );
    }
    for (const rule of check.rules) {
      const spec = specOf(rule.column);
      if (!spec) continue;
      const problem =
        numericProblem(rule, spec) ?? dateProblem(rule, spec) ?? listProblem(rule, spec);
      if (problem) add("warning", rule.column, `${rule.column} (${check.name}) ${problem}.`);
    }
  }
  return out;
}
