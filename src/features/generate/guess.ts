/**
 * Pick a generator for each column from its type, its name and the table's constraints
 * (ANG-106): `email` gets emails, `*_at` gets dates, `qty > 0` gets numbers above 0, a foreign
 * key gets existing parent rows. Only a first guess: the dialog lets a person change any of it.
 * Pure; only type imports from aliases (unit-tested in Node).
 */
import type { CheckRule, GeneratorPlan, PlanColumn } from "../../bindings.ts";
import type { GeneratorSpec } from "./generators.ts";
import type { ColumnChoice, ParentChoice, UniqueGroup } from "./rowGenerator.ts";

export interface GuessContext {
  /** "Today" for date ranges: given, so a guess is the same when asked twice. */
  now: Date;
  /** The simple parts of the table's checks that mention this column. */
  rules: CheckRule[];
  /** The column alone must be unique (a primary key, a unique constraint). */
  unique: boolean;
}

export interface Guess {
  /** Table order, every column. */
  order: string[];
  choices: ColumnChoice[];
  parents: ParentChoice[];
  unique: UniqueGroup[];
  /** Things worth telling a person: checks that can't be read, an empty parent table. */
  notes: string[];
}

const YEAR_MS = 365.25 * 86_400_000;

const INT_RANGES: Record<string, [number, number]> = {
  int2: [-32_768, 32_767],
  int4: [-2_147_483_648, 2_147_483_647],
  int8: [-9_007_199_254_740_991, 9_007_199_254_740_991],
};

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const instant = (ms: number) => new Date(ms).toISOString().slice(0, 19) + "Z";

/** The range left after the rules of a check: a bound above `lo` or below `hi`. */
function narrow(range: [number, number], rules: CheckRule[], step: number): [number, number] {
  let [lo, hi] = range;
  for (const rule of rules) {
    if (rule.kind === "oneOf") continue;
    const value = Number(rule.value);
    if (rule.text || Number.isNaN(value)) continue;
    if (rule.kind === "min") lo = Math.max(lo, rule.inclusive ? value : value + step);
    else hi = Math.min(hi, rule.inclusive ? value : value - step);
  }
  // Rules that can't both hold: stay on the lower bound rather than invent an empty range.
  return [lo, Math.max(lo, hi)];
}

/** The range of dates after the rules (`born >= '2000-01-01'`). */
function narrowDates(range: [number, number], rules: CheckRule[]): [number, number] {
  let [lo, hi] = range;
  for (const rule of rules) {
    if (rule.kind === "oneOf" || !rule.text) continue;
    const ms = Date.parse(rule.value);
    if (Number.isNaN(ms)) continue;
    if (rule.kind === "min") lo = Math.max(lo, ms);
    else hi = Math.min(hi, ms);
  }
  return [lo, Math.max(lo, hi)];
}

function textSpec(name: string, unique: boolean): GeneratorSpec {
  const has = (re: RegExp) => re.test(name);
  if (has(/e_?mail/)) return { kind: "email" };
  if (has(/user_?name|login|handle|nick/)) return { kind: "username" };
  if (has(/first_?name|given_?name|forename/)) return { kind: "firstName" };
  if (has(/last_?name|sur_?name|family_?name/)) return { kind: "lastName" };
  if (has(/^name$|(^|_)(full|display|customer|contact|person|employee|owner|author|user)_?name$/))
    return { kind: "fullName" };
  if (has(/phone|mobile|(^|_)tel$|fax/)) return { kind: "phone" };
  if (has(/(^|_)(city|town)$/)) return { kind: "city" };
  if (has(/country/)) return { kind: "country" };
  if (has(/company|organi[sz]ation|employer|vendor|supplier|(^|_)org$/)) return { kind: "company" };
  if (has(/address|street/)) return { kind: "street" };
  if (has(/(^|_)(url|website|link|homepage)$|^url|^website/)) return { kind: "url" };
  if (has(/(^|_)ip(_address)?$/)) return { kind: "ip" };
  if (has(/token|api_?key|secret|hash|password|uuid|guid/)) return { kind: "uuid" };
  if (has(/sku|code|(^|_)ref(erence)?$|number$|serial|barcode/)) return { kind: "code" };
  if (has(/(^|_)tags?$|label$|keyword/)) return { kind: "lorem", minWords: 1, maxWords: 1 };
  if (has(/descri|(^|_)bio$|notes?$|comment|body|content|summary|message|remark|about|detail/)) {
    return { kind: "lorem", minWords: 5, maxWords: 15 };
  }
  if (has(/title|subject|headline/)) return { kind: "lorem", minWords: 2, maxWords: 5 };
  // A unique text column with nothing to go on: codes, because words would run out.
  return unique ? { kind: "code" } : { kind: "lorem", minWords: 1, maxWords: 3 };
}

