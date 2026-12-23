/**
 * Rows of invented values (ANG-106). Every column draws from a stream of its own, seeded from
 * one number, so a preview and the real run give the same rows. A set of columns that must be
 * unique never repeats: a clash draws again, and when the generators can't give enough different
 * values the error says which columns and why. Pure; no alias imports (unit-tested in Node).
 */
import { GenerateError, capacity, makeValue, type GeneratorSpec } from "./generators.ts";
import { Rng } from "./rng.ts";

/** One column drawn by its own generator. */
export interface ColumnChoice {
  column: string;
  spec: GeneratorSpec;
  /** 0 to 1: how often the value is `NULL`. Ignored unless the column is nullable. */
  nullRate: number;
  nullable: boolean;
  /** `varchar(n)`: longer text is cut to this many characters. */
  maxLength: number | null;
}

/** The columns of a foreign key: each row points at one existing row of the other table. */
export interface ParentChoice {
  name: string;
  table: string;
  columns: string[];
  /** Existing keys, one value per column. */
  keys: string[][];
  nullRate: number;
  nullable: boolean;
}

/** Columns that may not repeat together: a primary key, a unique constraint. */
export interface UniqueGroup {
  name: string;
  columns: string[];
}

export interface GenerateInput {
  seed: number;
  /** How many rows will be asked for: needed to say early that unique values won't be enough. */
  rowCount: number;
  /** Every column of the table, in order. Those without a choice here are left to the server. */
  order: string[];
  columns: ColumnChoice[];
  parents: ParentChoice[];
  unique: UniqueGroup[];
}

/** Draws in a row for a clash before giving up. */
const MAX_TRIES = 100;

interface Unit {
  columns: string[];
  /** Positions of its columns in a row. */
  slots: number[];
  capacity: number;
  draw: () => (string | null)[];
}

interface Group {
  name: string;
  columns: string[];
  slots: number[];
  units: Unit[];
  seen: Set<string>;
}

const cut = (text: string, max: number | null): string =>
  max === null || text.length <= max ? text : [...text].slice(0, max).join("");

export class RowGenerator {
  /** The columns of each row, in the order of the values. */
  readonly names: string[];
  private readonly units: Unit[] = [];
  private readonly groups: Group[] = [];
  private readonly rowCount: number;
  private made = 0;

  constructor(input: GenerateInput) {
    this.rowCount = input.rowCount;
    const unitOf = new Map<string, Unit>();
    const written = new Set<string>();

    const choices = input.columns.filter((c) => c.spec.kind !== "skip");
    const owner = new Map<string, string>();
    for (const parent of input.parents) {
      for (const column of parent.columns) {
        if (owner.has(column)) {
          throw new GenerateError(`${column} is part of two foreign keys.`, column);
        }
        owner.set(column, parent.name);
      }
    }
    for (const choice of choices) {
      if (owner.has(choice.column)) {
        throw new GenerateError(
          `${choice.column} is filled from a foreign key, not by a generator.`,
          choice.column,
        );
      }
      written.add(choice.column);
    }
    for (const parent of input.parents) for (const c of parent.columns) written.add(c);

    this.names = input.order.filter((c) => written.has(c));
    const slotOf = new Map(this.names.map((name, i) => [name, i]));
    for (const column of written) {
      if (!slotOf.has(column)) {
        throw new GenerateError(`${column} is not a column of the table.`, column);
      }
    }

    for (const choice of choices) {
      const unit = this.columnUnit(input.seed, choice, slotOf);
      this.units.push(unit);
      unitOf.set(choice.column, unit);
    }
    for (const parent of input.parents) {
      const unit = this.parentUnit(input.seed, parent, slotOf);
      this.units.push(unit);
      for (const column of parent.columns) unitOf.set(column, unit);
    }

    for (const group of input.unique) {
      // A column left to the server (a serial key) makes the set unique by itself.
      if (!group.columns.every((c) => unitOf.has(c))) continue;
      const units = [...new Set(group.columns.map((c) => unitOf.get(c) as Unit))];
      const room = units.reduce((product, unit) => product * unit.capacity, 1);
      if (room < input.rowCount) {
        throw new GenerateError(
          `${group.columns.join(", ")} must be unique, and ${input.rowCount.toLocaleString("en-US")} rows need that many different values, but its generators can give only ${room.toLocaleString("en-US")}.`,
          group.columns[0] ?? null,
        );
      }
      this.groups.push({
        name: group.name,
        columns: group.columns,
        slots: group.columns.map((c) => slotOf.get(c) as number),
        units,
        seen: new Set(),
      });
    }
  }