/** The generator a column starts with. */
export function guessSpec(column: PlanColumn, context: GuessContext): GeneratorSpec {
  const { now, rules, unique } = context;
  const name = column.name.toLowerCase();
  const has = (re: RegExp) => re.test(name);

  // The server fills these: identity, generated columns and sequences.
  if (column.generated || column.identity !== null) return { kind: "skip" };
  if (column.defaultValue?.startsWith("nextval(")) return { kind: "skip" };

  if (column.isArray) {
    const element = guessSpec(
      { ...column, isArray: false, defaultValue: null, nullable: false },
      { ...context, unique: false },
    );
    return element.kind === "unsupported" || element.kind === "skip"
      ? { kind: "unsupported" }
      : { kind: "array", element, min: 0, max: 3 };
  }
  if (column.enumLabels !== null) return { kind: "enum", values: column.enumLabels };

  // A list of allowed values from a check beats any guess from the name.
  const listed = rules.find((r) => r.kind === "oneOf");
  if (listed && listed.kind === "oneOf" && column.baseType !== "bool") {
    return { kind: "enum", values: listed.values };
  }

  switch (column.baseType) {
    case "int2":
    case "int4":
    case "int8": {
      if (unique) return { kind: "sequence", start: 1 };
      let range: [number, number] = [0, 1000];
      if (has(/(^|_)age$/)) range = [18, 80];
      else if (has(/(^|_)(qty|quantity|count|units|items)(_|$)|(^|_)num(ber)?$/)) range = [1, 10];
      else if (has(/year/)) range = [2000, now.getUTCFullYear()];
      const [typeMin, typeMax] = INT_RANGES[column.baseType] ?? [0, 1000];
      const [lo, hi] = narrow(range, rules, 1);
      const min = Math.max(typeMin, lo);
      return { kind: "integer", min, max: Math.min(typeMax, Math.max(min, hi)) };
    }
    case "numeric": {
      const scale = column.numericScale ?? 2;
      const room =
        column.numericPrecision === null
          ? Infinity
          : 10 ** (column.numericPrecision - scale) - 10 ** -scale;
      let range: [number, number] = has(
        /price|amount|total|balance|cost|salary|fee|rate|revenue|sum/,
      )
        ? [1, 1000]
        : [0, 1000];
      range = narrow(range, rules, 10 ** -scale);
      const min = Math.max(-room, range[0]);
      return { kind: "decimal", min, max: Math.min(room, Math.max(min, range[1])), scale };
    }
    case "float4":
    case "float8": {
      const [min, max] = narrow([0, 1000], rules, 0.0001);
      return { kind: "float", min, max };
    }
    case "bool": {
      const ratio = has(/deleted|archived|banned|blocked|spam|fraud/)
        ? 0.1
        : has(/active|enabled|verified|visible|public|published/)
          ? 0.8
          : 0.5;
      return { kind: "boolean", trueRatio: ratio };
    }
    case "date":
    case "timestamp":
    case "timestamptz": {
      const nowMs = now.getTime();
      let range: [number, number] = [nowMs - 3 * YEAR_MS, nowMs];
      if (has(/birth|dob/)) range = [nowMs - 70 * YEAR_MS, nowMs - 18 * YEAR_MS];
      else if (has(/expire|expiry|due|deadline|until|(^|_)ends?(_|$)/))
        range = [nowMs, nowMs + YEAR_MS];
      const [from, to] = narrowDates(range, rules);
      return column.baseType === "date"
        ? { kind: "date", from: day(from), to: day(to) }
        : {
            kind: "timestamp",
            from: instant(from),
            to: instant(to),
            zone: column.baseType === "timestamptz",
          };
    }
    case "time":
    case "timetz":
      return { kind: "time" };
    case "uuid":
      return { kind: "uuid" };
    case "json":
    case "jsonb":
      return { kind: "json" };
    case "inet":
    case "cidr":
      return { kind: "ip" };
    case "text":
    case "varchar":
    case "bpchar":
    case "citext":
    case "name":
      return textSpec(name, unique);
    default:
      // A type with no generator: the default if there is one, NULL if allowed, else a person
      // has to choose.
      if (column.defaultValue !== null) return { kind: "skip" };
      return column.nullable ? { kind: "null" } : { kind: "unsupported" };
  }
}

/** A starting point for the whole table: every column's generator, and where foreign keys point. */
export function guessPlan(plan: GeneratorPlan, now: Date): Guess {
  const notes: string[] = [];
  const order = plan.columns.map((c) => c.name);

  const unique: UniqueGroup[] = plan.uniqueSets.map((u) => ({ name: u.name, columns: u.columns }));
  const alone = new Set(unique.filter((u) => u.columns.length === 1).flatMap((u) => u.columns));

  const fkColumns = new Set<string>();
  const parents: ParentChoice[] = [];
  for (const key of plan.foreignKeys) {
    if (key.columns.some((c) => fkColumns.has(c))) continue;
    key.columns.forEach((c) => fkColumns.add(c));
    const nullable = key.columns.every((c) => plan.columns.find((x) => x.name === c)?.nullable);
    parents.push({
      name: key.name,
      table: `${key.targetSchema}.${key.targetTable}`,
      columns: key.columns,
      keys: key.parentKeys,
      nullRate: nullable ? 0.05 : 0,
      nullable,
    });
    if (key.problem) notes.push(`${key.targetTable} could not be read: ${key.problem}`);
    else if (key.parentsEmpty && !key.selfReference) {
      notes.push(
        `${key.targetTable} has no rows, so ${key.columns.join(", ")} ${nullable ? "will be NULL" : "has nothing to point at"}.`,
      );
    }
    if (key.moreParents)
      notes.push(
        `${key.targetTable} has more rows than the ${key.parentKeys.length.toLocaleString("en-US")} read: only those are used.`,
      );
  }

  for (const check of plan.checks) {
    if (!check.understood) {
      notes.push(`The check ${check.name} can't be read, so some generated rows may be refused.`);
    }
  }

  const choices: ColumnChoice[] = plan.columns
    .filter((c) => !fkColumns.has(c.name))
    .map((column) => {
      const spec = guessSpec(column, {
        now,
        rules: plan.checks.flatMap((c) => c.rules).filter((r) => r.column === column.name),
        unique: alone.has(column.name),
      });
      return {
        column: column.name,
        spec,
        // Some NULLs where allowed, except in keys.
        nullRate: column.nullable && !alone.has(column.name) ? 0.1 : 0,
        nullable: column.nullable,
        maxLength: column.maxLength,
      };
    });

  return { order, choices, parents, unique, notes };
}