  private columnUnit(seed: number, choice: ColumnChoice, slotOf: Map<string, number>): Unit {
    const rng = Rng.forColumn(seed, choice.column);
    const rate = choice.nullable ? choice.nullRate : 0;
    if (choice.spec.kind === "null") {
      if (!choice.nullable) {
        throw new GenerateError(`${choice.column} can't be NULL.`, choice.column);
      }
      return {
        columns: [choice.column],
        slots: [slotOf.get(choice.column) as number],
        capacity: 1,
        draw: () => [null],
      };
    }
    const value = makeValue(choice.spec, choice.column);
    return {
      columns: [choice.column],
      slots: [slotOf.get(choice.column) as number],
      // NULLs never clash, so only the rows that get a value need different ones.
      capacity: rate >= 1 ? Infinity : capacity(choice.spec) / (1 - rate),
      draw: () => [rng.chance(rate) ? null : cut(value(rng), choice.maxLength)],
    };
  }

  private parentUnit(seed: number, parent: ParentChoice, slotOf: Map<string, number>): Unit {
    const rng = Rng.forColumn(seed, `fk:${parent.name}`);
    const slots = parent.columns.map((c) => slotOf.get(c) as number);
    const nulls = parent.columns.map(() => null);
    if (parent.keys.length === 0) {
      if (!parent.nullable) {
        throw new GenerateError(
          `${parent.table} has no rows for ${parent.columns.join(", ")} to point at: add rows to it first.`,
          parent.columns[0] ?? null,
        );
      }
      return { columns: parent.columns, slots, capacity: 1, draw: () => nulls };
    }
    const rate = parent.nullable ? parent.nullRate : 0;
    return {
      columns: parent.columns,
      slots,
      capacity: parent.keys.length,
      draw: () =>
        rng.chance(rate)
          ? nulls
          : [...(parent.keys[rng.int(0, parent.keys.length - 1)] as string[])],
    };
  }

  /** The next row: one value per name, `null` for NULL. */
  next(): (string | null)[] {
    const row: (string | null)[] = new Array(this.names.length).fill(null);
    const assign = (unit: Unit) => {
      const values = unit.draw();
      unit.slots.forEach((slot, i) => {
        row[slot] = values[i] ?? null;
      });
    };
    for (const unit of this.units) assign(unit);

    const keyOf = (group: Group): string | null => {
      const values = group.slots.map((slot) => row[slot] ?? null);
      // NULLs are never equal to each other, so a key with one can't clash.
      return values.includes(null) ? null : JSON.stringify(values);
    };
    for (let attempt = 0; ; attempt++) {
      const clash = this.groups.find((g) => {
        const key = keyOf(g);
        return key !== null && g.seen.has(key);
      });
      if (!clash) break;
      if (attempt >= MAX_TRIES) {
        throw new GenerateError(
          `Could not find a new value for ${clash.columns.join(", ")} after ${MAX_TRIES} tries: it is unique, and the values its generators give ran out at row ${(this.made + 1).toLocaleString("en-US")} of ${this.rowCount.toLocaleString("en-US")}.`,
          clash.columns[0] ?? null,
        );
      }
      for (const unit of clash.units) assign(unit);
    }
    for (const group of this.groups) {
      const key = keyOf(group);
      if (key !== null) group.seen.add(key);
    }
    this.made++;
    return row;
  }

  /** The next `count` rows. */
  take(count: number): (string | null)[][] {
    return Array.from({ length: count }, () => this.next());
  }
}

/** The first rows a run would write: the same values, so the preview doesn't lie. */
export function previewRows(
  input: GenerateInput,
  count = 10,
): { names: string[]; rows: (string | null)[][] } {
  const generator = new RowGenerator(input);
  return { names: generator.names, rows: generator.take(Math.min(count, input.rowCount)) };
}
